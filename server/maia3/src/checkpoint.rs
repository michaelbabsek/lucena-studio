//! Reads the tensors of a PyTorch checkpoint: an uncompressed zip archive with a pickled table of contents.
//!
//! Pickle is a small programming language. Only the few instructions that describe a table of tensors are known
//! here; everything else, above all calling any other function, is an error. Nothing from the file is executed.

use std::{
    collections::HashMap,
    fs::File,
    io::{Read, Seek, SeekFrom},
    path::Path,
};

pub type Error = Box<dyn std::error::Error>;

const DIRECTORY_END: &[u8] = b"PK\x05\x06";
const DIRECTORY_ENTRY: &[u8] = b"PK\x01\x02";
const LOCAL_ENTRY: &[u8] = b"PK\x03\x04";
/// The end record is 22 bytes, followed by a comment that the writer does not use.
const TAIL: u64 = 1024;
const MAX_TABLE: u64 = 16 << 20;

#[derive(Debug, Clone, PartialEq)]
pub struct Tensor {
    storage: String,
    offset: usize,
    pub shape: Vec<usize>,
}

pub struct Checkpoint {
    file: File,
    /// Name inside the archive, position of its local header and size.
    entries: HashMap<String, (u64, u64)>,
    folder: String,
    tensors: HashMap<String, Tensor>,
}

impl Checkpoint {
    pub fn open(path: &Path) -> Result<Self, Error> {
        let mut file = File::open(path)?;
        let entries = directory(&mut file)?;
        let table = entries.keys().find(|name| name.ends_with("/data.pkl")).ok_or("no table of contents")?.clone();
        let folder = table.trim_end_matches("data.pkl").to_owned();
        let mut this = Self { file, entries, folder, tensors: HashMap::new() };
        if this.read(&format!("{}byteorder", this.folder), 16)? != b"little" {
            return Err("unsupported byte order".into());
        }
        this.tensors = table_of_contents(&this.read(&table, MAX_TABLE)?)?;
        Ok(this)
    }

    pub fn shape(&self, name: &str) -> Option<&[usize]> {
        self.tensors.get(name).map(|t| t.shape.as_slice())
    }

    pub fn tensor(&mut self, name: &str) -> Result<(Vec<f32>, Vec<usize>), Error> {
        let Tensor { storage, offset, shape } = self.tensors.get(name).ok_or_else(|| format!("{name} is missing"))?.clone();
        let raw = self.read(&format!("{}data/{storage}", self.folder), u64::from(u32::MAX))?;
        let count = shape.iter().try_fold(1, |a: usize, b| a.checked_mul(*b)).ok_or("tensor too large")?;
        let (all, rest) = raw.as_chunks::<4>();
        let end =
            offset.checked_add(count).filter(|end| *end <= all.len() && rest.is_empty()).ok_or("tensor outside its storage")?;
        Ok((all[offset..end].iter().map(|b| f32::from_le_bytes(*b)).collect(), shape))
    }

    fn read(&mut self, name: &str, limit: u64) -> Result<Vec<u8>, Error> {
        let (start, size) = *self.entries.get(name).ok_or_else(|| format!("{name} is missing"))?;
        if size > limit {
            return Err(format!("{name} is too large").into());
        }
        let mut header = [0; 30];
        self.file.seek(SeekFrom::Start(start))?;
        self.file.read_exact(&mut header)?;
        if !header.starts_with(LOCAL_ENTRY) {
            return Err("damaged archive".into());
        }
        self.file.seek_relative(i64::from(u16_at(&header, 26)?) + i64::from(u16_at(&header, 28)?))?;
        let mut data = Vec::new();
        (&self.file).take(size).read_to_end(&mut data)?;
        if data.len() as u64 != size {
            return Err("the file ends too early".into());
        }
        Ok(data)
    }
}

fn u16_at(data: &[u8], at: usize) -> Result<u16, Error> {
    Ok(u16::from_le_bytes(data.get(at..at + 2).ok_or("damaged archive")?.try_into()?))
}

fn u32_at(data: &[u8], at: usize) -> Result<u32, Error> {
    Ok(u32::from_le_bytes(data.get(at..at + 4).ok_or("damaged archive")?.try_into()?))
}

fn directory(file: &mut File) -> Result<HashMap<String, (u64, u64)>, Error> {
    let size = file.metadata()?.len();
    file.seek(SeekFrom::Start(size.saturating_sub(TAIL)))?;
    let mut tail = Vec::new();
    file.take(TAIL).read_to_end(&mut tail)?;
    let end = tail.windows(4).rposition(|w| w == DIRECTORY_END).ok_or("not a PyTorch file")?;
    let (length, start) = (u32_at(&tail, end + 12)?, u32_at(&tail, end + 16)?);
    file.seek(SeekFrom::Start(start.into()))?;
    let mut list = Vec::new();
    file.take(length.into()).read_to_end(&mut list)?;

    let mut entries = HashMap::new();
    let mut at = 0;
    while list.get(at..at + 4) == Some(DIRECTORY_ENTRY) {
        let (method, packed, size) = (u16_at(&list, at + 10)?, u32_at(&list, at + 20)?, u32_at(&list, at + 24)?);
        let (name, extra, comment) = (u16_at(&list, at + 28)?, u16_at(&list, at + 30)?, u16_at(&list, at + 32)?);
        if method != 0 || packed != size {
            return Err("compressed archives are not supported".into());
        }
        let text = list.get(at + 46..at + 46 + usize::from(name)).ok_or("damaged archive")?;
        entries.insert(String::from_utf8(text.to_vec())?, (u32_at(&list, at + 42)?.into(), size.into()));
        at += 46 + usize::from(name) + usize::from(extra) + usize::from(comment);
    }
    Ok(entries)
}

#[derive(Debug, Clone)]
enum Value {
    Text(String),
    Number(i64),
    False,
    Tuple(Vec<Value>),
    /// `torch._utils._rebuild_tensor_v2`
    Rebuild,
    /// `torch.FloatStorage`
    Floats,
    /// `collections.OrderedDict`, only ever used for an empty one.
    Hooks,
    Storage(String),
    Tensor(Tensor),
    Table,
}

struct Input<'a>(&'a [u8]);

impl<'a> Input<'a> {
    fn take(&mut self, count: usize) -> Result<&'a [u8], Error> {
        let (head, rest) = self.0.split_at_checked(count).ok_or("the table of contents ends too early")?;
        self.0 = rest;
        Ok(head)
    }

    fn byte(&mut self) -> Result<u8, Error> {
        Ok(self.take(1)?[0])
    }

    fn u32(&mut self) -> Result<u32, Error> {
        u32_at(self.take(4)?, 0)
    }

    fn line(&mut self) -> Result<&'a [u8], Error> {
        let end = self.0.iter().position(|b| *b == b'\n').ok_or("the table of contents ends too early")?;
        Ok(&self.take(end + 1)?[..end])
    }
}

fn table_of_contents(pickle: &[u8]) -> Result<HashMap<String, Tensor>, Error> {
    let mut input = Input(pickle);
    let mut stack: Vec<Value> = Vec::new();
    let mut marks: Vec<usize> = Vec::new();
    let mut memo: HashMap<u32, Value> = HashMap::new();
    let mut tensors = HashMap::new();
    loop {
        match input.byte()? {
            0x80 => _ = input.byte()?,
            b'}' => stack.push(Value::Table),
            b'(' => marks.push(stack.len()),
            b')' => stack.push(Value::Tuple(Vec::new())),
            b'X' => {
                let length = input.u32()?;
                stack.push(Value::Text(std::str::from_utf8(input.take(length as usize)?)?.to_owned()));
            }
            b'J' => stack.push(Value::Number(input.u32()?.cast_signed().into())),
            b'K' => stack.push(Value::Number(input.byte()?.into())),
            b'M' => stack.push(Value::Number(u16_at(input.take(2)?, 0)?.into())),
            0x89 => stack.push(Value::False),
            b'c' => stack.push(match (input.line()?, input.line()?) {
                (b"torch._utils", b"_rebuild_tensor_v2") => Value::Rebuild,
                (b"torch", b"FloatStorage") => Value::Floats,
                (b"collections", b"OrderedDict") => Value::Hooks,
                (module, name) => {
                    let (module, name) = (module.escape_ascii(), name.escape_ascii());
                    return Err(format!("{module}.{name} is not allowed in a network").into());
                }
            }),
            op @ (b'q' | b'r' | b'h' | b'j') => {
                let slot = if matches!(op, b'q' | b'h') { input.byte()?.into() } else { input.u32()? };
                if matches!(op, b'q' | b'r') {
                    memo.insert(slot, stack.last().ok_or("damaged table of contents")?.clone());
                } else {
                    stack.push(memo.get(&slot).ok_or("damaged table of contents")?.clone());
                }
            }
            op @ (b't' | 0x85..=0x87) => {
                let start = if op == b't' { marks.pop() } else { stack.len().checked_sub(usize::from(op - 0x84)) };
                let items = stack.split_off(start.filter(|s| *s <= stack.len()).ok_or("damaged table of contents")?);
                stack.push(Value::Tuple(items));
            }
            b'Q' => {
                let Some(Value::Tuple(id)) = stack.pop() else { return Err("damaged table of contents".into()) };
                let [Value::Text(kind), Value::Floats, Value::Text(key), Value::Text(_), Value::Number(_)] = id.as_slice() else {
                    return Err("only 32 bit numbers are supported".into());
                };
                if kind != "storage" || !key.bytes().all(|b| b.is_ascii_digit()) {
                    return Err("damaged table of contents".into());
                }
                stack.push(Value::Storage(key.clone()));
            }
            b'R' => {
                let (Some(Value::Tuple(args)), Some(function)) = (stack.pop(), stack.pop()) else {
                    return Err("damaged table of contents".into());
                };
                stack.push(match function {
                    Value::Hooks if args.is_empty() => Value::Hooks,
                    Value::Rebuild => Value::Tensor(tensor(&args)?),
                    _ => return Err("damaged table of contents".into()),
                });
            }
            b'u' => {
                let start = marks.pop().filter(|s| *s <= stack.len()).ok_or("damaged table of contents")?;
                let mut items = stack.split_off(start).into_iter();
                while let Some(name) = items.next() {
                    let (Value::Text(name), Some(Value::Tensor(tensor))) = (name, items.next()) else {
                        return Err("the file contains something else than tensors".into());
                    };
                    tensors.insert(name, tensor);
                }
            }
            b'.' => return Ok(tensors),
            op => return Err(format!("instruction {op:#04x} is not allowed in a network").into()),
        }
    }
}

fn tensor(args: &[Value]) -> Result<Tensor, Error> {
    let [Value::Storage(storage), Value::Number(offset), Value::Tuple(shape), Value::Tuple(strides), Value::False, Value::Hooks] =
        args
    else {
        return Err("unknown kind of tensor".into());
    };
    let sizes = |list: &[Value]| -> Result<Vec<usize>, Error> {
        list.iter()
            .map(|v| if let Value::Number(n) = v { Ok(usize::try_from(*n)?) } else { Err("damaged tensor".into()) })
            .collect()
    };
    let (shape, strides) = (sizes(shape)?, sizes(strides)?);
    let mut step = 1_usize;
    for (size, stride) in shape.iter().zip(&strides).rev() {
        if *stride != step {
            return Err("the numbers of a tensor are not in order".into());
        }
        step = step.checked_mul(*size).ok_or("tensor too large")?;
    }
    if shape.len() != strides.len() {
        return Err("damaged tensor".into());
    }
    Ok(Tensor { storage: storage.clone(), offset: usize::try_from(*offset)?, shape })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What PyTorch writes for `{"a.weight": tensor of 2 x 3}`.
    fn pickle(function: &str, kind: &str) -> Vec<u8> {
        let mut p = b"\x80\x02}q\x00(X\x08\x00\x00\x00a.weightq\x01c".to_vec();
        p.extend(function.bytes());
        p.extend(b"q\x02((X\x07\x00\x00\x00storageq\x03c");
        p.extend(kind.bytes());
        p.extend(
            b"q\x04X\x01\x00\x00\x007q\x05X\x03\x00\x00\x00cpuq\x06K\x06tq\x07QK\x00K\x02K\x03\x86q\x08K\x03K\x01\x86q\x09\x89",
        );
        p.extend(b"ccollections\nOrderedDict\nq\x0a)Rq\x0btq\x0cRq\x0dr\xff\x01\x00\x00u.");
        p
    }

    #[test]
    fn tables_of_tensors_are_read_and_nothing_else() {
        let good = pickle("torch._utils\n_rebuild_tensor_v2\n", "torch\nFloatStorage\n");
        let table = table_of_contents(&good).unwrap();
        assert_eq!(table["a.weight"], Tensor { storage: "7".into(), offset: 0, shape: vec![2, 3] });
        for end in 0..good.len() {
            assert!(table_of_contents(&good[..end]).is_err());
        }
        for bad in [
            pickle("os\nsystem\n", "torch\nFloatStorage\n"),
            pickle("torch._utils\n_rebuild_tensor_v2\n", "torch\nHalfStorage\n"),
        ] {
            assert!(table_of_contents(&bad).unwrap_err().to_string().contains("not allowed"));
        }
        // Instructions that build objects or import by a name from the stack are unknown.
        for op in [b"\x80\x02}b.".as_slice(), b"\x80\x04\x93.", b"\x80\x02(i", b"t.", b"u.", b"R.", b"Q.", b"\x85."] {
            assert!(table_of_contents(op).is_err());
        }
    }
}
