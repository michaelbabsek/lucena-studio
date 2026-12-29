//! What tokio's runtime would do: tasks, timers, sockets. In the browser there is one thread and the event loop of the
//! worker; the tests run natively with tokio itself.

use std::{
    future::Future,
    pin::Pin,
    task::{Context, Poll},
    time::Duration,
};

use tokio::sync::{mpsc, watch};
pub use web_time::Instant;

#[cfg(target_arch = "wasm32")]
pub fn spawn(task: impl Future<Output = ()> + Send + 'static) {
    wasm_bindgen_futures::spawn_local(task);
}

#[cfg(not(target_arch = "wasm32"))]
pub fn spawn(task: impl Future<Output = ()> + Send + 'static) {
    tokio::spawn(task);
}

/// For problems that only a developer can do something about.
pub fn warn(message: &str) {
    #[cfg(target_arch = "wasm32")]
    crate::browser::warn(message);
    #[cfg(not(target_arch = "wasm32"))]
    eprintln!("{message}");
}

/// A running task, which ends when this is dropped.
pub struct Task(#[allow(dead_code)] watch::Sender<()>);

pub fn start(task: impl Future<Output = ()> + Send + 'static) -> Task {
    let (alive, mut watched) = watch::channel(());
    spawn(async move {
        tokio::select! {
            _ = watched.changed() => {}
            () = task => {}
        }
    });
    Task(alive)
}

/// Several tasks with a result. Like that of tokio, but a task that panics takes the whole program with it.
pub struct JoinSet<T> {
    alive: watch::Sender<()>,
    running: usize,
    results: (mpsc::UnboundedSender<T>, mpsc::UnboundedReceiver<T>),
}

impl<T: Send + 'static> JoinSet<T> {
    pub fn new() -> Self {
        Self { alive: watch::channel(()).0, running: 0, results: mpsc::unbounded_channel() }
    }

    pub fn spawn(&mut self, task: impl Future<Output = T> + Send + 'static) {
        self.running += 1;
        let (mut watched, results) = (self.alive.subscribe(), self.results.0.clone());
        spawn(async move {
            tokio::select! {
                _ = watched.changed() => {}
                out = task => { let _ = results.send(out); }
            }
        });
    }

    pub fn len(&self) -> usize {
        self.running
    }

    pub fn is_empty(&self) -> bool {
        self.running == 0
    }

    pub async fn join_next(&mut self) -> Option<T> {
        if self.running == 0 {
            return None;
        }
        let out = self.results.1.recv().await?;
        self.running -= 1;
        Some(out)
    }
}

/// A timer. It may be polled again and again, and costs nothing any more when it is dropped.
pub struct Sleep {
    #[cfg(target_arch = "wasm32")]
    timer: crate::browser::Timer,
    #[cfg(not(target_arch = "wasm32"))]
    timer: Pin<Box<tokio::time::Sleep>>,
}

pub fn sleep(time: Duration) -> Sleep {
    #[cfg(target_arch = "wasm32")]
    let timer = crate::browser::Timer::new(time);
    #[cfg(not(target_arch = "wasm32"))]
    let timer = Box::pin(tokio::time::sleep(time));
    Sleep { timer }
}

pub fn sleep_until(at: Instant) -> Sleep {
    sleep(at.saturating_duration_since(Instant::now()))
}

impl Future for Sleep {
    type Output = ();

    fn poll(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<()> {
        Pin::new(&mut self.timer).poll(cx)
    }
}

/// Lets everything else that waits have its turn.
pub async fn breathe() {
    sleep(Duration::ZERO).await;
}

pub struct Late;

pub async fn timeout<T>(time: Duration, work: impl Future<Output = T>) -> Result<T, Late> {
    tokio::select! {
        biased;
        out = work => Ok(out),
        () = sleep(time) => Err(Late),
    }
}

/// Ticks at once and then after every pause.
pub struct Ticker {
    sleep: Sleep,
    pub every: Duration,
}

impl Ticker {
    pub fn new(every: Duration) -> Self {
        Self { sleep: sleep(Duration::ZERO), every }
    }

    pub async fn tick(&mut self) {
        (&mut self.sleep).await;
        self.sleep = sleep(self.every);
    }
}

/// A conversation with a window: text in both directions until one side closes it.
pub struct Socket {
    pub incoming: mpsc::UnboundedReceiver<String>,
    pub outgoing: mpsc::UnboundedSender<String>,
}

impl Socket {
    /// `None` when the window is gone.
    pub async fn recv(&mut self) -> Option<String> {
        self.incoming.recv().await
    }

    pub fn send(&self, event: &impl serde::Serialize) -> bool {
        serde_json::to_string(event).is_ok_and(|text| self.outgoing.send(text).is_ok())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn dropped_sets_end_their_tasks() {
        let (tx, mut rx) = mpsc::unbounded_channel();
        let mut set = JoinSet::new();
        set.spawn(async { 1 });
        assert_eq!((set.len(), set.join_next().await), (1, Some(1)));
        assert!(set.is_empty() && set.join_next().await.is_none());
        set.spawn(async move {
            sleep(Duration::from_secs(60)).await;
            drop(tx);
            2
        });
        breathe().await;
        drop(set);
        assert_eq!(timeout(Duration::from_secs(5), rx.recv()).await.ok(), Some(None::<()>));
    }

    #[tokio::test]
    async fn a_ticker_keeps_its_pause() {
        let begin = Instant::now();
        let mut ticker = Ticker::new(Duration::from_millis(30));
        for _ in 0..3 {
            ticker.tick().await;
        }
        assert!(begin.elapsed() >= Duration::from_millis(60));
        assert!(timeout(Duration::from_millis(5), ticker.tick()).await.is_err());
    }
}
