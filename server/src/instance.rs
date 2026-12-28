//! One program per data folder. The first one holds a lock and leaves its address next to the database, so that
//! `--open` finds it instead of starting a second one.

use std::{
    fs::{File, OpenOptions, TryLockError},
    io::{self, Seek, Write},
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
    path: PathBuf,
}

impl Instance {
    pub fn claim(data: &Path) -> io::Result<Claim> {
        let path = data.join(FILE);
        let file = OpenOptions::new().read(true).write(true).create(true).truncate(false).open(&path)?;
        match file.try_lock() {
            Ok(()) => Ok(Claim::Ours(Self::new(file)?)),
            Err(TryLockError::WouldBlock) => Ok(Claim::Taken(Other { path })),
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
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn the_second_claim_learns_the_address_and_the_lock_ends_with_its_holder() {
        let data = std::env::temp_dir().join(format!("lucena-claim-{}", std::process::id()));
        std::fs::create_dir_all(&data).unwrap();
        let Claim::Ours(mut first) = Instance::claim(&data).unwrap() else { panic!("the folder is free") };
        first.publish("http://127.0.0.1:7").unwrap();
        let Claim::Taken(other) = Instance::claim(&data).unwrap() else { panic!("the folder is taken") };
        assert_eq!(other.address().await.unwrap(), "http://127.0.0.1:7");
        drop(first);
        assert!(matches!(Instance::claim(&data).unwrap(), Claim::Ours(_)));
        // The address of the previous holder is forgotten.
        assert_eq!(std::fs::read_to_string(data.join(FILE)).unwrap(), "");
        std::fs::remove_dir_all(data).unwrap();
    }
}
