//! The program as the desktop app uses it: as a child process that must not outlive its parent.

use std::{
    io::{BufRead, BufReader, Read, Write},
    net::TcpStream,
    path::{Path, PathBuf},
    process::{Child, ChildStdout, Command, Stdio},
    time::{Duration, Instant},
};

struct Program {
    child: Child,
    output: BufReader<ChildStdout>,
}

impl Program {
    fn start(data: &Path, extra: &[&str]) -> Self {
        let mut child = Command::new(env!("CARGO_BIN_EXE_lucena"))
            .args(["--port", "0", "--data"])
            .arg(data)
            .args(extra)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let output = BufReader::new(child.stdout.take().unwrap());
        Self { child, output }
    }

    fn address(&mut self) -> String {
        let mut line = String::new();
        self.output.read_line(&mut line).unwrap();
        line.trim().rsplit_once("http://").expect("an address").1.to_owned()
    }

    fn ends(&mut self) -> bool {
        let start = Instant::now();
        while start.elapsed() < Duration::from_secs(10) {
            if let Some(status) = self.child.try_wait().unwrap() {
                return status.success();
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        false
    }
}

impl Drop for Program {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn answers(address: &str) -> bool {
    let Ok(mut stream) = TcpStream::connect(address) else { return false };
    write!(stream, "GET /api/health HTTP/1.1\r\nHost: {address}\r\nConnection: close\r\n\r\n").unwrap();
    let mut reply = String::new();
    stream.read_to_string(&mut reply).unwrap();
    reply.contains("lucena")
}

fn folder(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("lucena-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    dir
}

#[test]
fn stops_when_the_desktop_app_is_gone() {
    let data = folder("gone");
    let mut program = Program::start(&data, &["--desktop"]);
    assert!(answers(&program.address()));
    drop(program.child.stdin.take());
    assert!(program.ends());
    std::fs::remove_dir_all(data).unwrap();
}

#[test]
fn ignores_its_input_without_the_option() {
    let data = folder("terminal");
    let mut program = Program::start(&data, &[]);
    let address = program.address();
    drop(program.child.stdin.take());
    std::thread::sleep(Duration::from_millis(300));
    assert!(answers(&address));
    drop(program);
    std::fs::remove_dir_all(data).unwrap();
}

#[test]
fn uses_a_running_program_and_takes_over_when_it_ends() {
    let data = folder("shared");
    let mut first = Program::start(&data, &[]);
    let address = first.address();
    let mut second = Program::start(&data, &["--desktop"]);
    assert_eq!(second.address(), address);
    // A crash leaves the old address behind, but not the lock.
    first.child.kill().unwrap();
    first.child.wait().unwrap();
    let own = second.address();
    assert_ne!(own, address);
    assert!(answers(&own));

    // One that only waits ends with its desktop app as well.
    let mut third = Program::start(&data, &["--desktop"]);
    assert_eq!(third.address(), own);
    drop(third.child.stdin.take());
    assert!(third.ends());
    assert!(answers(&own));
    drop(second);
    std::fs::remove_dir_all(data).unwrap();
}
