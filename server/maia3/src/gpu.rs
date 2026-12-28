//! The network on the graphics processor (Metal or Vulkan), for several positions at once.
//!
//! All buffers and bindings are made once, for up to `BATCH` positions. A run only uploads the input, starts the same
//! list of steps and reads the last layer; the small rest is done by `Network::output`.

use std::{
    sync::{Arc, Mutex, PoisonError},
    time::Duration,
};

use bytemuck::cast_slice;
use wgpu::{
    BindGroup, BindGroupDescriptor, BindGroupEntry, Buffer, BufferDescriptor, BufferUsages, CommandEncoderDescriptor,
    ComputePassDescriptor, ComputePipeline, ComputePipelineDescriptor, Device, DeviceDescriptor, DeviceType, Instance,
    InstanceDescriptor, Limits, MapMode, PollType, PowerPreference, Queue, RequestAdapterOptions, ShaderModuleDescriptor,
    ShaderSource,
};

use crate::{
    checkpoint::Error,
    matrix::Matrix,
    network::{LayerNorm, Linear, Network, REACH, SQUARES, STEPS},
};

pub const BATCH: usize = 16;
/// A run takes milliseconds. After this time something is wrong.
const PATIENCE: Duration = Duration::from_secs(10);
const FLOAT: usize = size_of::<f32>();

pub struct Gpu {
    device: Device,
    queue: Queue,
    batch: Buffer,
    input: Buffer,
    steps: Vec<Step>,
    /// Results and their numbers per position.
    results: [(Buffer, usize); 3],
    download: Buffer,
    failed: Arc<Mutex<Option<String>>>,
    pub name: String,
}

struct Step {
    pipeline: ComputePipeline,
    bindings: BindGroup,
    /// Workgroups: the first two directions for one position, and whether the second or third grows with the batch.
    size: Size,
}

#[derive(Clone, Copy)]
enum Size {
    /// Fixed first direction; rows per position and rows per workgroup in the second.
    Rows { across: usize, rows: usize, group: usize },
    /// Rows in the first direction only.
    Line { rows: usize, group: usize },
    /// The positions are the third direction.
    Layers { across: usize, down: usize },
}

impl Size {
    fn groups(self, batch: usize) -> [u32; 3] {
        let size = match self {
            Self::Rows { across, rows, group } => [across, (rows * batch).div_ceil(group), 1],
            Self::Line { rows, group } => [(rows * batch).div_ceil(group), 1, 1],
            Self::Layers { across, down } => [across, down, batch],
        };
        size.map(|n| n as u32)
    }
}

struct Builder {
    device: Device,
    queue: Queue,
    batch: Buffer,
    bell: Buffer,
    pipelines: [ComputePipeline; 5],
    steps: Vec<Step>,
}

/// Order of `Builder::pipelines`.
const LINEAR: usize = 0;
const ATTEND: usize = 1;
const JOIN: usize = 2;
const NORMALISE: usize = 3;
const MEAN: usize = 4;

impl Builder {
    fn fixed(&self, values: &[f32]) -> Buffer {
        self.upload(cast_slice(values), BufferUsages::STORAGE)
    }

    fn upload(&self, bytes: &[u8], usage: BufferUsages) -> Buffer {
        let usage = usage | BufferUsages::COPY_DST;
        let buffer = self.device.create_buffer(&BufferDescriptor {
            label: None,
            size: bytes.len() as u64,
            usage,
            mapped_at_creation: false,
        });
        self.queue.write_buffer(&buffer, 0, bytes);
        buffer
    }

    /// Room for so many rows per position. Four rows are always computed together.
    fn room(&self, rows: usize, size: usize) -> Buffer {
        let size = ((rows * BATCH).next_multiple_of(4) * size * FLOAT) as u64;
        let usage = BufferUsages::STORAGE | BufferUsages::COPY_SRC | BufferUsages::COPY_DST;
        self.device.create_buffer(&BufferDescriptor { label: None, size, usage, mapped_at_creation: false })
    }

    fn step(&mut self, kind: usize, buffers: &[(u32, &Buffer)], size: Size) {
        let pipeline = self.pipelines[kind].clone();
        let entries: Vec<_> = std::iter::once(&(0, &self.batch))
            .chain(buffers)
            .map(|(binding, buffer)| BindGroupEntry { binding: *binding, resource: buffer.as_entire_binding() })
            .collect();
        let layout = pipeline.get_bind_group_layout(0);
        let bindings = self.device.create_bind_group(&BindGroupDescriptor { label: None, layout: &layout, entries: &entries });
        self.steps.push(Step { pipeline, bindings, size });
    }

    fn shape(&self, inputs: usize, outputs: usize, rows: usize, gelu: bool) -> Buffer {
        let shape = [inputs / 4, outputs / 4, rows, usize::from(gelu)].map(|n| n as u32);
        self.upload(cast_slice(&shape), BufferUsages::UNIFORM)
    }

    /// `rows` rows per position of `x` times the matrix.
    fn product(&mut self, x: &Buffer, rows: usize, matrix: &Matrix, bias: Option<&[f32]>, gelu: bool) -> Result<Buffer, Error> {
        let (inputs, outputs) = (matrix.inputs, matrix.outputs);
        if inputs % 4 != 0 || outputs % 4 != 0 {
            return Err("sizes that the graphics program does not support".into());
        }
        let shape = self.shape(inputs, outputs, rows, gelu);
        let weights = self.fixed(&matrix.blocks_of_four());
        let zero = vec![0.0; outputs];
        let bias = self.fixed(bias.unwrap_or(&zero));
        let out = self.room(rows, outputs);
        let bell = self.bell.clone();
        let buffers = [(1, &shape), (2, x), (3, &weights), (4, &bias), (5, &bell), (6, &out)];
        self.step(LINEAR, &buffers, Size::Rows { across: outputs.div_ceil(4 * 8), rows, group: 4 * 8 });
        Ok(out)
    }

    fn linear(&mut self, x: &Buffer, rows: usize, layer: &Linear, gelu: bool) -> Result<Buffer, Error> {
        self.product(x, rows, &layer.matrix, Some(&layer.bias), gelu)
    }

    fn normalise(&mut self, x: &Buffer, rows: usize, norm: &LayerNorm) {
        let shape = self.shape(4, norm.weight.len(), rows, false);
        let (weight, bias) = (self.fixed(&norm.weight), self.fixed(&norm.bias));
        self.step(NORMALISE, &[(1, &shape), (2, x), (3, &weight), (4, &bias)], Size::Line { rows, group: 16 });
    }

    fn join(&mut self, x: &Buffer, change: &Buffer, weight: &[f32]) {
        let weight = self.fixed(weight);
        self.step(JOIN, &[(1, x), (2, change), (3, &weight)], Size::Line { rows: SQUARES, group: 16 });
    }

    fn mean(&mut self, x: &Buffer, width: usize) -> Buffer {
        let out = self.room(1, width);
        self.step(MEAN, &[(1, x), (2, &out)], Size::Rows { across: width.div_ceil(4 * 16), rows: 1, group: 4 });
        out
    }
}

impl Gpu {
    /// Fails without a real graphics processor.
    pub fn new(network: &Network) -> Result<Self, Error> {
        let backends = wgpu::Backends::METAL | wgpu::Backends::VULKAN;
        let instance = Instance::new(InstanceDescriptor { backends, ..InstanceDescriptor::new_without_display_handle() });
        let wanted = RequestAdapterOptions { power_preference: PowerPreference::HighPerformance, ..Default::default() };
        let adapter = pollster::block_on(instance.request_adapter(&wanted))?;
        let info = adapter.get_info();
        if !matches!(info.device_type, DeviceType::DiscreteGpu | DeviceType::IntegratedGpu) {
            return Err(format!("{} is not a graphics processor", info.name).into());
        }
        let wanted = DeviceDescriptor { required_limits: Limits::default(), ..Default::default() };
        let (device, queue) = pollster::block_on(adapter.request_device(&wanted))?;
        // Without a handler, an error would end the program.
        let failed = Arc::new(Mutex::new(None));
        let note = failed.clone();
        device.on_uncaptured_error(Arc::new(move |e: wgpu::Error| {
            note.lock().unwrap_or_else(PoisonError::into_inner).get_or_insert(e.to_string());
        }));

        let (width, heads) = (network.width, network.heads);
        let side = width / heads;
        if side % 4 != 0 {
            return Err("sizes that the graphics program does not support".into());
        }
        let source = format!(
            "const WIDTH = {}u;\nconst SIDE = {}u;\nconst REACH = {REACH:?};\nconst STEPS = {STEPS:?};\n{}",
            width / 4,
            side / 4,
            include_str!("network.wgsl")
        );
        let module =
            device.create_shader_module(ShaderModuleDescriptor { label: None, source: ShaderSource::Wgsl(source.into()) });
        let pipelines = ["linear", "attend", "join", "normalise", "mean"].map(|name| {
            device.create_compute_pipeline(&ComputePipelineDescriptor {
                label: Some(name),
                layout: None,
                module: &module,
                entry_point: Some(name),
                compilation_options: Default::default(),
                cache: None,
            })
        });

        let small = |size: usize, usage| {
            device.create_buffer(&BufferDescriptor { label: None, size: size as u64, usage, mapped_at_creation: false })
        };
        let batch = small(16, BufferUsages::UNIFORM | BufferUsages::COPY_DST);
        let bell = small(size_of_val(network.gelu.table.as_slice()), BufferUsages::STORAGE | BufferUsages::COPY_DST);
        queue.write_buffer(&bell, 0, cast_slice(&network.gelu.table));
        let mut b =
            Builder { device: device.clone(), queue: queue.clone(), batch: batch.clone(), bell, pipelines, steps: Vec::new() };

        let input = b.room(SQUARES, network.embed.matrix.inputs);
        let x = b.linear(&input, SQUARES, &network.embed, false)?;
        for block in &network.blocks {
            let gathered = match &block.per_square {
                Some(layer) => b.linear(&x, SQUARES, layer, false)?,
                None => b.mean(&x, width),
            };
            let reduced = b.linear(&gathered, 1, &block.reduce, true)?;
            b.normalise(&reduced, 1, &block.norm_reduced);
            let expanded = b.linear(&reduced, 1, &block.expand, true)?;
            b.normalise(&expanded, 1, &block.norm_expanded);
            let pairs = b.product(&expanded, heads, &network.pairs, None, false)?;
            let projected = b.product(&x, SQUARES, &block.projection, None, false)?;
            let joined = b.room(SQUARES, width);
            let size = Size::Layers { across: heads.div_ceil(8), down: SQUARES / 8 };
            b.step(ATTEND, &[(1, &projected), (2, &pairs), (3, &joined)], size);
            let attention = b.product(&joined, SQUARES, &block.out, None, false)?;
            b.join(&x, &attention, &block.norm_attention);
            let wide = b.linear(&x, SQUARES, &block.widen, true)?;
            let narrow = b.linear(&wide, SQUARES, &block.narrow, false)?;
            b.join(&x, &narrow, &block.norm_block);
        }
        b.normalise(&x, SQUARES, &network.norm);
        let from = b.product(&x, SQUARES, &network.from, None, false)?;
        let to = b.product(&x, SQUARES, &network.to, None, false)?;
        let mean = b.mean(&x, width);
        let results = [(from, SQUARES * network.from.outputs), (to, SQUARES * network.to.outputs), (mean, width)];
        let steps = b.steps;

        let size = results.iter().map(|(_, size)| size).sum::<usize>() * BATCH * FLOAT;
        let download = small(size, BufferUsages::COPY_DST | BufferUsages::MAP_READ);
        let this = Self { device, queue, batch, input, steps, results, download, failed, name: info.name };
        this.check()?;
        Ok(this)
    }

    fn check(&self) -> Result<(), Error> {
        self.failed.lock().unwrap_or_else(PoisonError::into_inner).take().map_or(Ok(()), |e| Err(e.into()))
    }

    /// Input of up to `BATCH` positions, one after the other. The answer has the `results` of every position.
    pub fn evaluate(&self, inputs: &[Vec<f32>]) -> Result<Vec<[Vec<f32>; 3]>, Error> {
        let count = inputs.len();
        if count == 0 || count > BATCH {
            return Err("wrong number of positions".into());
        }
        self.queue.write_buffer(&self.batch, 0, cast_slice(&[count as u32, 0, 0, 0]));
        self.queue.write_buffer(&self.input, 0, cast_slice(&inputs.concat()));
        let mut encoder = self.device.create_command_encoder(&CommandEncoderDescriptor::default());
        let mut pass = encoder.begin_compute_pass(&ComputePassDescriptor::default());
        for step in &self.steps {
            let [x, y, z] = step.size.groups(count);
            pass.set_pipeline(&step.pipeline);
            pass.set_bind_group(0, &step.bindings, &[]);
            pass.dispatch_workgroups(x, y, z);
        }
        drop(pass);
        let mut end = 0;
        let mut parts = Vec::new();
        for (buffer, size) in &self.results {
            let bytes = (size * count * FLOAT) as u64;
            encoder.copy_buffer_to_buffer(buffer, 0, &self.download, end, bytes);
            parts.push((end as usize / FLOAT, *size));
            end += bytes;
        }
        self.queue.submit([encoder.finish()]);
        let slice = self.download.slice(..end);
        slice.map_async(MapMode::Read, |_| {});
        self.device.poll(PollType::Wait { submission_index: None, timeout: Some(PATIENCE) })?;
        self.check()?;
        let view = slice.get_mapped_range()?;
        let all: &[f32] = cast_slice(&view);
        let part = |i: usize, position: usize| {
            let (start, size) = parts[i];
            all[start + position * size..][..size].to_vec()
        };
        let out = (0..count).map(|position| [0, 1, 2].map(|i| part(i, position))).collect();
        drop(view);
        self.download.unmap();
        Ok(out)
    }
}
