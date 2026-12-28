//! Whole-game reports: the evaluations behind the curve, and the point where a game left known paths.

use axum::{
    Json, Router,
    extract::{
        Query, State, WebSocketUpgrade,
        ws::{Message, WebSocket},
    },
    response::{IntoResponse, Response},
    routing::{get, post},
};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use shakmaty::{Chess, Position, uci::UciMove};
use tokio::sync::mpsc;

use crate::{
    analysis::{self, Evaluation},
    api::{App, Failure, Reply, bad, blocking},
    chess,
    engine::{Limit, MAX_TIME},
    store::{OWN, StoreError},
};

pub fn routes() -> Router<App> {
    Router::new()
        .route("/report/session", get(session))
        .route("/report/stored", post(stored))
        .route("/report/line", get(line))
        .route("/report/book", post(book))
}

const MAX_PLIES: usize = 1000;
const MAX_REQUEST: usize = 64 << 10;

/// The main line of a game. Evaluations are numbered by ply, 0 is the start position.
#[derive(Deserialize)]
struct Game {
    start: Option<String>,
    moves: Vec<String>,
}

impl Game {
    fn replay(&self) -> Reply<(Vec<Chess>, Vec<u16>)> {
        if self.moves.len() > MAX_PLIES {
            return Err(bad("this game is too long for a report"));
        }
        let mut pos = match &self.start {
            Some(fen) => chess::parse_fen(fen).map_err(StoreError::from)?,
            None => Chess::default(),
        };
        let mut positions = vec![pos.clone()];
        let mut codes = Vec::with_capacity(self.moves.len());
        for text in &self.moves {
            let illegal = || bad("the game contains an illegal move");
            let uci: UciMove = text.parse().map_err(|_| illegal())?;
            let m = uci.to_move(&pos).map_err(|_| illegal())?;
            codes.push(chess::encode(uci).ok_or_else(illegal)?);
            pos.play_unchecked(m);
            positions.push(pos.clone());
        }
        Ok((positions, codes))
    }
}

#[derive(Deserialize)]
struct Work {
    #[serde(flatten)]
    game: Game,
    /// Milliseconds for each position.
    time: u32,
    /// Id of an engine that calculates. Stockfish without it.
    engine: Option<String>,
}

impl Work {
    fn limit(&self) -> Limit {
        limit(self.time)
    }
}

fn limit(time: u32) -> Limit {
    Limit::Time(time.clamp(100, MAX_TIME))
}

/// Evaluations from earlier runs, `null` where none is known.
async fn stored(State(app): State<App>, Json(work): Json<Work>) -> Reply<impl IntoResponse> {
    let (positions, _) = work.game.replay()?;
    Ok(Json(analysis::stored(&app, work.engine.as_deref(), positions, work.limit()).await?))
}

#[derive(Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum Event {
    Evaluation {
        ply: usize,
        #[serde(flatten)]
        evaluation: Evaluation,
    },
    Done,
    Error {
        message: String,
    },
}

/// The client sends one `Work` and gets events until everything is evaluated. Closing the socket ends the engines.
async fn session(State(app): State<App>, ws: WebSocketUpgrade) -> Response {
    ws.max_message_size(MAX_REQUEST).on_upgrade(move |socket| serve(app, socket))
}

async fn serve(app: App, mut socket: WebSocket) {
    let Some(Ok(Message::Text(text))) = socket.recv().await else { return };
    let last = match run(&app, &mut socket, &text).await {
        Some(Ok(())) => Event::Done,
        Some(Err(Failure(_, message))) => Event::Error { message },
        None => return,
    };
    send(&mut socket, &last).await;
}

/// `None` means that the client is gone.
async fn run(app: &App, socket: &mut WebSocket, text: &str) -> Option<Reply<()>> {
    let work = serde_json::from_str::<Work>(text).map_err(|e| bad(&format!("invalid request: {e}")));
    let (limit, positions, engine) = match work.and_then(|w| Ok((w.limit(), w.game.replay()?.0, w.engine))) {
        Ok(work) => work,
        Err(e) => return Some(Err(e)),
    };
    let (progress, mut events) = mpsc::unbounded_channel();
    let fens = positions.iter().map(chess::to_fen).collect();
    let evaluate = analysis::evaluate_with(app, engine.as_deref(), fens, limit, move |ply, e| {
        let _ = progress.send(Event::Evaluation { ply, evaluation: e.clone() });
    });
    tokio::pin!(evaluate);
    let result = loop {
        tokio::select! {
            result = &mut evaluate => break result.map(|_| ()),
            Some(event) = events.recv() => if !send(socket, &event).await { return None },
            message = socket.recv() => if matches!(message, None | Some(Err(_) | Ok(Message::Close(_)))) { return None },
        }
    };
    while let Ok(event) = events.try_recv() {
        if !send(socket, &event).await {
            return None;
        }
    }
    Some(result)
}

async fn send(socket: &mut WebSocket, event: &Event) -> bool {
    match serde_json::to_string(event) {
        Ok(text) => socket.send(Message::Text(text.into())).await.is_ok(),
        Err(_) => false,
    }
}

#[derive(Deserialize)]
struct LineQuery {
    fen: String,
    time: u32,
    engine: Option<String>,
}

/// Somebody waits for the line, and it only illustrates what has been judged.
const LINE_TIME: u32 = 3000;

/// The engine's main line from one position, to show why a move is good or bad.
async fn line(State(app): State<App>, Query(q): Query<LineQuery>) -> Reply<impl IntoResponse> {
    Ok(Json(analysis::line(&app, q.engine.as_deref(), &q.fen, limit(q.time.min(LINE_TIME))).await?))
}

#[derive(Deserialize)]
struct BookQuery {
    source: String,
    #[serde(flatten)]
    game: Game,
}

/// Where a game leaves a database.
#[derive(Debug, PartialEq, Serialize)]
struct Book {
    /// Index of the first move nobody played before. Missing when the whole game is known.
    ply: Option<usize>,
    /// Other games that reached the position before that move.
    games: i64,
    /// What they played most often.
    alternative: Option<Alternative>,
    latest: Option<Companion>,
}

#[derive(Debug, PartialEq, Serialize)]
struct Alternative {
    uci: String,
    games: i64,
}

#[derive(Debug, PartialEq, Serialize)]
struct Companion {
    id: i64,
    white: String,
    black: String,
    date: String,
}

async fn book(State(app): State<App>, Json(q): Json<BookQuery>) -> Reply<impl IntoResponse> {
    let store = app.store(&q.source)?;
    let (positions, moves) = q.game.replay()?;
    Ok(Json(blocking(move || store.read(|c| leaves_book(c, &positions, &moves))).await?))
}

/// Games that reached a position, with all their moves.
type Games = Vec<(i64, Vec<u16>)>;

fn leaves_book(c: &Connection, positions: &[Chess], moves: &[u16]) -> Result<Book, StoreError> {
    // Precomputed totals exist only for positions with very many games, so the join below stays small.
    let mut totals = c.prepare_cached("SELECT mv, white + draws + black FROM explorer WHERE hash = ?")?;
    let mut reached = c.prepare_cached(&format!(
        "SELECT g.id, p.mv, g.moves FROM position p JOIN game g ON g.id = p.game
         WHERE p.hash = ? AND {OWN} ORDER BY p.game DESC LIMIT 2000"
    ))?;
    let own = chess::pack(moves);
    // Reference databases index only the first moves of each game. Past that, the last companions are followed directly.
    let mut companions: Games = Vec::new();
    let mut state = |i: usize, companions: &Games| -> Result<(Vec<(u16, i64)>, Games), StoreError> {
        let key = chess::key(&positions[i]);
        let popular = totals.query_map([key], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
        if !popular.is_empty() {
            return Ok((popular, Vec::new()));
        }
        let rows = reached
            .query_map([key], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, Option<u16>>(1)?, r.get::<_, Vec<u8>>(2)?)))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let mut found: Vec<(Option<u16>, i64, Vec<u16>)> = Vec::new();
        if rows.is_empty() {
            found.extend(companions.iter().filter(|(_, m)| m.len() >= i).map(|(id, m)| (m.get(i).copied(), *id, m.clone())));
        }
        // The report's own game may be stored in the database.
        found.extend(rows.into_iter().filter(|(.., m)| *m != own).map(|(id, mv, m)| (mv, id, chess::unpack(&m))));
        let mut counts: Vec<(u16, i64)> = Vec::new();
        for mv in found.iter().filter_map(|f| f.0) {
            match counts.iter_mut().find(|n| n.0 == mv) {
                Some(n) => n.1 += 1,
                None => counts.push((mv, 1)),
            }
        }
        let next = moves.get(i).copied();
        let same = found.into_iter().filter(|f| next.is_none() || f.0 == next).map(|(_, id, m)| (id, m)).collect();
        Ok((counts, same))
    };

    let mut ply = None;
    let mut counts = Vec::new();
    for (i, played) in moves.iter().enumerate() {
        let same;
        (counts, same) = state(i, &companions)?;
        if !counts.iter().any(|(mv, _)| mv == played) {
            // Another move order may still have led to the same position.
            let (after, others) = state(i + 1, &Vec::new())?;
            if after.is_empty() && others.is_empty() {
                ply = Some(i);
                break;
            }
        }
        companions = same;
    }
    let at = ply.unwrap_or(moves.len());
    if ply.is_none() {
        counts = Vec::new();
    }
    let best = counts.iter().max_by_key(|(mv, n)| (*n, std::cmp::Reverse(*mv)));
    let mut latest = c.prepare_cached(&format!(
        "SELECT id, white, black, date FROM game WHERE id IN (SELECT game FROM position WHERE hash = ? ORDER BY game DESC LIMIT 8)
         AND moves <> ? AND {OWN} ORDER BY date DESC, id DESC LIMIT 1"
    ))?;
    let companion = |r: &rusqlite::Row| Ok(Companion { id: r.get(0)?, white: r.get(1)?, black: r.get(2)?, date: r.get(3)? });
    let mut found = latest.query_row(params![chess::key(&positions[at]), own], companion).optional()?;
    if found.is_none()
        && let Some((id, _)) = companions.first()
    {
        found = c.query_row("SELECT id, white, black, date FROM game WHERE id = ?", [id], companion).optional()?;
    }
    Ok(Book {
        ply,
        games: counts.iter().map(|(_, n)| n).sum(),
        alternative: best.and_then(|(mv, games)| Some(Alternative { uci: chess::decode(*mv)?.to_string(), games: *games })),
        latest: found,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::{ReferenceBuilder, Store, temp_dir};

    fn game(moves: &str) -> Game {
        let games = crate::pgn::read_all(&format!("{moves} *"));
        let moves = &games.into_iter().next().unwrap().unwrap().moves;
        Game { start: None, moves: moves.iter().map(|m| chess::decode(*m).unwrap().to_string()).collect() }
    }

    fn reference(max_ply: usize) -> Store {
        let path = temp_dir("report").join("reference.sqlite");
        let mut builder = ReferenceBuilder::create(&path, "Test", max_ply).unwrap();
        let pgn = "[White \"A\"]\n[Black \"B\"]\n[Date \"2020.01.01\"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 1-0\n\n\
                   [White \"C\"]\n[Black \"D\"]\n[Date \"2021.01.01\"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Bxc6 dxc6 1-0\n\n\
                   [White \"E\"]\n[Black \"F\"]\n[Date \"2022.01.01\"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 0-1\n\n";
        for g in crate::pgn::read_all(pgn) {
            builder.add(&g.unwrap()).unwrap();
        }
        builder.finish().unwrap();
        Store::open_reference(&path).unwrap()
    }

    fn find(store: &Store, moves: &str) -> Book {
        let Ok((positions, codes)) = game(moves).replay() else { panic!("illegal test game") };
        store.read(|c| leaves_book(c, &positions, &codes)).unwrap()
    }

    #[test]
    fn finds_the_first_new_move() {
        // The short index must give the same answers as the full one.
        for max_ply in [40, 5] {
            let store = reference(max_ply);
            let out = find(&store, "1. e4 e5 2. Nf3 Nc6 3. d4 exd4");
            let alternative = Alternative { uci: "f1b5".into(), games: 2 };
            assert_eq!((out.ply, out.games, out.alternative), (Some(4), 3, Some(alternative)));
            assert_eq!(out.latest.unwrap().white, "E");

            let out = find(&store, "1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. O-O");
            assert_eq!((out.ply, out.games), (Some(6), 2), "max ply {max_ply}");
            assert_eq!(out.latest.unwrap().white, "C");
        }
    }

    #[test]
    fn a_stored_game_is_not_its_own_predecessor() {
        let store = reference(40);
        // Identical to the first game: only the second one shares the position after 3...a6.
        let out = find(&store, "1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6");
        assert_eq!((out.ply, out.games, out.alternative.unwrap().uci.as_str()), (Some(6), 1, "b5c6"));
    }

    #[test]
    fn transpositions_and_whole_games_stay_known() {
        let store = reference(40);
        let out = find(&store, "1. Nf3 Nc6 2. e4 e5 3. Bc4");
        assert_eq!(out.ply, Some(0), "nobody started like this");
        let out = find(&store, "1. e4 Nc6 2. Nf3 e5 3. Bc4 Nf6");
        assert_eq!(out.ply, Some(1), "the position after 1...Nc6 is new");
        let out = find(&store, "1. e4 e5 2. Nf3");
        assert_eq!((out.ply, out.games, out.alternative), (None, 0, None));
    }

    #[test]
    fn broken_games_are_rejected() {
        let game = |start: Option<&str>, moves: &[&str]| Game {
            start: start.map(Into::into),
            moves: moves.iter().map(|m| (*m).to_owned()).collect(),
        };
        assert!(game(None, &["e2e4", "e7e5"]).replay().is_ok());
        assert!(game(None, &["e2e5"]).replay().is_err());
        assert!(game(None, &["e2e4\nquit"]).replay().is_err());
        assert!(game(Some("nonsense"), &[]).replay().is_err());
    }

    /// Runs against the real engine when the package check provides one.
    #[tokio::test]
    async fn real_stockfish_evaluates_a_whole_game() {
        let Ok(command) = std::env::var("LUCENA_TEST_STOCKFISH") else { return };
        let def = serde_json::from_value(serde_json::json!({
            "id": "stockfish", "name": "Stockfish", "family": "stockfish", "kind": "search", "command": command
        }));
        let dir = temp_dir("report-engine");
        let store = Store::open(&dir.join("db.sqlite")).unwrap();
        let app = App::new(store, vec![], vec![def.unwrap()], Default::default(), 8, dir);
        let opera = crate::pgn::read_all(crate::CLASSICS).into_iter().next().unwrap().unwrap();
        let mut pos = Chess::default();
        let mut positions = vec![pos.clone()];
        for m in &opera.moves {
            pos.play_unchecked(chess::decode(*m).unwrap().to_move(&pos).unwrap());
            positions.push(pos.clone());
        }
        let fens: Vec<_> = positions.iter().map(chess::to_fen).collect();
        let started = std::time::Instant::now();
        let mut seen = 0;
        let Ok(out) = analysis::evaluate(&app, fens, 14, |_, _| seen += 1).await else { panic!("evaluation failed") };
        println!("{} positions at depth 14 in {:?}", out.len(), started.elapsed());
        assert_eq!((seen, out.len()), (34, 34));
        assert_eq!(out[33].mate, Some(0), "17. Rd8#");
        assert_eq!(out[32].best.as_deref(), Some("d1d8"));
        let Ok(known) = analysis::stored(&app, None, positions, Limit::Depth(14)).await else { panic!("lookup failed") };
        assert!(known.iter().all(Option::is_some), "the next report needs no engine");

        // By time: the limit holds, and the result is found again.
        let started = std::time::Instant::now();
        let fens = vec![chess::to_fen(&Chess::default())];
        let Ok(out) = analysis::evaluate_with(&app, None, fens, Limit::Time(300), |_, _| {}).await else { panic!("no result") };
        assert!(started.elapsed().as_millis() >= 250 && out[0].depth > 5, "{out:?}");
        let Ok(known) = analysis::stored(&app, None, vec![Chess::default()], Limit::Time(300)).await else { panic!("no lookup") };
        assert_eq!(known[0].as_ref(), Some(&out[0]));
    }
}
