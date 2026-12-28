//! The real program as a child process: start, address and the lock of the data folder.

use std::{
    io::{BufRead, BufReader, Read, Write},
    net::TcpStream,
    path::{Path, PathBuf},
    process::{Child, ChildStdout, Command, Stdio},
    time::Duration,
};

struct Program {
    child: Child,
    output: BufReader<ChildStdout>,
}

impl Program {
    fn start(data: &Path) -> Self {
        let mut child = Command::new(env!("CARGO_BIN_EXE_lucena"))
            .args(["--port", "0", "--data"])
            .arg(data)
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
fn runs_on_when_its_input_closes() {
    let data = folder("terminal");
    let mut program = Program::start(&data);
    let address = program.address();
    drop(program.child.stdin.take());
    std::thread::sleep(Duration::from_millis(300));
    assert!(answers(&address));
    drop(program);
    std::fs::remove_dir_all(data).unwrap();
}

#[test]
fn a_second_start_works_and_a_crash_leaves_no_lock() {
    let data = folder("shared");
    let lock = || std::fs::read_to_string(data.join("running.lock")).unwrap();
    let mut first = Program::start(&data);
    let address = first.address();
    assert_eq!(lock(), format!("http://{address}\n"));

    // Without --open it starts beside the first one, which stays the one that others find.
    let mut second = Program::start(&data);
    let beside = second.address();
    assert_ne!(beside, address);
    assert!(answers(&address) && answers(&beside));
    assert_eq!(lock(), format!("http://{address}\n"));

    // A crash leaves the old address behind, but not the lock.
    first.child.kill().unwrap();
    first.child.wait().unwrap();
    let mut third = Program::start(&data);
    let own = third.address();
    assert_eq!(lock(), format!("http://{own}\n"));
    drop((second, third));
    std::fs::remove_dir_all(data).unwrap();
}
