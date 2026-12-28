//! Looks through a whole repertoire for moves that set more problems than the ones it has.
//!
//! Every position of the repertoire where the user is to move gets a small tree of its own. A move is worth what the
//! opponent gives away after it on average, over all common replies and with the best own moves in between, less what
//! it costs. The move of the repertoire is judged in the same way and to the same depth, and only the difference counts.

use std::{
    collections::{BTreeMap, HashMap, HashSet},
    sync::{Arc, atomic::AtomicUsize, atomic::Ordering},
    time::{Duration, Instant},
};

use axum::{
    Extension,
    extract::{
        State, WebSocketUpgrade,
        ws::{Message, WebSocket},
    },
    response::Response,
};
use serde::{Deserialize, Serialize};
use shakmaty::{CastlingMode, Chess, Position, uci::UciMove};
use tokio::task::JoinSet;

use super::{
    Branch, COMMON, DOUBT, Known, Lab, MATTERS, MAX_DELTA, MAX_PLIES, MAX_TIME, Memory, Node, Pace, Played, Policy, Replies,
    SCAN, Side, Spot, Step, Tree, after, analysis, branches, imitator, lock, named, replay, send, start, strength,
};
use crate::{
    api::{App, Failure, Reply as Answer, bad},
    chess,
};

const MAX_DECISIONS: usize = 2000;
const MAX_IDEAS: usize = 50;
const DEFAULT_IDEAS: usize = 20;
/// Ideas for one position.
const EACH: usize = 2;
/// An idea has to beat the move of the repertoire by `Pace::least`, with and without the price of both. At `SCAN` the
/// comparison of two moves is off by about this many percentage points, so what misses by less gets one check, too.
const NOISE: f64 = 3.0;

/// What fills up the list has to be as good as the move of the repertoire, as far as the list shows it.
const EQUAL: f64 = -0.05;

/// Moves compared with the one of the repertoire: at the first look, and at the second one that goes further.
const CANDIDATES: usize = 6;
const FINALISTS: usize = 2;
/// Own moves that are tried when the second look comes to the next decision.
const ANSWERS: usize = 3;
/// Depths with which ideas are checked again, always together with the move they are compared with. Before the first
/// one they are not shown: too many of them do not last.
const CHECKS: [u16; 2] = [15, 18];
/// Positions that are worked on at the same time.
const JOBS: usize = 4;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    side: Side,
    engine: String,
    elo: Option<u16>,
    #[serde(default)]
    pace: Pace,
    /// Centipawns that an idea may cost more than the move of the repertoire.
    delta: i32,
    lines: Option<usize>,
    decisions: Vec<Decision>,
}

/// A position of the repertoire where the user is to move.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Decision {
    start: Option<String>,
    moves: Vec<String>,
    played: Vec<String>,
}

#[derive(Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum Event {
    State { checked: usize, total: usize, positions: usize, seconds: u64, done: bool, ideas: Vec<Idea> },
    Error { message: String },
}

#[derive(Debug, Clone, Serialize)]
struct Idea {
    /// Index of the decision in the request.
    at: usize,
    played: Played,
    /// The idea, up to the point where the opponent goes wrong most.
    moves: Vec<Played>,
    /// Centipawns more than `played` costs.
    cost: i32,
    /// `gain` less `before`.
    better: f64,
    /// Percentage points of the expected score that the idea and the move of the repertoire bring, less their price
    /// against the best move.
    gain: f64,
    before: f64,
    /// Percent of the games that come to this position.
    reach: f64,
    depth: u16,
    /// Only fills up the list: no worse than the move of the repertoire, but the opponent gives away no more either.
    quiet: bool,
    steps: Vec<Step>,
}

/// One position with its tree. The root is the position itself.
struct Study {
    at: usize,
    pos: Chess,
    lab: Arc<Lab>,
    before: Vec<String>,
    played: Vec<UciMove>,
    /// Share of the games that come here, once that is known.
    reach: Option<f64>,
    /// How often it was looked at, each time further.
    looks: u8,
    /// Missing while a task works on it.
    tree: Option<Tree>,
    /// What looks like an idea at the moment.
    ideas: Vec<Idea>,
    /// Those that were checked. While a further look waits for its check, the result before stays.
    shown: Vec<Idea>,
    /// What fills up the list if there are not enough ideas. It claims nothing, so it needs no check.
    fill: Vec<Idea>,
    /// How much better the best other move looks, even if that is not enough for an idea.
    hope: Option<f64>,
}

/// A position on the way through the repertoire, to find out how often it comes up.
struct Stop {
    pos: Chess,
    lab: Arc<Lab>,
    before: Vec<String>,
    reach: f64,
    next: BTreeMap<String, usize>,
    study: Option<usize>,
}

enum Job {
    /// Asks how often the moves from a stop are played.
    Ask(usize),
    Look(usize),
    Check(usize, u16, Vec<Chess>),
}

enum Done {
    Asked(usize, Policy),
    Looked(usize, Tree),
    Checked(usize),
}

struct Survey {
    studies: Vec<Study>,
    stops: Vec<Stop>,
    /// Stops where the opponent is to move and nobody asked yet.
    waiting: HashSet<usize>,
    checking: HashSet<usize>,
    labs: Vec<Arc<Lab>>,
    tasks: JoinSet<Answer<Done>>,
    lines: usize,
}

/// A move at the root and what it is worth.
#[derive(Clone, Copy)]
struct Choice {
    branch: usize,
    node: usize,
    net: f64,
    /// The same without the price of the move itself: what the opponent gives away.
    brings: f64,
    /// What the move itself costs, in percentage points and in centipawns.
    price: f64,
    cost: i32,
}

impl Choice {
    /// By how much it beats the move of the repertoire. A slightly better evaluation alone is noise, so the opponent has
    /// to give away more as well.
    fn lead(&self, old: &Self) -> f64 {
        (self.net - old.net).min(self.brings - old.brings)
    }
}

/// A legal move in the notation that the engines use.
fn read(pos: &Chess, text: &str) -> Answer<UciMove> {
    let uci: UciMove = text.parse().map_err(|_| bad("invalid move"))?;
    let m = uci.to_move(pos).map_err(|_| bad("illegal move"))?;
    Ok(m.to_uci(CastlingMode::Standard))
}

/// How many half moves after the own one count.
fn plies(looks: u8) -> usize {
    if looks < 2 { 1 } else { 3 }
}

impl Tree {
    fn rooted(pos: Chess, lab: &Lab) -> Self {
        let root = Node { pos, parent: None, played: None, branches: Vec::new() };
        Self { nodes: vec![root], me: lab.me, pace: lab.pace, delta: lab.delta, lines: 1 }
    }

    fn settle(&mut self, at: usize, list: Vec<(UciMove, f32)>) {
        let pos = self.nodes[at].pos.clone();
        self.nodes[at].branches = branches(&pos, self.mine(at), list);
    }

    /// Makes nodes for some branches, except where the game is over.
    fn follow(&mut self, at: usize, branches: &[usize]) -> Vec<usize> {
        let mut out = Vec::new();
        for i in branches {
            let uci = self.nodes[at].branches[*i].uci;
            let Some(pos) = after(&self.nodes[at].pos, uci).filter(|p| analysis::finished(p).is_none()) else { continue };
            let node = self.nodes.len();
            self.nodes.push(Node { pos, parent: Some(at), played: Some(uci), branches: Vec::new() });
            self.nodes[at].branches[*i].node = Some(node);
            out.push(node);
        }
        out
    }

    /// What can be expected from a position on, in percentage points: the average where the opponent chooses, and the
    /// best where the user does. `debt` is what the moves before cost and nobody gave back yet. As on a line (see
    /// `Spot::decided`), small losses of the opponent make up for it.
    fn value(&self, at: usize, plies: usize, debt: f64, known: &Known) -> f64 {
        if plies == 0 || self.nodes[at].branches.is_empty() {
            return 0.0;
        }
        if self.mine(at) {
            return self.answer(at, plies, debt, known).map_or(0.0, |(_, value)| value);
        }
        let Replies { shares, mean, small, .. } = self.replies(at, known);
        let back = debt.min(small);
        let further = self.nodes[at].branches.iter().zip(shares).filter(|(b, _)| b.percent >= COMMON);
        let further = further.filter_map(|(b, share)| Some(share * self.value(b.node?, plies - 1, debt - back, known)));
        mean + back + further.sum::<f64>()
    }

    /// The own move that brings the most, and what it brings.
    fn answer(&self, at: usize, plies: usize, debt: f64, known: &Known) -> Option<(usize, f64)> {
        let prices = self.prices(at, known);
        let branches = self.nodes[at].branches.iter().enumerate().zip(prices);
        let worth = branches.filter_map(|((i, b), price)| {
            let further = match b.node {
                Some(node) => self.value(node, plies - 1, debt + price, known),
                // Checkmate has no node, but it is the best answer there is.
                None if known.get(&b.key).is_some_and(|e| e.mate == Some(0)) => 0.0,
                None => return None,
            };
            Some((i, further - price))
        });
        worth.max_by(|a, b| a.1.total_cmp(&b.1))
    }

    /// The moves at the root that were followed. Costs are those against the best move.
    fn choices(&self, plies: usize, known: &Known) -> Vec<Choice> {
        let (prices, costs) = (self.prices(0, known), self.costs(0, known));
        let branches = self.nodes[0].branches.iter().enumerate();
        let choice = |(branch, b): (usize, &Branch)| {
            let node = b.node.filter(|n| !self.nodes[*n].branches.is_empty())?;
            let price = prices[branch];
            let net = self.value(node, plies, price, known) - price;
            Some(Choice { branch, node, net, brings: self.value(node, plies, 0.0, known), price, cost: costs[branch] })
        };
        branches.filter_map(choice).collect()
    }

    /// The best move of the repertoire, and the others that cost no more than allowed, best first.
    fn compared(&self, played: &[UciMove], plies: usize, known: &Known) -> Option<(Choice, Vec<Choice>)> {
        let (old, mut new): (Vec<_>, Vec<_>) =
            self.choices(plies, known).into_iter().partition(|c| played.contains(&self.nodes[0].branches[c.branch].uci));
        let old = old.into_iter().max_by(|a, b| a.net.total_cmp(&b.net))?;
        new.retain(|c| c.cost - old.cost <= self.delta);
        new.sort_by(|a, b| b.net.total_cmp(&a.net).then(a.cost.cmp(&b.cost)));
        Some((old, new))
    }

    /// Where the opponent gives away the most from `at` on, if the user goes on with the best moves.
    fn trap(&self, at: usize, plies: usize, reach: f64, debt: f64, known: &Known) -> (usize, f64) {
        let Replies { shares, mean, small, .. } = self.replies(at, known);
        let debt = debt - debt.min(small);
        let mut best = (at, reach * mean);
        for (b, share) in self.nodes[at].branches.iter().zip(shares).filter(|(b, _)| plies > 2 && b.percent >= COMMON) {
            let Some(mine) = b.node else { continue };
            let Some((i, _)) = self.answer(mine, plies - 1, debt, known) else { continue };
            let Some(next) = self.nodes[mine].branches[i].node else { continue };
            let there = self.trap(next, plies - 2, reach * share, debt + self.prices(mine, known)[i], known);
            if there.1 > best.1 {
                best = there;
            }
        }
        best
    }

    /// The positions on which the value of a node rests. `weight` is how often the node comes up.
    fn basis(&self, at: usize, plies: usize, weight: f64, debt: f64, known: &Known, out: &mut Vec<Chess>) {
        let n = &self.nodes[at];
        if plies == 0 || n.branches.is_empty() {
            return;
        }
        if self.mine(at) {
            let costs = self.costs(at, known);
            let prices = self.prices(at, known);
            let chosen = self.answer(at, plies, debt, known).map(|(i, _)| i);
            for (i, b) in n.branches.iter().enumerate().filter(|(i, _)| costs[*i] == 0 || chosen == Some(*i)) {
                out.extend(after(&n.pos, b.uci));
                if let Some(node) = b.node.filter(|_| chosen == Some(i)) {
                    self.basis(node, plies - 1, weight, debt + prices[i], known, out);
                }
            }
            return;
        }
        let Replies { losses, shares, small, .. } = self.replies(at, known);
        let debt = debt - debt.min(small);
        let best = self.best_reply(n, known);
        for ((b, loss), share) in n.branches.iter().zip(losses).zip(shares) {
            let weight = weight * share;
            let counts = b.percent >= COMMON && weight * loss.max(DOUBT) >= MATTERS;
            if counts || Some(b.key) == best {
                out.extend(after(&n.pos, b.uci));
            }
            if let Some(node) = b.node.filter(|_| counts) {
                self.basis(node, plies - 1, weight, debt, known, out);
            }
        }
    }

    /// The same for the comparison of two moves at the root.
    fn compared_on(&self, choices: [Choice; 2], plies: usize, known: &Known) -> Vec<Chess> {
        let root = &self.nodes[0];
        let costs = self.costs(0, known);
        let best = root.branches.iter().zip(costs).filter(|(_, cost)| *cost == 0).map(|(b, _)| b.uci);
        let mut out: Vec<_> = best.filter_map(|uci| after(&root.pos, uci)).collect();
        for c in choices {
            out.push(self.nodes[c.node].pos.clone());
            self.basis(c.node, plies, 1.0, c.price, known, &mut out);
        }
        out
    }
}

/// The first look: every candidate with the replies to it.
async fn first_look(lab: &Arc<Lab>, pos: &Chess, before: &[String], played: &[UciMove]) -> Answer<Tree> {
    let mut tree = Tree::rooted(pos.clone(), lab);
    let mut list = lab.expand(pos, before.to_vec(), true, false, SCAN).await?;
    list.extend(played.iter().filter(|p| !list.iter().any(|(m, _)| m == *p)).map(|p| (*p, 0.0)).collect::<Vec<_>>());
    let children: Vec<_> = played.iter().filter_map(|p| after(pos, *p)).collect();
    lab.evaluate(&children, SCAN).await?;
    tree.settle(0, list);
    let picked = {
        let known = lock(&lab.memory.evaluations);
        let costs = tree.costs(0, &known);
        let is_played = |i: &usize| played.contains(&tree.nodes[0].branches[*i].uci);
        let (mut picked, mut others): (Vec<_>, Vec<_>) = (0..costs.len()).partition(is_played);
        let least = picked.iter().map(|i| costs[*i]).max().unwrap_or(0);
        others.retain(|i| costs[*i] - least <= lab.delta);
        others.sort_by_key(|i| costs[*i]);
        picked.extend(others.into_iter().take(CANDIDATES));
        picked
    };
    let nodes = tree.follow(0, &picked);
    expand(lab, &mut tree, before, &nodes).await?;
    Ok(tree)
}

/// The second look: what comes after the replies, for the best candidates and the moves of the repertoire.
async fn second_look(lab: &Arc<Lab>, tree: &mut Tree, before: &[String], played: &[UciMove]) -> Answer<()> {
    let compared = tree.compared(played, 1, &lock(&lab.memory.evaluations));
    let Some((old, new)) = compared else { return Ok(()) };
    let finalists: Vec<_> = new.into_iter().take(FINALISTS).chain([old]).collect();
    // The others were not looked at as far, so they cannot be compared any more.
    for (i, b) in tree.nodes[0].branches.iter_mut().enumerate() {
        if !finalists.iter().any(|f| f.branch == i) {
            b.node = None;
        }
    }
    let mut mine = Vec::new();
    for f in &finalists {
        let branches = &tree.nodes[f.node].branches;
        let common: Vec<_> = (0..branches.len()).filter(|i| branches[*i].percent >= COMMON).collect();
        let left = lab.delta - (f.cost - old.cost).max(0);
        mine.extend(tree.follow(f.node, &common).into_iter().map(|node| (node, left)));
    }
    expand(lab, tree, before, &mine.iter().map(|(node, _)| *node).collect::<Vec<_>>()).await?;
    let mut theirs = Vec::new();
    for (node, left) in mine {
        let costs = tree.costs(node, &lock(&lab.memory.evaluations));
        let mut order: Vec<_> = (0..costs.len()).filter(|i| costs[*i] <= left).collect();
        order.sort_by_key(|i| costs[*i]);
        order.truncate(ANSWERS);
        theirs.extend(tree.follow(node, &order));
    }
    expand(lab, tree, before, &theirs).await
}

/// Finds the moves from several nodes at the same time.
async fn expand(lab: &Arc<Lab>, tree: &mut Tree, before: &[String], nodes: &[usize]) -> Answer<()> {
    let mut tasks = JoinSet::new();
    for node in nodes.iter().copied() {
        let way = tree.way(node);
        let played = way.iter().filter_map(|n| tree.nodes[*n].played).map(|m| m.to_string());
        let moves = before.iter().cloned().chain(played).collect();
        let (lab, pos, mine) = (lab.clone(), tree.nodes[node].pos.clone(), tree.mine(node));
        tasks.spawn(async move { lab.expand(&pos, moves, mine, false, SCAN).await.map(|list| (node, list)) });
    }
    while let Some(done) = tasks.join_next().await {
        let (node, list) = done.map_err(|e| bad(&e.to_string()))??;
        tree.settle(node, list);
    }
    Ok(())
}

impl Study {
    /// Works out the ideas from what is known by now.
    fn judge(&mut self) {
        let Some(tree) = &self.tree else { return };
        let known = lock(&self.lab.memory.evaluations);
        let plies = plies(self.looks);
        self.ideas.clear();
        self.fill.clear();
        let before = std::mem::take(&mut self.shown);
        self.hope = None;
        let Some((old, new)) = tree.compared(&self.played, plies, &known) else { return };
        self.hope = new.iter().map(|c| c.lead(&old)).max_by(f64::total_cmp);
        let root = &tree.nodes[0];
        let Some(played) = named(&root.pos, root.branches[old.branch].uci) else { return };
        let least = self.lab.pace.least();
        let ideas = new.iter().filter(|c| c.lead(&old) >= least).take(EACH);
        let fill = new.iter().filter(|c| (EQUAL..least).contains(&c.lead(&old))).take(EACH);
        for c in ideas.chain(fill) {
            let quiet = c.lead(&old) < least;
            let (node, _) = tree.trap(c.node, plies, 1.0, c.price, &known);
            let line = tree.line(&Spot::start(node), &known);
            let basis = tree.compared_on([old, *c], plies, &known);
            let depth = basis.iter().filter_map(|p| known.get(&chess::key(p))).map(|e| e.depth).min();
            let list = if quiet { &mut self.fill } else { &mut self.ideas };
            list.push(Idea {
                at: self.at,
                played: played.clone(),
                moves: line.moves,
                cost: c.cost - old.cost,
                better: c.net - old.net,
                gain: c.net,
                before: old.net,
                reach: 0.0,
                depth: depth.unwrap_or(SCAN),
                quiet,
                steps: line.steps,
            });
        }
        let checked = |idea: &Idea| {
            let earlier = || before.iter().find(|b| b.moves.first() == idea.moves.first());
            if idea.depth >= CHECKS[0] { Some(idea) } else { earlier() }.cloned()
        };
        self.shown = self.ideas.iter().filter_map(checked).collect();
        let shown = &self.shown;
        self.fill.retain(|f| !shown.iter().any(|s| s.moves.first() == f.moves.first()));
    }

    /// The lowest depth that is not reached for all ideas, or for the best near miss, and what is missing. First come the rare replies, which are
    /// shown although they do not count.
    fn unchecked(&self) -> Option<(u16, Vec<Chess>)> {
        let tree = self.tree.as_ref()?;
        let known = lock(&self.lab.memory.evaluations);
        let plies = plies(self.looks);
        let (old, new) = tree.compared(&self.played, plies, &known)?;
        let mut ideas: Vec<_> = new.iter().copied().filter(|c| c.lead(&old) >= self.lab.pace.least()).take(EACH).collect();
        let mut checks = &CHECKS[..];
        if ideas.is_empty() {
            checks = &CHECKS[..1];
            ideas.extend(
                new.into_iter()
                    .max_by(|a, b| a.lead(&old).total_cmp(&b.lead(&old)))
                    .filter(|c| c.lead(&old) >= self.lab.pace.least() - NOISE),
            );
        }
        let shown =
            ideas.iter().flat_map(|c| tree.rests_on(tree.trap(c.node, plies, 1.0, c.price, &known).0, SCAN, &known)).collect();
        let basis: Vec<_> = ideas.iter().flat_map(|c| tree.compared_on([old, *c], plies, &known)).collect();
        let levels = std::iter::once((SCAN, shown)).chain(checks.iter().map(|depth| (*depth, basis.clone())));
        levels.into_iter().find_map(|(depth, mut positions): (u16, Vec<Chess>)| {
            positions.retain(|p| known.get(&chess::key(p)).is_none_or(|e| e.depth < depth));
            (!positions.is_empty()).then_some((depth, positions))
        })
    }

    fn weight(&self, idea: &Idea) -> f64 {
        idea.better * self.reach.unwrap_or(0.0)
    }
}

impl Survey {
    /// Puts the repertoire together from its positions. Those that are reached in several ways become one.
    fn new(decisions: &[Decision], lines: usize, mut lab: impl FnMut(Option<String>) -> Lab) -> Answer<Self> {
        if decisions.len() > MAX_DECISIONS {
            return Err(bad("the repertoire has too many positions"));
        }
        let mut this = Self {
            studies: Vec::new(),
            stops: Vec::new(),
            waiting: HashSet::new(),
            checking: HashSet::new(),
            labs: Vec::new(),
            tasks: JoinSet::new(),
            lines,
        };
        let (mut starts, mut known) = (HashMap::<Option<String>, usize>::new(), HashMap::<i64, usize>::new());
        for (at, decision) in decisions.iter().enumerate() {
            if decision.moves.len() > MAX_PLIES {
                return Err(bad("the game is too long"));
            }
            let first = match starts.get(&decision.start) {
                Some(stop) => *stop,
                None => {
                    let pos = replay(decision.start.as_deref(), &[])?;
                    let lab = Arc::new(lab(decision.start.clone()));
                    this.labs.push(lab.clone());
                    let stop = Stop { pos, lab, before: Vec::new(), reach: 0.0, next: BTreeMap::new(), study: None };
                    this.stops.push(stop);
                    starts.insert(decision.start.clone(), this.stops.len() - 1);
                    this.stops.len() - 1
                }
            };
            let mut stop = first;
            for text in &decision.moves {
                stop = this.step(stop, text)?;
            }
            let pos = this.stops[stop].pos.clone();
            if pos.turn() != this.labs[0].me {
                return Err(bad("the opponent is to move in a position"));
            }
            let mut played = Vec::new();
            for text in &decision.played {
                played.push(read(&pos, text)?);
            }
            if played.is_empty() {
                return Err(bad("a position has no move of the repertoire"));
            }
            let study = *known.entry(chess::key(&pos)).or_insert_with(|| {
                let Stop { lab, before, .. } = &this.stops[stop];
                let (lab, before) = (lab.clone(), before.clone());
                let (tree, ideas) = (Some(Tree::rooted(pos.clone(), &lab)), Vec::new());
                this.studies.push(Study {
                    at,
                    pos,
                    lab,
                    before,
                    played: vec![],
                    reach: None,
                    looks: 0,
                    tree,
                    ideas,
                    shown: Vec::new(),
                    fill: Vec::new(),
                    hope: None,
                });
                this.studies.len() - 1
            });
            let all = &mut this.studies[study].played;
            played.retain(|m| !all.contains(m));
            all.extend(played);
            this.stops[stop].study = Some(study);
        }
        for stop in starts.into_values() {
            this.arrive(stop, 1.0);
        }
        Ok(this)
    }

    fn step(&mut self, from: usize, text: &str) -> Answer<usize> {
        let at = &self.stops[from];
        let uci = read(&at.pos, text)?;
        let name = uci.to_string();
        if let Some(known) = at.next.get(&name) {
            return Ok(*known);
        }
        let pos = after(&at.pos, uci).ok_or_else(|| bad("illegal move"))?;
        let before = at.before.iter().cloned().chain([name.clone()]).collect();
        let stop = Stop { pos, lab: at.lab.clone(), before, reach: 0.0, next: BTreeMap::new(), study: None };
        self.stops.push(stop);
        let new = self.stops.len() - 1;
        self.stops[from].next.insert(name, new);
        Ok(new)
    }

    /// This share of the games comes to a stop. The user's own moves are certain.
    fn arrive(&mut self, stop: usize, reach: f64) {
        let mut open = vec![stop];
        while let Some(at) = open.pop() {
            let stop = &mut self.stops[at];
            stop.reach = reach;
            if let Some(study) = stop.study {
                let known = self.studies[study].reach.get_or_insert(0.0);
                *known = (*known + reach).min(1.0);
            }
            if stop.pos.turn() == stop.lab.me {
                open.extend(stop.next.values());
            } else if !stop.next.is_empty() {
                self.waiting.insert(at);
            }
        }
    }

    /// The best ideas with their studies: those that were checked, or all that are worth a check.
    fn listed(&self, checked: bool) -> Vec<(usize, &Idea)> {
        let of = |s: &'_ Study| if checked { s.shown.len() } else { s.ideas.len() };
        let ideas = self.studies.iter().enumerate().flat_map(|(i, s)| (0..of(s)).map(move |n| (i, n)));
        let idea = |(i, n): (usize, usize)| if checked { &self.studies[i].shown[n] } else { &self.studies[i].ideas[n] };
        let mut all: Vec<_> = ideas.map(|at| (self.studies[at.0].weight(idea(at)), at.0, idea(at))).collect();
        all.sort_by(|a, b| b.0.total_cmp(&a.0).then(a.1.cmp(&b.1)));
        all.into_iter().take(self.lines).map(|(_, i, idea)| (i, idea)).collect()
    }

    fn ideas(&self) -> Vec<Idea> {
        let reach = |i: usize| self.studies[i].reach.unwrap_or(0.0) * 100.0;
        let mut all = self.listed(true);
        // One for every position before any gets a second one.
        let fill =
            self.studies.iter().enumerate().flat_map(|(i, s)| s.fill.iter().enumerate().map(move |(rank, f)| (rank, i, f)));
        let mut fill: Vec<_> = fill.map(|(rank, i, f)| (rank, self.studies[i].weight(f), i, f)).collect();
        fill.sort_by(|a, b| a.0.cmp(&b.0).then(b.1.total_cmp(&a.1)).then(a.2.cmp(&b.2)));
        let room = self.lines - all.len();
        all.extend(fill.into_iter().take(room).map(|(_, _, i, f)| (i, f)));
        all.into_iter().map(|(i, idea)| Idea { reach: reach(i), ..idea.clone() }).collect()
    }

    /// What helps most now: common positions first, then those where another move promises something, and the more
    /// expensive the check, the later.
    fn next(&self) -> Option<Job> {
        let mut jobs: Vec<(f64, Job)> = self.waiting.iter().map(|s| (1.2 * self.stops[*s].reach, Job::Ask(*s))).collect();
        for (i, s) in self.studies.iter().enumerate().filter(|(_, s)| s.tree.is_some()) {
            let Some(reach) = s.reach else { continue };
            match (s.looks, s.hope) {
                (0, _) => jobs.push((reach, Job::Look(i))),
                (1, Some(hope)) => jobs.push((reach * 0.5 * (f64::midpoint(hope, 1.0)).clamp(0.05, 1.5), Job::Look(i))),
                _ => {}
            }
        }
        for (i, s) in self.studies.iter().enumerate() {
            let near = s.looks >= 2 && s.ideas.is_empty() && s.hope.is_some_and(|hope| hope >= s.lab.pace.least() - NOISE);
            if near
                && !self.checking.contains(&i)
                && let Some((depth, missing)) = s.unchecked()
            {
                jobs.push((0.2 * s.reach.unwrap_or(0.0), Job::Check(i, depth, missing)));
            }
        }
        let mut seen = HashSet::new();
        for (i, idea) in self.listed(false) {
            let study = &self.studies[i];
            if self.checking.contains(&i) || !seen.insert(i) {
                continue;
            }
            if let Some((depth, missing)) = study.unchecked() {
                // The first check shows the idea, so it is worth more than looking at further positions.
                let factor = if depth < CHECKS[1] { 1.5 } else { 0.2 };
                if depth == CHECKS[1] && study.looks < 2 {
                    continue;
                }
                jobs.push((factor * study.weight(idea).min(3.0), Job::Check(i, depth, missing)));
            }
        }
        jobs.into_iter().max_by(|a, b| a.0.total_cmp(&b.0)).map(|(_, job)| job)
    }

    fn fill(&mut self) {
        while self.tasks.len() < JOBS {
            let Some(job) = self.next() else { return };
            match job {
                Job::Ask(at) => {
                    self.waiting.remove(&at);
                    let Stop { pos, lab, before, .. } = &self.stops[at];
                    let (pos, lab, before) = (pos.clone(), lab.clone(), before.clone());
                    self.tasks.spawn(async move { Ok(Done::Asked(at, lab.policy(before, &pos).await?)) });
                }
                Job::Look(i) => {
                    let study = &mut self.studies[i];
                    let Some(mut tree) = study.tree.take() else { return };
                    let (pos, lab, before) = (study.pos.clone(), study.lab.clone(), study.before.clone());
                    let (played, first) = (study.played.clone(), study.looks == 0);
                    self.tasks.spawn(async move {
                        if first {
                            tree = first_look(&lab, &pos, &before, &played).await?;
                        } else {
                            second_look(&lab, &mut tree, &before, &played).await?;
                        }
                        Ok(Done::Looked(i, tree))
                    });
                }
                Job::Check(i, depth, missing) => {
                    self.checking.insert(i);
                    let lab = self.studies[i].lab.clone();
                    self.tasks.spawn(async move { lab.evaluate(&missing, depth).await.map(|()| Done::Checked(i)) });
                }
            }
        }
    }

    fn take(&mut self, done: Done) {
        match done {
            Done::Asked(at, policy) => {
                let reach = self.stops[at].reach;
                let next: Vec<_> = self.stops[at].next.iter().map(|(uci, stop)| (uci.clone(), *stop)).collect();
                for (uci, stop) in next {
                    let percent = policy.iter().find(|(m, _)| m.to_string() == uci).map_or(0.0, |(_, percent)| *percent);
                    self.arrive(stop, reach * f64::from(percent) / 100.0);
                }
            }
            Done::Looked(i, tree) => {
                let study = &mut self.studies[i];
                study.tree = Some(tree);
                study.looks += 1;
                self.judge(i);
            }
            Done::Checked(i) => {
                self.checking.remove(&i);
                self.judge(i);
            }
        }
    }

    /// Works out a study anew, and all with ideas: they share positions, and those are known better now.
    /// What only fills up the list claims nothing and does not need that.
    fn judge(&mut self, changed: usize) {
        for (i, study) in self.studies.iter_mut().enumerate() {
            if i == changed || !study.ideas.is_empty() {
                study.judge();
            }
        }
    }

    fn state(&self, started: Instant, done: bool) -> Event {
        Event::State {
            checked: self.studies.iter().filter(|s| s.looks > 0).count(),
            total: self.studies.len(),
            positions: self.labs.iter().map(|l| l.calculated.load(Ordering::Relaxed)).sum(),
            seconds: started.elapsed().as_secs(),
            done,
            ideas: self.ideas(),
        }
    }
}

/// The client sends one `Request` and gets events until all is checked. Closing the socket ends the search.
pub async fn session(State(app): State<App>, Extension(memory): Extension<Arc<Memory>>, ws: WebSocketUpgrade) -> Response {
    ws.max_message_size(4 << 20).on_upgrade(async move |mut socket| {
        let Some(Ok(Message::Text(text))) = socket.recv().await else { return };
        if let Err(Failure(_, message)) = serve(&app, memory, &mut socket, &text).await {
            send(&mut socket, &Event::Error { message }).await;
        }
    })
}

async fn serve(app: &App, memory: Arc<Memory>, socket: &mut WebSocket, text: &str) -> Answer<()> {
    let request: Request = serde_json::from_str(text).map_err(|e| bad(&format!("invalid request: {e}")))?;
    if request.decisions.is_empty() {
        return Err(bad("the repertoire has no positions"));
    }
    let network = imitator(app, &request.engine)?;
    let questions = start(app, &memory)?;
    let lab = |start| Lab {
        memory: memory.clone(),
        network: network.clone(),
        elo: strength(&network, request.elo),
        start,
        questions: questions.clone(),
        me: request.side.color(),
        pace: request.pace,
        delta: request.delta.clamp(0, MAX_DELTA),
        calculated: AtomicUsize::new(0),
    };
    let lines = request.lines.unwrap_or(DEFAULT_IDEAS).clamp(1, MAX_IDEAS);
    let mut survey = Survey::new(&request.decisions, lines, lab)?;
    let started = Instant::now();
    let mut tick = tokio::time::interval(Duration::from_millis(700));
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    while started.elapsed() < MAX_TIME {
        survey.fill();
        if survey.tasks.is_empty() {
            break;
        }
        tokio::select! {
            Some(done) = survey.tasks.join_next() => survey.take(done.map_err(|e| bad(&e.to_string()))??),
            _ = tick.tick() => if !send(socket, &survey.state(started, false)).await { return Ok(()) },
            message = socket.recv() => if matches!(message, None | Some(Err(_) | Ok(Message::Close(_)))) { return Ok(()) },
        }
    }
    send(socket, &survey.state(started, true)).await;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        analysis::Evaluation,
        engine::{Definition, Kind},
        pitfalls::MISTAKE,
    };

    fn lab(start: Option<String>) -> Lab {
        let network = Definition {
            id: "people".into(),
            name: "People".into(),
            family: "maia".into(),
            kind: Kind::Policy,
            command: "false".into(),
            args: vec![],
            options: Default::default(),
            elo: None,
        };
        Lab {
            memory: Arc::default(),
            network,
            elo: None,
            start,
            questions: tokio::sync::mpsc::channel(1).0,
            me: shakmaty::Color::White,
            pace: Pace::Blitz,
            delta: 50,
            calculated: AtomicUsize::new(0),
        }
    }

    fn decision(moves: &str, played: &str) -> Decision {
        let words = |text: &str| text.split_whitespace().map(Into::into).collect();
        Decision { start: None, moves: words(moves), played: words(played) }
    }

    fn uci(text: &str) -> UciMove {
        text.parse().unwrap()
    }

    /// Adds moves with their share and evaluation (White's centipawns) and returns their nodes.
    fn grow(tree: &mut Tree, lab: &Lab, at: usize, list: &[(&str, f32, i32)]) -> Vec<usize> {
        tree.settle(at, list.iter().map(|(m, percent, _)| (uci(m), *percent)).collect());
        for (b, (_, _, cp)) in tree.nodes[at].branches.iter().zip(list) {
            let e = Evaluation { cp: Some(*cp), mate: None, best: None, depth: SCAN };
            lock(&lab.memory.evaluations).insert(b.key, e);
        }
        tree.follow(at, &(0..list.len()).collect::<Vec<_>>())
    }

    /// Pretends that everything was searched to this depth.
    fn deepen(lab: &Lab, depth: u16) {
        lock(&lab.memory.evaluations).values_mut().for_each(|e| e.depth = depth);
    }

    /// 1.d4 is the best move and the one of the repertoire, 1.e4 costs 20 and is answered wrongly in 40 % of games.
    fn example(lab: &Arc<Lab>) -> Tree {
        let mut tree = Tree::rooted(Chess::default(), lab);
        let roots = grow(&mut tree, lab, 0, &[("d2d4", 0.0, 40), ("e2e4", 0.0, 20), ("g2g4", 0.0, -100)]);
        grow(&mut tree, lab, roots[0], &[("d7d5", 100.0, 40)]);
        grow(&mut tree, lab, roots[1], &[("e7e5", 60.0, 20), ("f7f6", 40.0, 220)]);
        grow(&mut tree, lab, roots[2], &[("d7d5", 50.0, -100), ("f7f6", 50.0, 900)]);
        tree
    }

    fn study(at: usize, lab: &Arc<Lab>, tree: Tree, reach: f64) -> Study {
        let played = vec![uci("d2d4")];
        let (lab, before) = (lab.clone(), Vec::new());
        let mut study = Study {
            at,
            pos: Chess::default(),
            lab,
            before,
            played,
            reach: Some(reach),
            looks: 1,
            tree: Some(tree),
            ideas: vec![],
            shown: Vec::new(),
            fill: Vec::new(),
            hope: None,
        };
        study.judge();
        study
    }

    #[test]
    fn an_idea_is_compared_with_the_move_of_the_repertoire() {
        let lab = Arc::new(lab(None));
        let study = study(7, &lab, example(&lab), 1.0);
        // 1.g4 would bring the most, but it costs more than allowed.
        let [idea] = study.ideas.as_slice() else { panic!("one idea") };
        assert_eq!((idea.at, idea.played.san.as_str(), idea.cost, idea.before), (7, "d4", 20, 0.0));
        assert_eq!(idea.moves.iter().map(|m| m.san.as_str()).collect::<Vec<_>>(), ["e4"]);
        assert!((idea.better - (idea.gain - idea.before)).abs() < 1e-9 && idea.gain > 0.4 * MISTAKE);
        assert_eq!(idea.steps.last().unwrap().replies.len(), 2);
        assert_eq!(idea.depth, SCAN);
    }

    #[test]
    fn a_position_is_worth_the_average_of_the_replies_and_the_best_own_move() {
        let lab = Arc::new(lab(None));
        let mut tree = Tree::rooted(Chess::default(), &lab);
        let e4 = grow(&mut tree, &lab, 0, &[("e2e4", 0.0, 20)])[0];
        let replies = grow(&mut tree, &lab, e4, &[("e7e5", 50.0, 20), ("c7c5", 45.0, 20), ("a7a6", 5.0, 20)]);
        // After 1...e5 the queen's move costs nothing and brings nothing, the knight's costs something and brings more.
        let own = grow(&mut tree, &lab, replies[0], &[("d1h5", 0.0, 20), ("g1f3", 0.0, 0)]);
        grow(&mut tree, &lab, own[0], &[("b8c6", 100.0, 20)]);
        grow(&mut tree, &lab, own[1], &[("b8c6", 50.0, 0), ("g7g6", 50.0, 600)]);
        let known = lock(&lab.memory.evaluations);
        let (best, brings) = tree.answer(replies[0], 2, 0.0, &known).unwrap();
        assert_eq!(best, 1);
        assert!(brings > 15.0);
        assert!((tree.value(e4, 3, 0.0, &known) - brings / 2.0).abs() < 1e-9, "the other replies bring nothing");
        assert_eq!(tree.value(e4, 1, 0.0, &known), 0.0);
        assert_eq!(tree.trap(e4, 3, 1.0, 0.0, &known).0, own[1]);
        // Both sides of the comparison are checked, but not the reply that is too rare to count.
        let mut basis = Vec::new();
        tree.basis(e4, 3, 1.0, 0.0, &known, &mut basis);
        assert!(basis.contains(&tree.nodes[own[1]].pos) && !basis.contains(&tree.nodes[replies[2]].pos));
    }

    #[test]
    fn small_losses_make_up_for_a_price_and_are_no_gain() {
        // 1.e4 costs 20, but nearly everybody gives that back with a reply that is too good to be a mistake.
        let lab = Arc::new(lab(None));
        let mut tree = Tree::rooted(Chess::default(), &lab);
        let roots = grow(&mut tree, &lab, 0, &[("d2d4", 0.0, 40), ("e2e4", 0.0, 20)]);
        grow(&mut tree, &lab, roots[0], &[("d7d5", 100.0, 40)]);
        grow(&mut tree, &lab, roots[1], &[("c7c5", 2.0, 20), ("e7e5", 98.0, 60)]);
        let known = lock(&lab.memory.evaluations);
        let choices = tree.choices(1, &known);
        assert_eq!(choices.iter().map(|c| (c.net, c.brings, c.cost)).collect::<Vec<_>>(), [(0.0, 0.0, 0), (0.0, 0.0, 20)]);
    }

    #[test]
    fn checkmate_is_an_answer_without_a_node() {
        let lab = Arc::new(lab(None));
        let pos = replay(None, &["e2e4", "e7e5", "f1c4", "b8c6", "d1h5", "g8f6"].map(String::from)).ok().unwrap();
        let mut tree = Tree::rooted(pos, &lab);
        grow(&mut tree, &lab, 0, &[("h5f7", 0.0, 0), ("h5e5", 0.0, -300)]);
        let mut known = lock(&lab.memory.evaluations);
        known.get_mut(&tree.nodes[0].branches[0].key).unwrap().mate = Some(0);
        assert!(tree.nodes[0].branches[0].node.is_none());
        assert_eq!(tree.answer(0, 2, 0.0, &known), Some((0, 0.0)));
    }

    #[tokio::test]
    async fn frequent_positions_come_first_and_the_list_has_an_end() {
        let shared = Arc::new(lab(None));
        let trees: Vec<_> = (0..3).map(|_| example(&shared)).collect();
        deepen(&shared, CHECKS[0]);
        let mut survey = Survey::new(&[decision("", "d2d4")], 2, lab).ok().unwrap();
        let with_reach = trees.into_iter().zip([0.1, 0.9, 0.5]).enumerate();
        survey.studies = with_reach.map(|(i, (tree, reach))| study(i, &shared, tree, reach)).collect();
        let ideas = survey.ideas();
        assert_eq!(ideas.iter().map(|i| (i.at, i.reach.round())).collect::<Vec<_>>(), [(1, 90.0), (2, 50.0)]);
    }

    #[test]
    fn a_slightly_better_evaluation_is_no_idea() {
        let lab = Arc::new(lab(None));
        let mut tree = Tree::rooted(Chess::default(), &lab);
        let roots = grow(&mut tree, &lab, 0, &[("d2d4", 0.0, 20), ("e2e4", 0.0, 40), ("c2c4", 0.0, 40)]);
        for root in &roots[..2] {
            grow(&mut tree, &lab, *root, &[("d7d5", 100.0, 40)]);
        }
        // Only after 1.c4 the opponent goes wrong, too.
        grow(&mut tree, &lab, roots[2], &[("d7d5", 80.0, 40), ("f7f6", 20.0, 240)]);
        let study = study(0, &lab, tree, 1.0);
        assert_eq!(study.ideas.iter().map(|i| i.moves[0].san.as_str()).collect::<Vec<_>>(), ["c4"]);
        // 1.e4 is no worse than 1.d4, so it can fill up the list.
        assert_eq!(study.fill.iter().map(|i| (i.moves[0].san.as_str(), i.quiet)).collect::<Vec<_>>(), [("e4", true)]);
        let mut survey = Survey::new(&[decision("", "d2d4")], 2, self::lab).ok().unwrap();
        survey.studies = vec![study];
        assert_eq!(survey.ideas().iter().map(|i| i.moves[0].san.as_str()).collect::<Vec<_>>(), ["e4"], "1.c4 is not checked");
        deepen(&survey.studies[0].lab, CHECKS[0]);
        survey.take(Done::Checked(0));
        assert_eq!(survey.ideas().iter().map(|i| i.moves[0].san.as_str()).collect::<Vec<_>>(), ["c4", "e4"]);
        let study = &survey.studies[0];
        assert!(study.hope.is_some_and(|hope| (hope - study.ideas[0].gain).abs() < 1e-9));
    }

    #[test]
    fn ideas_are_shown_after_a_check_and_leave_when_it_refutes_them() {
        let shared = Arc::new(lab(None));
        let mut survey = Survey::new(&[decision("", "d2d4")], 5, lab).ok().unwrap();
        let tree = example(&shared);
        let bad_reply = tree.nodes[2].branches[1].key;
        let another = example(&shared);
        survey.studies = vec![study(0, &shared, tree, 1.0), study(1, &shared, another, 0.5)];
        assert!(survey.ideas().is_empty());
        assert_eq!(survey.listed(false).len(), 2);
        assert_eq!(survey.studies[0].unchecked().map(|(depth, _)| depth), Some(CHECKS[0]));
        deepen(&shared, CHECKS[0]);
        survey.take(Done::Checked(0));
        // The second study rests on the same positions and is worked out as well.
        assert_eq!(survey.ideas().len(), 2);
        // A further look at positions of low depth does not hide what was found.
        lock(&shared.memory.evaluations).get_mut(&bad_reply).unwrap().depth = SCAN;
        survey.take(Done::Checked(0));
        assert_eq!(survey.ideas().iter().map(|i| i.depth).collect::<Vec<_>>(), [CHECKS[0]; 2]);
        lock(&shared.memory.evaluations).get_mut(&bad_reply).unwrap().cp = Some(20);
        survey.take(Done::Checked(0));
        assert!(survey.ideas().is_empty());
    }

    #[test]
    fn the_same_position_is_looked_at_once() {
        let decisions = [
            decision("", "e2e4"),
            decision("g1f3 g8f6 c2c4 e7e6", "b1c3"),
            decision("c2c4 e7e6 g1f3 g8f6", "g2g3 b1c3"),
            decision("e2e4 e7e5", "g1f3"),
        ];
        let mut survey = Survey::new(&decisions, 5, lab).ok().unwrap();
        assert_eq!(survey.studies.iter().map(|s| (s.at, s.played.len())).collect::<Vec<_>>(), [(0, 1), (1, 2), (3, 1)]);
        assert_eq!(survey.studies[0].reach, Some(1.0));
        assert_eq!(survey.studies[2].reach, None);
        // After 1.e4 the network says how many answer 1...e5.
        let e4 = survey.stops.iter().position(|s| s.before == ["e2e4"]).unwrap();
        survey.take(Done::Asked(e4, Arc::new(vec![(uci("e7e5"), 40.0), (uci("c7c5"), 30.0)])));
        assert!((survey.studies[2].reach.unwrap() - 0.4).abs() < 1e-6);
        // The English comes up in two orders of moves: 30 % of 50 % and 20 % of 40 %.
        let ways =
            [("g1f3", "g8f6", 50.0), ("g1f3 g8f6 c2c4", "e7e6", 30.0), ("c2c4", "e7e6", 20.0), ("c2c4 e7e6 g1f3", "g8f6", 40.0)];
        for (before, reply, percent) in ways {
            let before: Vec<_> = before.split_whitespace().collect();
            let stop = survey.stops.iter().position(|s| s.before == before).unwrap();
            survey.take(Done::Asked(stop, Arc::new(vec![(uci(reply), percent)])));
        }
        assert!((survey.studies[1].reach.unwrap() - 0.23).abs() < 1e-6);
        let Event::State { checked, total, .. } = survey.state(Instant::now(), false) else { panic!("a state") };
        assert_eq!((checked, total), (0, 3));
    }

    #[test]
    fn requests_are_checked() {
        let refused = |decisions: &[Decision]| Survey::new(decisions, 5, lab).err().map(|Failure(_, message)| message);
        assert_eq!(refused(&[decision("e2e4", "e7e5")]).as_deref(), Some("the opponent is to move in a position"));
        assert_eq!(refused(&[decision("e2e5", "g1f3")]).as_deref(), Some("illegal move"));
        assert_eq!(refused(&[decision("", "e2e5")]).as_deref(), Some("illegal move"));
        assert_eq!(refused(&[decision("", "")]).as_deref(), Some("a position has no move of the repertoire"));
        let many: Vec<_> = (0..=MAX_DECISIONS).map(|_| decision("", "e2e4")).collect();
        assert!(refused(&many).is_some() && refused(&many[1..]).is_none());
        assert!(serde_json::from_str::<Request>(r#"{"side":"white","engine":"x","delta":50,"decisions":[],"more":1}"#).is_err());
    }
}
