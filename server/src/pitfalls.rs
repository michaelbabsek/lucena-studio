//! Finds lines in which players of a given strength go wrong most often.
//!
//! A tree grows from one position. Where the opponent is to move, a policy network (Maia) says how often each move is
//! played and Stockfish what it costs; the average is what the opponent gives away there. Where the user is to move,
//! every move is a branch as long as the moves of the line together stay within the allowed cost. What such a move is
//! worse by only has to be paid if the opponent finds the right answer (see [`Spot::decided`]). The search goes on
//! until the client leaves. A quick pass looks at every own move first, so that good ones are on the list after a moment.
//! Then the same tree is gone through again and widened at a low depth, and the best lines are checked at higher ones.
//! [`repertoire`] asks the same of every position of a repertoire.

mod glance;
mod repertoire;

use std::{
    cmp::Ordering,
    collections::{BinaryHeap, HashMap, HashSet},
    hash::{BuildHasherDefault, Hasher},
    sync::{
        Arc, Mutex, PoisonError,
        atomic::{AtomicUsize, Ordering as Atomic},
    },
    time::{Duration, Instant},
};

use axum::{
    Extension, Router,
    extract::{
        State, WebSocketUpgrade,
        ws::{Message, WebSocket},
    },
    response::Response,
    routing::get,
};
use serde::{Deserialize, Serialize};
use shakmaty::{Chess, Color, Position, san::SanPlus, uci::UciMove};
use tokio::{
    sync::{mpsc, oneshot},
    task::JoinSet,
};

use crate::{
    analysis::{self, Evaluation},
    api::{App, Failure, Reply as Answer, bad},
    chess,
    engine::{self, Analyse, Definition, Kind, Question, Reserve},
    level::{self, Pool},
};

/// Depth while the tree grows.
const SCAN: u16 = 12;
/// Depth of the quick pass, and the one with which it chooses own moves further on.
const QUICK: u16 = 8;
const QUICK_GLANCE: u16 = 4;
/// The quick pass goes this many half moves deep and into so many positions. Its choices are made again at `SCAN`.
const QUICK_PLIES: usize = 3;
const QUICK_NODES: usize = 60;
/// Puts every first move before all that follows.
const EARLY: f64 = 100.0;
/// Own moves further on that it looks at and follows.
const QUICK_FURTHER: usize = 4;
/// Depths with which so many of the best lines are checked again, in this order and never more than are asked for.
/// Depth 15 costs a fraction of 18 and already sorts out most lines that only looked good; the very first ones still get
/// a reliable number early.
/// At `SCAN`, the rare replies are filled in that were left out while the tree grew.
const CHECKS: [(u16, usize); 7] = [(SCAN, 8), (15, 8), (SCAN, MAX_LINES), (18, 3), (15, MAX_LINES), (18, MAX_LINES), (22, 8)];
/// The depth for lines that only fill up the list.
const FILLING: u16 = 15;
/// A short look at all own moves, which decides about the ones worth the depth above.
const GLANCE: u16 = 7;
/// So many own moves get through at most, and only if they look no worse than this (centipawns) beyond the allowed cost.
const PROMISING: usize = 10;
const LEEWAY: i32 = 150;
/// Lines that seem too expensive by no more than this are checked too: the next depth may say otherwise.
const DOUBTFUL: i32 = 30;
/// Stockfish processes: as many as leave four cores free, within these bounds.
const SEARCHERS: [usize; 2] = [4, 6];
/// So long they wait for the next search, like Maia does.
const IDLE: Duration = Duration::from_secs(180);
/// A reply is checked again if it can move the gain of its line by this many percentage points. Its loss counts as at
/// least `DOUBT`, because the low depth may have missed something.
const MATTERS: f64 = 0.2;
const DOUBT: f64 = 10.0;
const TASKS: usize = 8;
/// In the quick pass more of them, because they are short and Maia computes waiting positions together.
const QUICK_TASKS: usize = 24;
/// After so many new positions of the tree one line is checked, less often at the depths that take long.
const fn pause(depth: u16) -> usize {
    match depth {
        ..18 => 4,
        18..22 => 8,
        _ => 16,
    }
}

const MAX_DELTA: i32 = 300;
const MAX_NODES: usize = 40_000;
const MAX_TIME: Duration = Duration::from_secs(30 * 60);
/// How often the client hears of the search: at the beginning, when much changes, and after that.
const NEWS: [Duration; 2] = [Duration::from_millis(150), Duration::from_millis(700)];
const BEGINNING: Duration = Duration::from_secs(8);
const MAX_PLIES: usize = 600;
const MAX_CACHE: usize = 400_000;
/// Positions that fewer opponents than this share reach are not looked at.
const MIN_REACH: f64 = 0.01;
/// What opponents may still give away further on, in percentage points, if things go well.
const HOPE: f64 = 20.0;

/// Own moves that are tried at the start and further on.
const FIRST: usize = 20;
const FURTHER: usize = 6;
/// Moves of the opponent rarer than this (percent) are not judged.
const JUDGED: f32 = 1.0;
/// The opponent has to be likely to play along: rarer moves are not followed, and mistakes among them do not count.
/// The user's own moves may be as unusual as they like, they are meant to surprise.
const COMMON: f32 = 10.0;
/// The network learned from fast games. With hours on the clock people play bad moves less often than it says. Compared
/// with 7500 positions from classical tournament games between players of 1980 to 2480: moves that lose 10 points or
/// more came up 0.28 times as often, those of them that visibly give away material 0.12 times. Sound sacrifices were
/// not rarer. A loss makes a move less likely by the factor `exp(-loss / CARE)`, and by `SEEN` if it is visible, too.
const CARE: f64 = 7.0;
const SEEN: f64 = 0.5;
/// Pawns that a move has to lose at a glance to count as visible.
const VISIBLE: i32 = 2;
/// Percentage points. A loss counts from the first on, and fully from the second on: nobody makes use of small ones.
const INACCURACY: f64 = 5.0;
const MISTAKE: f64 = 10.0;
/// What the opponent has to give away on a line at least, in percentage points. Whether it is worth its cost only
/// decides about the order: the user has chosen what a surprise may cost.
const LEAST: f64 = 0.5;
/// With time to think there is less of everything.
const LEAST_CLASSICAL: f64 = 0.2;
/// Beyond this both sides know who wins; more centipawns cost nothing.
const DECIDED: i32 = 1000;

const MAX_LINES: usize = 20;
const DEFAULT_LINES: usize = 10;
/// Lines that begin with the same own move, but no more than half of the list.
const ALIKE: usize = 5;
/// The last position of a line must give this share of its gain, otherwise the line could end earlier.
const SHARE: f64 = 0.25;

pub fn routes() -> Router<App> {
    Router::new()
        .route("/pitfalls/session", get(session))
        .route("/pitfalls/repertoire", get(repertoire::session))
        .layer(Extension(Arc::new(Memory::default())))
}

/// What earlier searches found out, so that a second one with other settings is fast.
struct Memory {
    pool: Arc<Pool>,
    reserve: Arc<Reserve>,
    evaluations: Mutex<Known>,
    policies: Mutex<HashMap<(String, u16, i64), Policy>>,
}

impl Default for Memory {
    fn default() -> Self {
        let reserve = Arc::new(Reserve::new(SEARCHERS[1], IDLE));
        Self { pool: Arc::default(), reserve, evaluations: Mutex::default(), policies: Mutex::default() }
    }
}

type Policy = Arc<Vec<(UciMove, f32)>>;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    start: Option<String>,
    moves: Vec<String>,
    side: Side,
    engine: String,
    elo: Option<u16>,
    #[serde(default)]
    pace: Pace,
    /// Centipawns that the user's moves may cost together.
    delta: i32,
    /// How many lines are listed and checked.
    lines: Option<usize>,
}

/// How much time the opponent has.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Pace {
    /// Moves are as likely as the network says.
    Blitz,
    #[default]
    Classical,
}

impl Pace {
    fn least(self) -> f64 {
        match self {
            Self::Blitz => LEAST,
            Self::Classical => LEAST_CLASSICAL,
        }
    }
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Side {
    White,
    Black,
}

impl Side {
    fn color(self) -> Color {
        match self {
            Self::White => Color::White,
            Self::Black => Color::Black,
        }
    }
}

#[derive(Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum Event {
    State { positions: usize, seconds: u64, done: bool, lines: Vec<Line> },
    Error { message: String },
}

#[derive(Debug, Clone, PartialEq, Serialize)]
struct Played {
    uci: String,
    san: String,
}

/// A way to a position in which the opponent often goes wrong.
#[derive(Debug, Clone, Serialize)]
struct Line {
    moves: Vec<Played>,
    /// Percentage points of the expected score that the opponent gives away on this way on average, less `price`.
    gain: f64,
    /// The same for what the user's moves give away, as far as the opponents do not give it back.
    price: f64,
    /// Centipawns that the user's moves cost against best play.
    cost: i32,
    /// Percent of opponents who go along up to here.
    reach: f64,
    cp: Option<i32>,
    mate: Option<i32>,
    depth: u16,
    /// Only fills up the list: the opponent gives away next to nothing.
    quiet: bool,
    steps: Vec<Step>,
}

/// One decision of the opponent.
#[derive(Debug, Clone, Serialize)]
struct Step {
    at: usize,
    gain: f64,
    /// Percent of players who choose an inaccuracy or worse.
    mistake: f64,
    replies: Vec<Reply>,
}

#[derive(Debug, Clone, Serialize)]
struct Reply {
    uci: String,
    san: String,
    percent: f32,
    loss: f64,
    cp: Option<i32>,
    mate: Option<i32>,
    best: bool,
    answer: Option<Played>,
}

struct Node {
    pos: Chess,
    parent: Option<usize>,
    /// The move that led here.
    played: Option<UciMove>,
    /// Empty until the node was expanded.
    branches: Vec<Branch>,
}

/// A move from a node. `node` is missing if it is only judged and not followed.
struct Branch {
    uci: UciMove,
    key: i64,
    /// What the network says. How often the move really comes up is in `Replies`.
    percent: f32,
    /// Pawns that the move of an opponent loses at a glance.
    seen: i32,
    node: Option<usize>,
}

/// What the moves of the opponent lose in a position and how often they come up, in the order of the branches.
struct Replies {
    losses: Vec<f64>,
    /// From 0 to 1.
    shares: Vec<f64>,
    /// The average loss that counts.
    mean: f64,
    /// The average of what is too small to count as a gain. It still makes up for what the user's moves cost.
    small: f64,
}

struct Tree {
    nodes: Vec<Node>,
    me: Color,
    pace: Pace,
    delta: i32,
    /// How many lines are wanted.
    lines: usize,
}

/// A decision of the opponent as the last one of a possible line.
#[derive(Clone, Copy)]
struct Spot {
    node: usize,
    reach: f64,
    gain: f64,
    /// The part of `gain` that this decision brings.
    own: f64,
    /// Cost of the user's moves, in centipawns against best play, and as an average in percentage points like `gain`,
    /// less what the opponents gave back.
    cost: i32,
    price: f64,
    /// What is left of the price in the games that come here, not weighted with `reach`.
    debt: f64,
}

impl Spot {
    fn start(node: usize) -> Self {
        Self { node, reach: 1.0, gain: 0.0, own: 0.0, cost: 0, price: 0.0, debt: 0.0 }
    }

    fn net(&self) -> f64 {
        self.gain - self.price
    }

    /// After a decision of the opponent. A move that is worse by 5 points is only worse against the right answer. If the
    /// opponent misses that, the points are back, even where each of those replies loses too little to be a mistake.
    /// They make up for the price and are never a gain: nobody makes use of small losses.
    fn decided(self, replies: &Replies) -> Self {
        let own = self.reach * replies.mean;
        let back = self.debt.min(replies.small);
        Self { gain: self.gain + own, own, price: self.price - self.reach * back, debt: self.debt - back, ..self }
    }

    /// After a move of the user.
    fn paid(self, cost: i32, price: f64) -> Self {
        Self { cost: self.cost + cost, price: self.price + self.reach * price, debt: self.debt + price, ..self }
    }

    /// The best that can be expected of lines through this position.
    fn promise(&self) -> f64 {
        self.net() + self.reach * HOPE
    }

    /// What to look at first: deeper positions come up less often, and sharp lines tend to stay sharp.
    fn urgency(&self, plies: usize) -> f64 {
        self.reach * 0.9_f64.powf(plies as f64 / 2.0) * (1.0 + self.gain / 4.0)
    }
}

/// How much a loss counts for the gain.
fn counted(loss: f64) -> f64 {
    loss * ((loss - INACCURACY) / (MISTAKE - INACCURACY)).clamp(0.0, 1.0)
}

/// How likely a move stays, compared with what the network says, if there is time to look at it twice.
fn care(loss: f64, seen: i32) -> f64 {
    (-loss / CARE).exp() * if seen >= VISIBLE && loss >= INACCURACY { SEEN } else { 1.0 }
}

/// By the hash of the position. It is one already, so it is not hashed again: the tree asks for it very often.
type Known = HashMap<i64, Evaluation, BuildHasherDefault<Hashed>>;

#[derive(Default)]
struct Hashed(u64);

impl Hasher for Hashed {
    fn finish(&self) -> u64 {
        self.0
    }

    fn write(&mut self, bytes: &[u8]) {
        for b in bytes {
            self.0 = self.0.rotate_left(8) ^ u64::from(*b);
        }
    }

    fn write_i64(&mut self, key: i64) {
        self.0 = key.cast_unsigned();
    }
}

/// Expected score of `me` from 0 to 100. `mover` is the side to move in the evaluated position.
fn chance(e: &Evaluation, me: Color, mover: Color) -> f64 {
    let white = e.win_percent(mover.is_white());
    if me.is_white() { white } else { 100.0 - white }
}

fn centipawns(e: &Evaluation, me: Color, mover: Color) -> i32 {
    let white = match (e.mate, e.cp) {
        (Some(0), _) => {
            if mover.is_white() {
                -DECIDED
            } else {
                DECIDED
            }
        }
        (Some(m), _) => m.signum() * DECIDED,
        (None, cp) => cp.unwrap_or(0).clamp(-DECIDED, DECIDED),
    };
    if me.is_white() { white } else { -white }
}

fn after(pos: &Chess, uci: UciMove) -> Option<Chess> {
    let m = uci.to_move(pos).ok()?;
    let mut next = pos.clone();
    next.play_unchecked(m);
    Some(next)
}

fn named(pos: &Chess, uci: UciMove) -> Option<Played> {
    let m = uci.to_move(pos).ok()?;
    let san = SanPlus::from_move_and_play_unchecked(&mut pos.clone(), m).to_string();
    Some(Played { uci: uci.to_string(), san })
}

fn branches(pos: &Chess, mine: bool, list: Vec<(UciMove, f32)>) -> Vec<Branch> {
    let seen: HashMap<_, _> = if mine { HashMap::new() } else { glance::losses(pos).into_iter().collect() };
    let branch = |(uci, percent)| {
        let key = chess::key(&after(pos, uci)?);
        Some(Branch { uci, key, percent, seen: seen.get(&uci).copied().unwrap_or(0), node: None })
    };
    list.into_iter().filter_map(branch).collect()
}

impl Tree {
    fn replies(&self, node: usize, known: &Known) -> Replies {
        let branches = &self.nodes[node].branches;
        let value = |b: &Branch| known.get(&b.key).map(|e| chance(e, self.me, self.me));
        // Compared with each other and not with the position before: they were all searched to the same depth.
        let best = branches.iter().filter_map(value).fold(100.0, f64::min);
        let loss = |b: &Branch| value(b).map_or(0.0, |v| v - best);
        let losses: Vec<_> = branches.iter().map(loss).collect();
        let said = |b: &Branch| f64::from(b.percent) / 100.0;
        let mut shares: Vec<_> = match self.pace {
            Pace::Blitz => branches.iter().map(said).collect(),
            Pace::Classical => branches.iter().zip(&losses).map(|(b, l)| said(b) * care(*l, b.seen)).collect(),
        };
        // What the bad moves lose in likelihood goes to the others.
        let (before, now) = (branches.iter().map(said).sum::<f64>(), shares.iter().sum::<f64>());
        if now > 0.0 {
            shares.iter_mut().for_each(|s| *s *= before / now);
        }
        let common = || branches.iter().zip(&losses).zip(&shares).filter(|((b, _), _)| b.percent >= COMMON);
        let mean = common().map(|((_, l), share)| share * counted(*l)).sum();
        // The price of the move before comes from the evaluation of this position, so what makes up for it does as well.
        let here = known.get(&chess::key(&self.nodes[node].pos)).map_or(best, |e| chance(e, self.me, !self.me));
        let excess = (here - best).max(0.0);
        let small = common().map(|((_, l), share)| share * (l - excess - counted(*l)).max(0.0)).sum();
        Replies { losses, shares, mean, small }
    }

    /// The best move of the opponent, only one of several equal ones.
    fn best_reply(&self, node: &Node, known: &Known) -> Option<i64> {
        let value = |b: &Branch| known.get(&b.key).map_or(f64::MAX, |e| chance(e, self.me, self.me));
        node.branches.iter().min_by(|a, b| value(a).total_cmp(&value(b))).map(|b| b.key)
    }

    /// Own moves with their cost in centipawns.
    fn costs(&self, node: usize, known: &Known) -> Vec<i32> {
        let value = |b: &Branch| known.get(&b.key).map(|e| centipawns(e, self.me, !self.me));
        let branches = &self.nodes[node].branches;
        let best = branches.iter().filter_map(value).max().unwrap_or(0);
        branches.iter().map(|b| value(b).map_or(i32::MAX / 2, |v| best - v)).collect()
    }

    /// Own moves with their cost in percentage points of the expected score.
    fn prices(&self, node: usize, known: &Known) -> Vec<f64> {
        let value = |b: &Branch| known.get(&b.key).map(|e| chance(e, self.me, !self.me));
        let branches = &self.nodes[node].branches;
        let best = branches.iter().filter_map(value).fold(0.0, f64::max);
        branches.iter().map(|b| value(b).map_or(100.0, |v| best - v)).collect()
    }

    fn mine(&self, node: usize) -> bool {
        self.nodes[node].pos.turn() == self.me
    }

    /// Every decision of the opponent that can be reached within the allowed cost.
    fn spots(&self, known: &Known, allowed: i32) -> Vec<Spot> {
        let mut out = Vec::new();
        let mut open = vec![Spot::start(0)];
        while let Some(at) = open.pop() {
            let branches = &self.nodes[at.node].branches;
            if branches.is_empty() {
                continue;
            }
            if self.mine(at.node) {
                let prices = self.prices(at.node, known);
                for ((b, cost), price) in branches.iter().zip(self.costs(at.node, known)).zip(prices) {
                    if let Some(node) = b.node.filter(|_| at.cost + cost <= allowed) {
                        open.push(Spot { node, ..at.paid(cost, price) });
                    }
                }
                continue;
            }
            let replies = self.replies(at.node, known);
            let here = at.decided(&replies);
            out.push(here);
            for (b, share) in branches.iter().zip(replies.shares) {
                if let Some(node) = b.node {
                    open.push(Spot { node, reach: at.reach * share, ..here });
                }
            }
        }
        out
    }

    /// Nodes from the root to `node`, both included.
    fn way(&self, node: usize) -> Vec<usize> {
        let mut way: Vec<_> = std::iter::successors(Some(node), |n| self.nodes[*n].parent).collect();
        way.reverse();
        way
    }

    /// The best lines after their price, best first. Of lines that contain each other only one stays.
    /// `spots` are those within at least the `allowed` cost.
    fn best(&self, spots: &[Spot], allowed: i32) -> Vec<Spot> {
        let good = |s: &&Spot| s.cost <= allowed && s.own >= SHARE * s.gain && !self.quiet(s);
        let mut out = Vec::new();
        self.choose(&mut out, spots.iter().filter(good).copied().collect(), true);
        out
    }

    /// Whether the opponent gives away next to nothing on a line.
    fn quiet(&self, spot: &Spot) -> bool {
        spot.gain < self.pace.least()
    }

    /// What fills up the list if there are not enough of the best lines: others within the allowed cost, best first.
    fn fill(&self, spots: &[Spot], best: &[Spot]) -> Vec<Spot> {
        let mut out = best.to_vec();
        for strict in [true, false] {
            if out.len() < self.lines {
                let quiet = spots.iter().filter(|s| s.cost <= self.delta && self.quiet(s)).copied().collect();
                self.choose(&mut out, quiet, strict);
            }
        }
        out.split_off(best.len())
    }

    /// Adds the best of `spots` to a list until it is long enough. A `strict` choice leaves out lines that contain
    /// one of the list or are contained, and too many with the same beginning.
    fn choose(&self, out: &mut Vec<Spot>, mut spots: Vec<Spot>, strict: bool) {
        spots.sort_by(|a, b| b.net().total_cmp(&a.net()).then(a.cost.cmp(&b.cost)).then(a.node.cmp(&b.node)));
        let (mut ends, mut through) = (HashSet::new(), HashSet::new());
        let (mut positions, mut starts) = (HashSet::new(), HashMap::<usize, usize>::new());
        let listed = out.len();
        for (i, spot) in std::mem::take(out).into_iter().chain(spots).enumerate() {
            if out.len() == self.lines {
                break;
            }
            let way = self.way(spot.node);
            let Some(first) = way.windows(2).find(|w| self.mine(w[0])).map(|w| w[1]) else { continue };
            let contained = through.contains(&spot.node) || way.iter().any(|n| ends.contains(n));
            let alike = starts.entry(first).or_default();
            let refused = strict && (contained || *alike >= ALIKE.min(self.lines.div_ceil(2)));
            // What is in the list already stays there.
            if !positions.insert(chess::key(&self.nodes[spot.node].pos)) || (i >= listed && refused) {
                continue;
            }
            *alike += 1;
            ends.insert(spot.node);
            through.extend(way);
            out.push(spot);
        }
    }

    /// The positions on which the numbers of a line rest.
    fn rests_on(&self, node: usize, depth: u16, known: &Known) -> Vec<Chess> {
        let way = self.way(node);
        let mut out = vec![self.nodes[node].pos.clone()];
        let mut reach = 1.0;
        for (i, at) in way.iter().enumerate() {
            let n = &self.nodes[*at];
            let next = way.get(i + 1);
            if self.mine(*at) {
                let costs = self.costs(*at, known);
                let wanted =
                    n.branches.iter().zip(costs).filter(|(b, cost)| *cost == 0 || (next.is_some() && b.node.as_ref() == next));
                out.extend(wanted.filter_map(|(b, _)| after(&n.pos, b.uci)));
            } else {
                let Replies { losses, shares, .. } = self.replies(*at, known);
                // The others are compared with the best reply, so it always counts.
                let best = self.best_reply(n, known);
                let wanted = n.branches.iter().zip(losses.iter().zip(&shares)).filter(|(b, (loss, share))| {
                    let weight = reach * *share;
                    Some(b.key) == best
                        || depth <= SCAN
                        || (next.is_some() && b.node.as_ref() == next)
                        || weight * loss.max(DOUBT) >= MATTERS
                });
                out.extend(wanted.filter_map(|(b, _)| after(&n.pos, b.uci)));
                if let Some(i) = next.and_then(|next| n.branches.iter().position(|b| b.node.as_ref() == Some(next))) {
                    reach *= shares[i];
                }
            }
        }
        out
    }

    fn line(&self, spot: &Spot, known: &Known) -> Line {
        let way = self.way(spot.node);
        let moves = way.windows(2).filter_map(|w| named(&self.nodes[w[0]].pos, self.nodes[w[1]].played?)).collect();
        let mut reach = 1.0;
        let mut steps = Vec::new();
        for (at, node) in way.iter().enumerate().filter(|(_, n)| !self.mine(**n)) {
            let n = &self.nodes[*node];
            let Replies { losses, shares, mean, .. } = self.replies(*node, known);
            let wrong = losses.iter().zip(&shares).filter(|(l, _)| **l >= INACCURACY);
            let mistake = wrong.map(|(_, share)| share * 100.0).sum();
            let least = losses.iter().copied().fold(f64::INFINITY, f64::min);
            let best = self.best_reply(n, known);
            let mut replies: Vec<_> = n
                .branches
                .iter()
                .zip(losses.iter().zip(&shares))
                .filter_map(|(b, (loss, share))| {
                    let Played { uci, san } = named(&n.pos, b.uci)?;
                    let e = known.get(&b.key)?;
                    let answer = e
                        .best
                        .as_ref()
                        .filter(|_| *loss >= INACCURACY)
                        .and_then(|m| named(&after(&n.pos, b.uci)?, m.parse().ok()?));
                    let best = *loss <= least && Some(b.key) == best;
                    Some(Reply { uci, san, percent: (share * 100.0) as f32, loss: *loss, cp: e.cp, mate: e.mate, best, answer })
                })
                .collect();
            replies.sort_by(|a, b| b.percent.total_cmp(&a.percent));
            steps.push(Step { at, gain: reach * mean, mistake, replies });
            if let Some(i) = way.get(at + 1).and_then(|next| n.branches.iter().position(|b| b.node == Some(*next))) {
                reach *= shares[i];
            }
        }
        let depth =
            self.rests_on(spot.node, u16::MAX, known).iter().filter_map(|p| known.get(&chess::key(p))).map(|e| e.depth).min();
        let end = known.get(&chess::key(&self.nodes[spot.node].pos));
        Line {
            moves,
            gain: spot.net(),
            price: spot.price,
            cost: spot.cost.max(0),
            reach: spot.reach * 100.0,
            cp: end.and_then(|e| e.cp),
            mate: end.and_then(|e| e.mate),
            depth: depth.unwrap_or(SCAN),
            quiet: self.quiet(spot),
            steps,
        }
    }
}

/// Open nodes, the most promising first.
struct Open {
    priority: f64,
    node: usize,
}

impl PartialEq for Open {
    fn eq(&self, other: &Self) -> bool {
        self.cmp(other) == Ordering::Equal
    }
}
impl Eq for Open {}
impl PartialOrd for Open {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}
impl Ord for Open {
    fn cmp(&self, other: &Self) -> Ordering {
        self.priority.total_cmp(&other.priority).then(other.node.cmp(&self.node))
    }
}

/// The engines of one search.
struct Lab {
    memory: Arc<Memory>,
    network: Definition,
    elo: Option<u16>,
    start: Option<String>,
    questions: mpsc::Sender<Question>,
    me: Color,
    pace: Pace,
    delta: i32,
    calculated: AtomicUsize,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Lab {
    /// Makes sure that all positions are known at least to this depth.
    async fn evaluate(&self, positions: &[Chess], depth: u16) -> Answer<()> {
        let mut waiting = Vec::new();
        let mut asked = HashSet::new();
        for pos in positions {
            let key = chess::key(pos);
            if !asked.insert(key) || lock(&self.memory.evaluations).get(&key).is_some_and(|e| e.depth >= depth) {
                continue;
            }
            if let Some(over) = analysis::finished(pos) {
                lock(&self.memory.evaluations).insert(key, over);
                continue;
            }
            let (reply, answer) = oneshot::channel();
            let question = Question { pos: pos.clone(), depth, reply };
            self.questions.send(question).await.map_err(|_| bad("the engine stopped"))?;
            waiting.push((key, answer));
        }
        let mut found = Vec::new();
        for (key, answer) in waiting {
            let line = answer.await.map_err(|_| bad("the engine stopped"))?;
            if depth > GLANCE {
                self.calculated.fetch_add(1, Atomic::Relaxed);
            }
            found.push((key, Evaluation { cp: line.cp, mate: line.mate, best: line.pv.first().cloned(), depth }));
        }
        // All together: moves that are compared with each other should have the same depth.
        let mut known = lock(&self.memory.evaluations);
        for (key, e) in found {
            // Another task may have looked deeper in the meantime.
            if known.get(&key).is_none_or(|old| old.depth <= depth) {
                known.insert(key, e);
            }
        }
        Ok(())
    }

    /// `moves` lead from the start to `pos`.
    async fn policy(&self, moves: Vec<String>, pos: &Chess) -> Answer<Policy> {
        let key = (self.network.id.clone(), self.elo.unwrap_or(0), chess::key(pos));
        if let Some(known) = lock(&self.memory.policies).get(&key) {
            return Ok(known.clone());
        }
        let request = Analyse {
            id: 0,
            start: self.start.clone(),
            moves,
            lines: 1,
            threads: 1,
            hash: 16,
            depth: None,
            clock: None,
            elo: self.elo,
        };
        let chances = self.memory.pool.ask(&self.network, &request).await?;
        let moves = chances.iter().filter_map(|c| Some((level::standard(pos, &c.uci)?.parse().ok()?, c.percent)));
        let policy: Policy = Arc::new(moves.collect());
        lock(&self.memory.policies).insert(key, policy.clone());
        Ok(policy)
    }

    /// The own moves that are worth a closer look at this depth.
    async fn promising(&self, pos: &Chess, depth: u16) -> Answer<Vec<UciMove>> {
        let (glance, most) = if depth < SCAN { (QUICK_GLANCE, QUICK_FURTHER) } else { (GLANCE, PROMISING) };
        let all: Vec<_> = pos.legal_moves().iter().map(|m| m.to_uci(shakmaty::CastlingMode::Standard)).collect();
        if all.len() <= FURTHER {
            return Ok(all);
        }
        let children: Vec<_> = all.iter().filter_map(|m| after(pos, *m)).collect();
        self.evaluate(&children, glance).await?;
        let known = lock(&self.memory.evaluations);
        let value = |m: &UciMove| Some(centipawns(known.get(&chess::key(&after(pos, *m)?))?, self.me, !self.me));
        let valued = all.iter().filter_map(|m| Some((*m, value(m)?))).collect();
        let best = known.get(&chess::key(pos)).and_then(|e| e.best.as_ref()?.parse().ok());
        Ok(select(valued, best, self.delta + LEEWAY, most))
    }

    /// The moves from a position. Those that count are known at least to `depth` afterwards.
    async fn expand(&self, pos: &Chess, moves: Vec<String>, mine: bool, first: bool, depth: u16) -> Answer<Vec<(UciMove, f32)>> {
        let mut best = None;
        let mut list: Vec<(UciMove, f32)> = if mine && first {
            pos.legal_moves().iter().map(|m| (m.to_uci(shakmaty::CastlingMode::Standard), 0.0)).collect()
        } else if mine {
            self.promising(pos, depth).await?.into_iter().map(|m| (m, 0.0)).collect()
        } else {
            self.evaluate(std::slice::from_ref(pos), depth).await?;
            best = lock(&self.memory.evaluations).get(&chess::key(pos)).and_then(|e| e.best.as_ref()?.parse().ok());
            let policy = self.policy(moves, pos).await?;
            policy.iter().filter(|(m, percent)| *percent >= JUDGED || Some(*m) == best).copied().collect()
        };
        list.retain(|(m, _)| after(pos, *m).is_some());
        // Rare replies do not count, so they have to wait until the line is checked.
        let needed = list.iter().filter(|(m, percent)| mine || *percent >= COMMON || Some(*m) == best);
        let children: Vec<_> = needed.filter_map(|(m, _)| after(pos, *m)).collect();
        self.evaluate(&children, depth).await?;
        Ok(list)
    }
}

/// The best moves by value within `allowed`, and always the one the engine chose at a higher depth.
fn select(mut moves: Vec<(UciMove, i32)>, best: Option<UciMove>, allowed: i32, most: usize) -> Vec<UciMove> {
    moves.sort_by_key(|(_, value)| std::cmp::Reverse(*value));
    let top = moves.first().map_or(0, |(_, value)| *value);
    let good = moves.iter().enumerate().filter(|(i, (m, value))| (*i < most && top - value <= allowed) || Some(*m) == best);
    good.map(|(_, (m, _))| *m).collect()
}

enum Done {
    Expanded(usize, Vec<(UciMove, f32)>),
    Checked,
    /// Maia runs.
    Ready,
}

struct Search {
    lab: Arc<Lab>,
    tree: Tree,
    open: BinaryHeap<Open>,
    /// Positions that cannot get a line into the list any more. They wait until all of the list is checked.
    later: Vec<Open>,
    tasks: JoinSet<Answer<Done>>,
    /// Moves from the start to the searched position.
    before: Vec<String>,
    /// Ends of lines that are being checked right now.
    checking: bool,
    since_check: usize,
    /// How large that has to be before it is worth looking for something to check.
    patience: usize,
    /// During the quick pass: what it has looked at or left out. All of that comes up again afterwards.
    quick: Option<Vec<Open>>,
    /// What a line needs to get into the list, as far as that is known.
    bar: f64,
}

impl Search {
    fn moves_to(&self, node: usize) -> Vec<String> {
        let way = self.tree.way(node);
        let played = way.iter().filter_map(|n| self.tree.nodes[*n].played).map(|m| m.to_string());
        self.before.iter().cloned().chain(played).collect()
    }

    /// What a line needs to get into the list, and the first one that is not checked deeply enough, with what is missing.
    fn unchecked(&self) -> (f64, Option<(u16, Vec<Chess>)>) {
        let known = lock(&self.lab.memory.evaluations);
        let spots = self.tree.spots(&known, self.tree.delta + DOUBTFUL);
        let listed = self.tree.best(&spots, self.tree.delta);
        let doubtful = self.tree.best(&spots, self.tree.delta + DOUBTFUL);
        let lacking = |spot: &Spot, depth: u16| {
            let shallow = |p: &Chess| known.get(&chess::key(p)).is_none_or(|e| e.depth < depth);
            let missing: Vec<_> = self.tree.rests_on(spot.node, depth, &known).into_iter().filter(shallow).collect();
            (!missing.is_empty()).then_some((depth, missing))
        };
        let check = |(depth, count): &(u16, usize)| {
            // Doubtful lines come second, so that they never keep the listed ones waiting.
            listed.iter().take(*count).chain(doubtful.iter().take(*count)).find_map(|spot| lacking(spot, *depth))
        };
        let fill = self.tree.fill(&spots, &listed);
        // What the quick pass left behind in the rest of the list. It is not much, and until then its numbers are poor.
        let hasty = |spot: &Spot| {
            let shallow = |p: &Chess| known.get(&chess::key(p)).is_some_and(|e| e.depth < SCAN);
            let missing: Vec<_> = self.tree.rests_on(spot.node, u16::MAX, &known).into_iter().filter(shallow).collect();
            (!missing.is_empty()).then_some((SCAN, missing))
        };
        let missing = check(&CHECKS[0]).or_else(|| fill.iter().find_map(hasty)).or_else(|| CHECKS[1..].iter().find_map(check));
        // With nothing left to check, there is time for the positions that were put off.
        let bar = listed.get(self.tree.lines - 1).filter(|_| missing.is_some()).map_or(f64::NEG_INFINITY, Spot::net);
        // What only fills up the list comes last, and not at the depths that take long.
        let filling = || [SCAN, FILLING].into_iter().find_map(|depth| fill.iter().find_map(|spot| lacking(spot, depth)));
        (bar, missing.or_else(filling))
    }

    /// Whether the tree cannot grow at the moment.
    fn stuck(&self) -> bool {
        self.open.is_empty() || self.tree.nodes.len() >= MAX_NODES
    }

    fn check(&mut self) {
        let (bar, missing) = self.unchecked();
        let stuck = self.stuck();
        // What had no chance before may have one now. Without a bar, only the cost was in the way.
        if bar < self.bar || bar == f64::NEG_INFINITY {
            self.open.extend(self.later.drain(..));
        }
        self.bar = bar;
        let Some((depth, positions)) = missing else { return };
        if self.since_check < pause(depth) && !stuck {
            // Something new and more urgent may turn up in the meantime.
            self.patience = pause(depth).min(self.since_check + pause(SCAN));
            return;
        }
        (self.since_check, self.patience) = (0, pause(SCAN));
        self.checking = true;
        let lab = self.lab.clone();
        self.tasks.spawn(async move { lab.evaluate(&positions, depth).await.map(|()| Done::Checked) });
    }

    fn fill(&mut self) {
        if self.quick.is_some() {
            self.expand();
            if !self.tasks.is_empty() {
                return;
            }
            for mut seen in self.quick.take().into_iter().flatten() {
                if self.tree.nodes[seen.node].parent == Some(0) {
                    seen.priority -= EARLY;
                }
                self.open.push(seen);
            }
        }
        if !self.checking && (self.since_check >= self.patience || self.stuck()) {
            self.check();
        }
        self.expand();
        if self.tasks.is_empty() {
            // All that was open has been put off. Checking brings it back if there is nothing better to do.
            self.check();
            self.expand();
        }
    }

    fn expand(&mut self) {
        let (tasks, depth) = if self.quick.is_some() { (QUICK_TASKS, QUICK) } else { (TASKS, SCAN) };
        while self.tasks.len() < tasks && self.tree.nodes.len() < MAX_NODES {
            let Some(node) = self.next() else { break };
            let (lab, pos, moves, mine) =
                (self.lab.clone(), self.tree.nodes[node].pos.clone(), self.moves_to(node), self.tree.mine(node));
            self.tasks.spawn(async move {
                lab.expand(&pos, moves, mine, node == 0, depth).await.map(|list| Done::Expanded(node, list))
            });
        }
    }

    /// The most urgent open position that can still get a line into the list.
    fn next(&mut self) -> Option<usize> {
        let known = lock(&self.lab.memory.evaluations);
        while let Some(next) = self.open.pop() {
            if let Some(seen) = &mut self.quick {
                let (node, plies) = (next.node, self.tree.way(next.node).len() - 1);
                let wanted = seen.iter().filter(|o| !self.tree.nodes[o.node].branches.is_empty()).count() < QUICK_NODES;
                seen.push(next);
                if plies <= QUICK_PLIES && wanted {
                    return Some(node);
                }
                continue;
            }
            // Checks may have changed the way there, and the next ones may change it back.
            if self.reached(next.node, &known).is_some_and(|here| here.promise() >= self.bar) {
                return Some(next.node);
            }
            self.later.push(next);
        }
        None
    }

    fn grow(&mut self, at: usize, list: Vec<(UciMove, f32)>) {
        self.since_check += 1;
        let pos = self.tree.nodes[at].pos.clone();
        let mine = self.tree.mine(at);
        let known = lock(&self.lab.memory.evaluations);
        let Some(here) = self.reached(at, &known) else {
            // Too expensive since a check. The next one may say otherwise.
            // In the quick pass it comes up again anyway.
            if self.quick.is_none() {
                self.later.push(Open { priority: 0.0, node: at });
            }
            return;
        };
        let old = std::mem::replace(&mut self.tree.nodes[at].branches, branches(&pos, mine, list));
        // After the quick pass, what was found behind a move stays.
        for b in &mut self.tree.nodes[at].branches {
            b.node = old.iter().find(|o| o.uci == b.uci).and_then(|o| o.node);
        }
        // Branches with what is known on arriving there.
        let mut follow = Vec::new();
        if mine {
            let (costs, prices) = (self.tree.costs(at, &known), self.tree.prices(at, &known));
            let mut order: Vec<_> = (0..costs.len()).filter(|i| here.cost + costs[*i] <= self.tree.delta).collect();
            order.sort_by_key(|i| costs[*i]);
            order.truncate(match at {
                0 => FIRST,
                _ if self.quick.is_some() => QUICK_FURTHER,
                _ => FURTHER,
            });
            let spot = |i: usize| here.paid(costs[i], prices[i]);
            follow.extend(order.into_iter().enumerate().map(|(rank, i)| (i, spot(i), 1.0 / (1.0 + 0.15 * rank as f64))));
        } else {
            let replies = self.tree.replies(at, &known);
            let here = here.decided(&replies);
            let shares = self.tree.nodes[at].branches.iter().zip(replies.shares).enumerate();
            let common = shares.filter(|(_, (b, _))| b.percent >= COMMON);
            follow.extend(common.map(|(i, (_, share))| (i, Spot { reach: here.reach * share, ..here }, 1.0)));
        }
        let plies = self.tree.way(at).len();
        drop(known);
        for (i, spot, share) in follow {
            // Without a node a rare reply can still be followed when the next look says that it is less rare.
            if self.tree.nodes[at].branches[i].node.is_some() || spot.reach < MIN_REACH {
                continue;
            }
            let uci = self.tree.nodes[at].branches[i].uci;
            let Some(next) = after(&pos, uci).filter(|p| analysis::finished(p).is_none()) else { continue };
            let node = self.tree.nodes.len();
            self.tree.nodes.push(Node { pos: next, parent: Some(at), played: Some(uci), branches: Vec::new() });
            self.tree.nodes[at].branches[i].node = Some(node);
            // The quick pass sees every first move before it goes on.
            let first = if at == 0 && self.quick.is_some() { EARLY } else { 0.0 };
            self.open.push(Open { priority: first + spot.urgency(plies) * share, node });
        }
    }

    /// Reach, gain and cost on arriving at a node, or nothing if the way became too expensive.
    fn reached(&self, node: usize, known: &Known) -> Option<Spot> {
        let way = self.tree.way(node);
        let mut at = Spot::start(node);
        for step in way.windows(2) {
            let i = self.tree.nodes[step[0]].branches.iter().position(|b| b.node == Some(step[1]))?;
            if self.tree.mine(step[0]) {
                at = at.paid(self.tree.costs(step[0], known)[i], self.tree.prices(step[0], known)[i]);
            } else {
                let replies = self.tree.replies(step[0], known);
                at = at.decided(&replies);
                at.reach *= replies.shares[i];
            }
        }
        (at.cost <= self.tree.delta + DOUBTFUL).then_some(at)
    }

    fn lines(&self) -> Vec<Line> {
        let known = lock(&self.lab.memory.evaluations);
        let spots = self.tree.spots(&known, self.tree.delta);
        let best = self.tree.best(&spots, self.tree.delta);
        let fill = self.tree.fill(&spots, &best);
        best.iter().chain(&fill).map(|s| self.tree.line(s, &known)).collect()
    }
}

/// The client sends one `Request` and gets events until nothing is left to search. Closing the socket ends the search.
async fn session(State(app): State<App>, Extension(memory): Extension<Arc<Memory>>, ws: WebSocketUpgrade) -> Response {
    ws.max_message_size(64 << 10).on_upgrade(async move |mut socket| {
        let Some(Ok(Message::Text(text))) = socket.recv().await else { return };
        if let Err(Failure(_, message)) = serve(&app, memory, &mut socket, &text).await {
            send(&mut socket, &Event::Error { message }).await;
        }
    })
}

async fn send(socket: &mut WebSocket, event: &impl Serialize) -> bool {
    match serde_json::to_string(event) {
        Ok(text) => socket.send(Message::Text(text.into())).await.is_ok(),
        Err(_) => false,
    }
}

/// The position after `moves`.
fn replay(start: Option<&str>, moves: &[String]) -> Answer<Chess> {
    let mut pos = match start {
        Some(fen) => chess::parse_fen(fen).map_err(|e| bad(&e.to_string()))?,
        None => Chess::default(),
    };
    for text in moves {
        let uci: UciMove = text.parse().map_err(|_| bad("invalid move"))?;
        pos = after(&pos, uci).ok_or_else(|| bad("illegal move"))?;
    }
    Ok(pos)
}

fn imitator(app: &App, id: &str) -> Answer<Definition> {
    let network = app.inner.engines.iter().find(|e| e.id == id && e.kind == Kind::Policy);
    network.cloned().ok_or_else(|| bad("this engine does not imitate people"))
}

fn strength(network: &Definition, elo: Option<u16>) -> Option<u16> {
    network.elo.map(|[low, high]| elo.unwrap_or(1500).clamp(low, high))
}

/// Starts the Stockfish processes. They answer until the `JoinSet` is dropped.
/// Engines that answer until the sender is dropped. They stop then, and wait for the next search.
fn start(app: &App, memory: &Memory) -> Answer<mpsc::Sender<Question>> {
    let stockfish = analysis::searcher(app, None)?;

    let [least, most] = SEARCHERS;
    let cores = std::thread::available_parallelism().map_or(least, usize::from);
    let mut seats = Vec::new();
    for _ in 0..cores.saturating_sub(4).clamp(least, most) {
        match app.inner.budget.seat() {
            Ok(seat) => seats.push(seat),
            Err(_) if !seats.is_empty() => break,
            Err(e) => return Err(bad(&e.to_string())),
        }
    }
    let (questions, asked) = mpsc::channel(seats.len());
    let asked = Arc::new(tokio::sync::Mutex::new(asked));
    for seat in seats {
        let (def, asked, reserve) = (stockfish.clone(), asked.clone(), memory.reserve.clone());
        tokio::spawn(async move {
            if let Err(e) = engine::answer(&def, seat, &asked, &reserve).await {
                tracing::warn!(error = %e, "engine worker ended");
            }
        });
    }
    if lock(&memory.evaluations).len() > MAX_CACHE {
        lock(&memory.evaluations).clear();
        lock(&memory.policies).clear();
    }
    Ok(questions)
}

fn prepare(app: &App, memory: Arc<Memory>, text: &str) -> Answer<Search> {
    let request: Request = serde_json::from_str(text).map_err(|e| bad(&format!("invalid request: {e}")))?;
    if request.moves.len() > MAX_PLIES {
        return Err(bad("the game is too long"));
    }
    let pos = replay(request.start.as_deref(), &request.moves)?;
    if analysis::finished(&pos).is_some() {
        return Err(bad("the game is over in this position"));
    }
    let network = imitator(app, &request.engine)?;
    let questions = start(app, &memory)?;
    let elo = strength(&network, request.elo);
    let me = request.side.color();
    let delta = request.delta.clamp(0, MAX_DELTA);
    let lab = Lab {
        memory,
        network,
        elo,
        start: request.start,
        questions,
        me,
        pace: request.pace,
        delta,
        calculated: AtomicUsize::new(0),
    };
    let lab = Arc::new(lab);
    let mut tasks = JoinSet::new();
    // Starting Maia takes a while. It can do so while Stockfish looks at the first moves.
    let (early, first, before) = (lab.clone(), pos.clone(), request.moves.clone());
    tasks.spawn(async move { early.policy(before, &first).await.map(|_| Done::Ready) });
    let root = Node { pos, parent: None, played: None, branches: Vec::new() };
    Ok(Search {
        lab,
        tree: Tree {
            nodes: vec![root],
            me,
            pace: request.pace,
            delta,
            lines: request.lines.unwrap_or(DEFAULT_LINES).clamp(1, MAX_LINES),
        },
        open: BinaryHeap::from([Open { priority: f64::INFINITY, node: 0 }]),
        later: Vec::new(),
        tasks,
        before: request.moves,
        checking: false,
        since_check: 0,
        patience: pause(SCAN),
        quick: Some(Vec::new()),
        bar: f64::NEG_INFINITY,
    })
}

async fn serve(app: &App, memory: Arc<Memory>, socket: &mut WebSocket, text: &str) -> Answer<()> {
    let mut search = prepare(app, memory, text)?;
    let started = Instant::now();
    let mut tick = tokio::time::interval(NEWS[0]);
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    let state = |search: &Search, done: bool| Event::State {
        positions: search.lab.calculated.load(Atomic::Relaxed),
        seconds: started.elapsed().as_secs(),
        done,
        lines: search.lines(),
    };
    while started.elapsed() < MAX_TIME {
        search.fill();
        if search.tasks.is_empty() {
            break;
        }
        tokio::select! {
            Some(done) = search.tasks.join_next() => match done.map_err(|e| bad(&e.to_string()))?? {
                Done::Expanded(node, list) => search.grow(node, list),
                Done::Checked => search.checking = false,
                Done::Ready => {}
            },
            _ = tick.tick() => {
                if !send(socket, &state(&search, false)).await {
                    return Ok(());
                }
                if started.elapsed() > BEGINNING {
                    tick.reset_after(NEWS[1]);
                }
            }
            message = socket.recv() => if matches!(message, None | Some(Err(_) | Ok(Message::Close(_)))) { return Ok(()) },
        }
    }
    send(socket, &state(&search, true)).await;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 1.e4 with the answers e5 (60 %, fine) and f6 (40 %, bad), and 1.d4 with d5 (fine) for everybody.
    fn tree(delta: i32) -> (Tree, Known) {
        let mut tree = Tree {
            nodes: vec![Node { pos: Chess::default(), parent: None, played: None, branches: Vec::new() }],
            me: Color::White,
            pace: Pace::Blitz,
            delta,
            lines: MAX_LINES,
        };
        let mut known = Known::default();
        let mut grow = |at: usize, list: &[(&str, f32, i32)]| {
            for (uci, percent, cp) in list {
                let uci: UciMove = uci.parse().unwrap();
                let pos = after(&tree.nodes[at].pos, uci).unwrap();
                let (key, node) = (chess::key(&pos), tree.nodes.len());
                known.insert(key, Evaluation { cp: Some(*cp), mate: None, best: None, depth: SCAN });
                tree.nodes.push(Node { pos, parent: Some(at), played: Some(uci), branches: Vec::new() });
                tree.nodes[at].branches.push(Branch { uci, key, percent: *percent, seen: 0, node: Some(node) });
            }
        };
        grow(0, &[("e2e4", 0.0, 10), ("d2d4", 0.0, 40)]);
        grow(1, &[("e7e5", 60.0, 10), ("f7f6", 40.0, 210)]);
        grow(2, &[("d7d5", 100.0, 40)]);
        // After 1.e4 e5 there is a second chance, which costs 20 more.
        grow(3, &[("d1h5", 0.0, -10), ("g1f3", 0.0, 10)]);
        grow(6, &[("b8c6", 50.0, -10), ("g7g6", 50.0, 600)]);
        (tree, known)
    }

    /// A search from the starting position without engines.
    fn search(known: &[(&str, i32)]) -> Search {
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
        let lab = Lab {
            memory: Arc::default(),
            network,
            elo: None,
            start: None,
            questions: mpsc::channel(1).0,
            me: Color::White,
            pace: Pace::Blitz,
            delta: 50,
            calculated: AtomicUsize::new(0),
        };
        let root = Node { pos: Chess::default(), parent: None, played: None, branches: Vec::new() };
        let search = Search {
            lab: Arc::new(lab),
            tree: Tree { nodes: vec![root], me: Color::White, pace: Pace::Blitz, delta: 50, lines: 10 },
            open: BinaryHeap::from([Open { priority: f64::INFINITY, node: 0 }]),
            later: Vec::new(),
            tasks: JoinSet::new(),
            before: Vec::new(),
            checking: false,
            since_check: 0,
            patience: pause(SCAN),
            quick: Some(Vec::new()),
            bar: f64::NEG_INFINITY,
        };
        learn(&search, known, QUICK);
        search
    }

    fn learn(search: &Search, list: &[(&str, i32)], depth: u16) {
        for (moves, cp) in list {
            let moves: Vec<_> = moves.split(' ').map(String::from).collect();
            let key = chess::key(&replay(None, &moves).ok().unwrap());
            lock(&search.lab.memory.evaluations).insert(key, Evaluation { cp: Some(*cp), mate: None, best: None, depth });
        }
    }

    fn moves(list: &[(&str, f32)]) -> Vec<(UciMove, f32)> {
        list.iter().map(|(m, percent)| (m.parse().unwrap(), *percent)).collect()
    }

    #[test]
    fn choices_of_the_quick_pass_are_made_again() {
        let mut search = search(&[("e2e4", 20), ("d2d4", -90), ("e2e4 e7e5", 20), ("e2e4 a7a6", 900)]);
        assert_eq!(search.next(), Some(0));
        search.grow(0, moves(&[("e2e4", 0.0), ("d2d4", 0.0)]));
        // 1.d4 looks too expensive, 1...a6 so bad that nobody plays it.
        let e4 = search.next().unwrap();
        assert_eq!((search.tree.nodes.len(), search.next()), (2, None));
        search.tree.pace = Pace::Classical;
        search.grow(e4, moves(&[("e7e5", 85.0), ("a7a6", 15.0)]));
        assert_eq!(search.tree.nodes.len(), 3);
        for seen in search.quick.take().unwrap() {
            search.open.push(seen);
        }
        learn(&search, &[("e2e4", 20), ("d2d4", 25), ("e2e4 e7e5", 20), ("e2e4 a7a6", 40)], SCAN);
        assert_eq!(search.next(), Some(0), "the first position comes up again");
        search.grow(0, moves(&[("e2e4", 0.0), ("d2d4", 0.0)]));
        search.grow(e4, moves(&[("e7e5", 85.0), ("a7a6", 15.0)]));
        assert_eq!(search.tree.nodes[0].branches[0].node, Some(e4), "what was found stays");
        assert_eq!(search.tree.nodes[e4].branches.len(), 2);
        assert_eq!(search.tree.nodes.len(), 5, "1.d4 and 1...a6 are followed now");
    }

    #[test]
    fn a_move_that_was_too_expensive_for_a_moment_is_not_lost() {
        let mut search = search(&[("e2e4", 20), ("d2d4", 25)]);
        search.next();
        search.grow(0, moves(&[("e2e4", 0.0), ("d2d4", 0.0)]));
        search.quick = None;
        learn(&search, &[("d2d4", 200)], SCAN);
        while search.next().is_some() {}
        assert_eq!(search.later.len(), 1);
        learn(&search, &[("d2d4", 25)], 15);
        search.check();
        assert_eq!((search.later.len(), search.open.len()), (0, 1));
    }

    #[test]
    fn lines_add_up_what_opponents_give_away() {
        let (tree, known) = tree(100);
        let best = tree.best(&tree.spots(&known, 100), 100);
        assert_eq!(best.len(), 1, "the way to the second chance contains the first one");
        let line = tree.line(&best[0], &known);
        assert_eq!(line.moves.iter().map(|m| m.san.as_str()).collect::<Vec<_>>(), ["e4", "e5", "Qh5"]);
        // 30 for 1.e4 instead of 1.d4 and 20 for the queen.
        assert_eq!((line.cost, line.reach.round()), (50, 60.0));
        let [first, second] = line.steps.as_slice() else { panic!("two decisions") };
        assert_eq!((first.at, first.mistake.round(), second.at, second.mistake), (1, 40.0, 3, 50.0));
        // 2.8 points for 1.e4, and 1.8 for the queen in the 60 % of games that get there. No reply is slightly wrong.
        assert!((line.price - 3.9).abs() < 0.1, "{}", line.price);
        assert!((line.gain + line.price - first.gain - second.gain).abs() < 1e-9);
        assert!(second.gain > first.gain && first.gain > 5.0);
        assert_eq!(second.replies.iter().filter(|r| r.best).map(|r| r.san.as_str()).collect::<Vec<_>>(), ["Nc6"]);
    }

    #[test]
    fn the_whole_line_stays_within_the_allowed_cost() {
        let ends = |delta| {
            let (tree, known) = tree(delta);
            tree.best(&tree.spots(&known, delta), delta)
                .iter()
                .map(|s| tree.line(s, &known).moves.last().unwrap().san.clone())
                .collect::<Vec<_>>()
        };
        assert_eq!(ends(50), ["Qh5"]);
        assert_eq!(ends(49), ["e4"]);
        assert!(ends(29).is_empty(), "1.d4 causes no mistakes");
    }

    #[test]
    fn quiet_lines_fill_up_the_list() {
        let (mut tree, known) = tree(100);
        let names = |tree: &Tree, spots: &[Spot]| {
            let line = |s: &Spot| tree.line(s, &known);
            spots.iter().map(line).map(|l| (l.moves.last().unwrap().san.clone(), l.quiet)).collect::<Vec<_>>()
        };
        let best = tree.best(&tree.spots(&known, 100), 100);
        assert_eq!(names(&tree, &best), [("Qh5".into(), false)]);
        // 1.d4 causes no mistakes, so it comes after the others, and only if there is room.
        assert_eq!(names(&tree, &tree.fill(&tree.spots(&known, tree.delta), &best)), [("d4".into(), true)]);
        tree.lines = 1;
        assert!(tree.fill(&tree.spots(&known, tree.delta), &best).is_empty());
        // With nothing else there it is the list. What costs too much stays out.
        (tree.lines, tree.delta) = (MAX_LINES, 29);
        assert_eq!(names(&tree, &tree.fill(&tree.spots(&known, tree.delta), &[])), [("d4".into(), true)]);
    }

    #[test]
    fn only_common_and_real_mistakes_count() {
        assert_eq!([4.0, 5.0, 7.5, 10.0, 30.0].map(counted), [0.0, 0.0, 3.75, 10.0, 30.0]);
        let gain = |percent| {
            let (mut tree, known) = tree(100);
            tree.nodes[1].branches[1].percent = percent;
            tree.replies(1, &known).mean
        };
        assert!(gain(40.0) > 5.0 && gain(COMMON) > 1.0);
        assert_eq!(gain(9.0), 0.0);
    }

    #[test]
    fn with_time_people_play_fewer_bad_moves_above_all_visible_ones() {
        let shares = |pace, seen| {
            let (mut tree, known) = tree(100);
            tree.pace = pace;
            tree.nodes[1].branches[1].seen = seen;
            let Replies { losses, shares, mean, .. } = tree.replies(1, &known);
            assert!((shares.iter().sum::<f64>() - 1.0).abs() < 1e-6 && losses[1] > MISTAKE);
            (shares[1], mean)
        };
        let (blitz, hidden, visible) = (shares(Pace::Blitz, 3), shares(Pace::Classical, 1), shares(Pace::Classical, 3));
        assert!((blitz.0 - 0.4).abs() < 1e-6);
        assert!(hidden.0 < 0.5 * blitz.0 && visible.0 < 0.6 * hidden.0);
        assert!(blitz.1 > hidden.1 && hidden.1 > visible.1);
        // A sacrifice that is sound stays as likely as it was.
        assert_eq!(care(0.0, 9), 1.0);
    }

    #[test]
    fn lines_that_cost_more_than_they_bring_come_last() {
        let (mut tree, mut known) = tree(100);
        // 1.e4 costs 2.8 points. Its mistake brings 17 when it happens, here in one of eight games.
        tree.nodes[1].branches[1].percent = 12.0;
        tree.nodes[3].branches.clear();
        let [alone] = tree.best(&tree.spots(&known, 100), 100)[..] else { panic!("one line") };
        assert!(alone.gain > LEAST && alone.net() < 0.0);
        // Now 1.d4, which costs nothing, brings less, but more than that.
        let pos = tree.nodes[2].pos.clone();
        let bad: UciMove = "f7f6".parse().unwrap();
        let key = chess::key(&after(&pos, bad).unwrap());
        known.insert(key, Evaluation { cp: Some(160), mate: None, best: None, depth: SCAN });
        tree.nodes[2].branches.push(Branch { uci: bad, key, percent: 12.0, seen: 0, node: None });
        let ends: Vec<_> = tree.best(&tree.spots(&known, 100), 100).iter().map(|s| s.node).collect();
        assert_eq!(ends, [2, 1]);
        tree.lines = 1;
        assert_eq!(tree.best(&tree.spots(&known, 100), 100).iter().map(|s| s.node).collect::<Vec<_>>(), [2]);
    }

    /// As in the Two Knights with 5...b5: the refutation is a move that hardly anybody finds, all others give a little back.
    #[test]
    fn a_price_is_only_due_if_the_opponent_finds_the_right_answer() {
        let (mut tree, mut known) = tree(100);
        tree.nodes[3].branches.clear();
        let mut answers = |good: f32, usual: f32| {
            for (branch, (percent, cp)) in tree.nodes[1].branches.iter_mut().zip([(good, 10), (usual, 45)]) {
                branch.percent = percent;
                known.insert(branch.key, Evaluation { cp: Some(cp), mate: None, best: None, depth: SCAN });
            }
            let Replies { losses, mean, small, .. } = tree.replies(1, &known);
            assert!(losses[1] < INACCURACY && mean == 0.0 && small > 0.0, "{losses:?}");
            tree.spots(&known, 100).into_iter().find(|s| s.node == 1).unwrap()
        };
        // 1.e4 is worse by 2.8 points, and the usual reply gives 3.2 back.
        let missed = answers(2.0, 98.0);
        assert_eq!((missed.cost, missed.gain, missed.price, missed.net()), (30, 0.0, 0.0, 0.0), "it never becomes a gain");
        let found = answers(90.0, 10.0);
        assert!(found.net() < -2.0 && found.net() > -2.8, "{}", found.net());
    }

    #[test]
    fn a_position_promises_less_the_rarer_and_dearer_it_is() {
        let at = |reach, price| Spot { reach, price, ..Spot::start(0) };
        assert_eq!(at(1.0, 0.0).promise(), HOPE);
        assert!(at(0.5, 0.0).promise() < HOPE && at(1.0, 2.0).promise() < HOPE);
        assert!(at(1.0, 0.0).urgency(4) < at(1.0, 0.0).urgency(2));
    }

    #[test]
    fn a_glance_keeps_the_promising_moves_and_the_choice_of_the_engine() {
        let uci = |text: &str| text.parse::<UciMove>().unwrap();
        let moves = vec![(uci("a2a3"), -20), (uci("e2e4"), 30), (uci("g2g4"), -90), (uci("d2d4"), 25), (uci("f2f3"), -200)];
        let kept = |best, allowed| select(moves.clone(), best, allowed, PROMISING);
        assert_eq!(kept(None, 50), [uci("e2e4"), uci("d2d4"), uci("a2a3")]);
        assert_eq!(kept(Some(uci("f2f3")), 5), [uci("e2e4"), uci("d2d4"), uci("f2f3")]);
        let many: Vec<_> =
            Chess::default().legal_moves().iter().map(|m| (m.to_uci(shakmaty::CastlingMode::Standard), 0)).collect();
        assert_eq!(select(many, None, 50, PROMISING).len(), PROMISING);
    }

    #[test]
    fn replies_that_hardly_matter_are_not_checked_again() {
        let (mut tree, known) = tree(100);
        let asks = |tree: &Tree| tree.rests_on(1, 15, &known).iter().map(chess::key).collect::<HashSet<_>>();
        let [good, bad] = [0, 1].map(|i| tree.nodes[1].branches[i].key);
        assert!(asks(&tree).is_superset(&HashSet::from([good, bad])));
        tree.nodes[1].branches[1].percent = 0.5;
        assert!(asks(&tree).contains(&good) && !asks(&tree).contains(&bad));
        // The best reply is the measure for the others, however rare it is.
        tree.nodes[1].branches[0].percent = 0.1;
        assert!(asks(&tree).contains(&good));
    }

    #[test]
    fn scores_are_seen_from_the_side_of_the_user() {
        let e = |cp, mate| Evaluation { cp, mate, best: None, depth: 1 };
        assert_eq!(centipawns(&e(Some(50), None), Color::Black, Color::White), -50);
        assert_eq!(centipawns(&e(None, Some(-3)), Color::Black, Color::White), DECIDED);
        // Checkmate: the side to move has lost.
        assert_eq!(centipawns(&e(None, Some(0)), Color::White, Color::Black), DECIDED);
        assert!(chance(&e(None, Some(0)), Color::White, Color::Black) > 99.0);
        assert_eq!(centipawns(&e(Some(2500), None), Color::White, Color::White), DECIDED);
    }
}
