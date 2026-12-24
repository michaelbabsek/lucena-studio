//! One program per data folder. The first one holds a lock and leaves its address next to the database, so that
//! the desktop app and `--open` find it instead of starting a second one.

use std::{
    fs::{File, OpenOptions, TryLockError},
    io::{self, Read, Seek, Write},
    path::{Path, PathBuf},
    time::Duration,
};

use tokio::time::sleep;

const FILE: &str = "running.lock";

/// The lock lasts as long as this value; the system releases it even after a crash.
pub struct Instance {
    file: File,
}

pub enum Claim {
    Ours(Instance),
    Taken(Other),
}

pub struct Other {
    file: File,
    path: PathBuf,
}

impl Instance {
    pub fn claim(data: &Path) -> io::Result<Claim> {
        let path = data.join(FILE);
        let file = OpenOptions::new().read(true).write(true).create(true).truncate(false).open(&path)?;
        match file.try_lock() {
            Ok(()) => Ok(Claim::Ours(Self::new(file)?)),
            Err(TryLockError::WouldBlock) => Ok(Claim::Taken(Other { file, path })),
            Err(TryLockError::Error(e)) => Err(e),
        }
    }

    /// Forgets the address of the previous program.
    fn new(file: File) -> io::Result<Self> {
        file.set_len(0)?;
        Ok(Self { file })
    }

    pub fn publish(&mut self, url: &str) -> io::Result<()> {
        self.file.set_len(0)?;
        self.file.rewind()?;
        writeln!(self.file, "{url}")
    }
}

impl Other {
    /// Waits for the address, because the other program may still be starting.
    pub async fn address(&self) -> Result<String, String> {
        for _ in 0..300 {
            let text = std::fs::read_to_string(&self.path).unwrap_or_default();
            if let Some(url) = text.strip_suffix('\n').filter(|url| url.starts_with("http://127.0.0.1:")) {
                return Ok(url.to_owned());
            }
            sleep(Duration::from_millis(100)).await;
        }
        Err("another program is using this data folder but does not answer".into())
    }

    /// Waits until the other program ends and takes its place.
    pub async fn ended(self) -> io::Result<Instance> {
        loop {
            match self.file.try_lock() {
                Ok(()) => return Instance::new(self.file),
                Err(TryLockError::WouldBlock) => sleep(Duration::from_millis(500)).await,
                Err(TryLockError::Error(e)) => return Err(e),
            }
        }
    }
}

/// Resolves when standard input ends. The desktop app holds the other end of the pipe, so this also happens when
/// the app crashes.
pub async fn input_closed() {
    let (closed, wait) = tokio::sync::oneshot::channel();
    // A plain thread: a blocked read in the runtime would delay its end.
    std::thread::spawn(move || {
        let mut buffer = [0; 64];
        let mut input = io::stdin().lock();
        while matches!(input.read(&mut buffer), Ok(n) if n > 0) {}
        let _ = closed.send(());
    });
    let _ = wait.await;
}
