//! The Maia-3 network, after `maia3/models.py` of <https://github.com/CSSLab/maia3> (AGPL-3.0).
//!
//! The 64 squares are the tokens of a small transformer. Its attention gets an extra bias for every pair of squares
//! ("GAB"), computed from the position itself. All sizes follow from the tensors in the file.

use std::path::Path;

use crate::{
    checkpoint::{Checkpoint, Error},
    matrix::Matrix,
};

pub const SQUARES: usize = 64;
/// Eight positions with twelve kinds of pieces.
pub const PLANES: usize = 96;
/// From-to pairs, then promotions: 8 files, 8 target files, 4 pieces.
pub const MOVES: usize = SQUARES * SQUARES + 256;
const ELO_LIMIT: f32 = 5000.0;

pub struct Output {
    pub moves: Vec<f32>,
    /// Loss, draw, win for the side to move.
    pub result: [f32; 3],
}

pub struct Linear {
    pub matrix: Matrix,
    pub bias: Vec<f32>,
}

pub struct LayerNorm {
    pub weight: Vec<f32>,
    pub bias: Vec<f32>,
}

pub struct Block {
    pub projection: Matrix,
    pub out: Matrix,
    pub per_square: Option<Linear>,
    pub reduce: Linear,
    pub norm_reduced: LayerNorm,
    pub expand: Linear,
    pub norm_expanded: LayerNorm,
    pub norm_attention: Vec<f32>,
    pub widen: Linear,
    pub narrow: Linear,
    pub norm_block: Vec<f32>,
}

pub struct Network {
    pub width: usize,
    pub heads: usize,
    pub elo_low: Vec<f32>,
    pub elo_high: Vec<f32>,
    pub embed: Linear,
    pub pairs: Matrix,
    pub blocks: Vec<Block>,
    pub norm: LayerNorm,
    pub norm_mean: LayerNorm,
    pub result_hidden: Linear,
    pub result: Linear,
    pub from: Matrix,
    pub to: Matrix,
    pub promotion: Matrix,
    pub gelu: Gelu,
}

impl Linear {
    fn read(file: &mut Checkpoint, name: &str) -> Result<Self, Error> {
        let matrix = matrix(file, &format!("{name}.weight"))?;
        let bias = vector(file, &format!("{name}.bias"), matrix.outputs)?;
        Ok(Self { matrix, bias })
    }

    fn apply(&self, x: &[f32]) -> Vec<f32> {
        let mut out = product(&self.matrix, x);
        for row in out.chunks_exact_mut(self.bias.len()) {
            row.iter_mut().zip(&self.bias).for_each(|(v, b)| *v += b);
        }
        out
    }
}

impl LayerNorm {
    fn read(file: &mut Checkpoint, name: &str, size: usize) -> Result<Self, Error> {
        Ok(Self { weight: vector(file, &format!("{name}.weight"), size)?, bias: vector(file, &format!("{name}.bias"), size)? })
    }

    fn apply(&self, x: &mut [f32]) {
        let size = self.weight.len() as f32;
        for row in x.chunks_exact_mut(self.weight.len()) {
            let mean = row.iter().sum::<f32>() / size;
            let variance = row.iter().map(|v| (v - mean) * (v - mean)).sum::<f32>() / size;
            let scale = 1.0 / (variance + 1e-5).sqrt();
            for ((v, weight), bias) in row.iter_mut().zip(&self.weight).zip(&self.bias) {
                *v = (*v - mean) * scale * weight + bias;
            }
        }
    }
}

/// Adds `change` to `x` and scales every row to the same size.
fn add_and_normalise(x: &mut [f32], change: &[f32], weight: &[f32]) {
    for (row, change) in x.chunks_exact_mut(weight.len()).zip(change.chunks_exact(weight.len())) {
        row.iter_mut().zip(change).for_each(|(v, c)| *v += c);
        let square = row.iter().map(|v| v * v).sum::<f32>() / weight.len() as f32;
        let scale = 1.0 / (square + f32::EPSILON).sqrt();
        row.iter_mut().zip(weight).for_each(|(v, w)| *v *= scale * w);
    }
}

fn matrix(file: &mut Checkpoint, name: &str) -> Result<Matrix, Error> {
    let (values, shape) = file.tensor(name)?;
    let [outputs, inputs] = shape[..] else { return Err(format!("{name} is not a matrix").into()) };
    if outputs == 0 || inputs == 0 {
        return Err(format!("{name} is empty").into());
    }
    Ok(Matrix::from_rows(outputs, inputs, &values))
}

fn vector(file: &mut Checkpoint, name: &str, size: usize) -> Result<Vec<f32>, Error> {
    let (values, _) = file.tensor(name)?;
    if values.len() == size { Ok(values) } else { Err(format!("{name} has the wrong size").into()) }
}

fn product(matrix: &Matrix, x: &[f32]) -> Vec<f32> {
    let mut out = vec![0.0; x.len() / matrix.inputs * matrix.outputs];
    matrix.apply(x, &mut out);
    out
}

fn expect(ok: bool, what: &str) -> Result<(), Error> {
    if ok { Ok(()) } else { Err(format!("unknown kind of network ({what})").into()) }
}

impl Network {
    pub fn load(path: &Path) -> Result<Self, Error> {
        let file = &mut Checkpoint::open(path)?;
        let pairs = matrix(file, "smolgen_shared_weight")?;
        let embed = Linear::read(file, "token_projection")?;
        let (width, generated) = (embed.matrix.outputs, pairs.inputs);
        let elo = (embed.matrix.inputs.checked_sub(PLANES)).ok_or("unknown kind of network (input)")? / 2;
        expect(pairs.outputs == SQUARES * SQUARES && embed.matrix.inputs == PLANES + 2 * elo, "input")?;

        let mut blocks = Vec::new();
        while file.shape(&format!("transformer.layers.{}.linear1.weight", blocks.len())).is_some() {
            let name = |part: &str| format!("transformer.layers.{}.{part}", blocks.len());
            let per_square = match file.shape(&name("self_attn.sm1.weight")) {
                Some(_) => Some(Linear::read(file, &name("self_attn.sm1"))?),
                None => None,
            };
            let reduce = Linear::read(file, &name("self_attn.sm2"))?;
            let expand = Linear::read(file, &name("self_attn.sm3"))?;
            let block = Block {
                projection: matrix(file, &name("self_attn.mha.in_proj_weight"))?,
                out: matrix(file, &name("self_attn.mha.out_proj.weight"))?,
                norm_reduced: LayerNorm::read(file, &name("self_attn.ln1"), reduce.matrix.outputs)?,
                norm_expanded: LayerNorm::read(file, &name("self_attn.ln2"), expand.matrix.outputs)?,
                norm_attention: vector(file, &name("norm1.weight"), width)?,
                widen: Linear::read(file, &name("linear1"))?,
                narrow: Linear::read(file, &name("linear2"))?,
                norm_block: vector(file, &name("norm2.weight"), width)?,
                per_square,
                reduce,
                expand,
            };
            let size = |m: &Matrix| (m.outputs, m.inputs);
            let gathered = block.per_square.as_ref().map_or(width, |l| SQUARES * l.matrix.outputs);
            expect(
                size(&block.projection) == (3 * width, width)
                    && size(&block.out) == (width, width)
                    && block.per_square.as_ref().is_none_or(|l| l.matrix.inputs == width)
                    && block.reduce.matrix.inputs == gathered
                    && block.expand.matrix.inputs == block.reduce.matrix.outputs
                    && block.widen.matrix.inputs == width
                    && size(&block.narrow.matrix) == (width, block.widen.matrix.outputs),
                "block",
            )?;
            blocks.push(block);
        }
        let heads = blocks.first().map_or(0, |b| b.expand.matrix.outputs / generated);
        expect(heads > 0 && width % heads == 0 && blocks.iter().all(|b| b.expand.matrix.outputs == heads * generated), "heads")?;

        let this = Self {
            width,
            heads,
            elo_low: vector(file, "elo_embedding_low.weight", elo)?,
            elo_high: vector(file, "elo_embedding_high.weight", elo)?,
            embed,
            pairs,
            blocks,
            norm: LayerNorm::read(file, "transformer.norm", width)?,
            norm_mean: LayerNorm::read(file, "last_ln", width)?,
            result_hidden: Linear::read(file, "fc_value_hid")?,
            result: Linear::read(file, "fc_value")?,
            from: matrix(file, "proj_sq_from.weight")?,
            to: matrix(file, "proj_sq_to.weight")?,
            promotion: matrix(file, "promo_bias_proj.weight")?,
            gelu: Gelu::new(),
        };
        expect(
            [this.result_hidden.matrix.inputs, this.from.inputs, this.to.inputs] == [width; 3]
                && this.result.matrix.inputs == this.result_hidden.matrix.outputs
                && [this.to.outputs, this.promotion.inputs] == [this.from.outputs; 2]
                && [this.result.matrix.outputs, this.promotion.outputs] == [3, 4],
            "output",
        )?;
        Ok(this)
    }

    /// What the first layer gets. `planes` has `PLANES` numbers per square. The ratings are those of the side to move and
    /// of its opponent.
    pub fn input(&self, planes: &[f32], own: f32, other: f32) -> Vec<f32> {
        let elos = [self.elo(own), self.elo(other)].concat();
        planes.as_chunks::<PLANES>().0.iter().flat_map(|p| p.iter().chain(&elos)).copied().collect()
    }

    pub fn evaluate(&self, input: &[f32]) -> Output {
        let mut x = self.embed.apply(input);
        for block in &self.blocks {
            let attention = self.attention(block, &x);
            add_and_normalise(&mut x, &attention, &block.norm_attention);
            let mut wide = block.widen.apply(&x);
            self.gelu.apply(&mut wide);
            add_and_normalise(&mut x, &block.narrow.apply(&wide), &block.norm_block);
        }
        self.norm.apply(&mut x);
        self.output(&product(&self.from, &x), &product(&self.to, &x), self.mean(&x))
    }

    /// The end of the network, from the last layer seen as start and as target of a move, and from its average.
    pub fn output(&self, from: &[f32], to: &[f32], mean: Vec<f32>) -> Output {
        Output { moves: self.moves(from, to), result: self.result(mean) }
    }

    /// Frees what only `evaluate` needs.
    pub fn keep_only_the_end(&mut self) {
        self.blocks = Vec::new();
        self.pairs = Matrix::new(0, 1);
    }

    /// The published code weighs the "low" vector with the rating, not the other way round.
    fn elo(&self, elo: f32) -> Vec<f32> {
        let share = elo.clamp(0.0, ELO_LIMIT) / ELO_LIMIT;
        self.elo_low.iter().zip(&self.elo_high).map(|(low, high)| share * low + (1.0 - share) * high).collect()
    }

    fn mean(&self, x: &[f32]) -> Vec<f32> {
        let mut mean = vec![0.0; self.width];
        for row in x.chunks_exact(self.width) {
            mean.iter_mut().zip(row).for_each(|(m, v)| *m += v / SQUARES as f32);
        }
        mean
    }

    /// Bias of every head for every pair of squares.
    fn bias(&self, block: &Block, x: &[f32]) -> Vec<f32> {
        let gathered = block.per_square.as_ref().map_or_else(|| self.mean(x), |l| l.apply(x));
        let mut y = block.reduce.apply(&gathered);
        self.gelu.apply(&mut y);
        block.norm_reduced.apply(&mut y);
        let mut y = block.expand.apply(&y);
        self.gelu.apply(&mut y);
        block.norm_expanded.apply(&mut y);
        product(&self.pairs, &y)
    }

    fn attention(&self, block: &Block, x: &[f32]) -> Vec<f32> {
        let bias = self.bias(block, x);
        let all = product(&block.projection, x);
        let depth = self.width / self.heads;
        let scale = 1.0 / (depth as f32).sqrt();
        let mut joined = vec![0.0; SQUARES * self.width];
        let (mut keys, mut values) = (Matrix::new(SQUARES, depth), Matrix::new(depth, SQUARES));
        let mut queries = vec![0.0; SQUARES * depth];
        let mut scores = vec![0.0; SQUARES * SQUARES];
        let mut mixed = vec![0.0; SQUARES * depth];
        for (head, bias) in bias.as_chunks::<{ SQUARES * SQUARES }>().0.iter().enumerate() {
            // Queries, keys and values lie one after the other in every row.
            let part = |kind: usize, square: usize| &all[(square * 3 + kind) * self.width + head * depth..][..depth];
            for square in 0..SQUARES {
                queries[square * depth..][..depth].copy_from_slice(part(0, square));
                keys.set_row(square, part(1, square));
            }
            values.set_columns((0..SQUARES).map(|square| part(2, square)));
            keys.apply(&queries, &mut scores);
            for (row, bias) in scores.as_chunks_mut::<SQUARES>().0.iter_mut().zip(bias.as_chunks::<SQUARES>().0) {
                row.iter_mut().zip(bias).for_each(|(s, b)| *s = *s * scale + b);
                softmax(row);
            }
            values.apply(&scores, &mut mixed);
            for (square, row) in mixed.chunks_exact(depth).enumerate() {
                joined[square * self.width + head * depth..][..depth].copy_from_slice(row);
            }
        }
        product(&block.out, &joined)
    }

    fn moves(&self, from: &[f32], to: &[f32]) -> Vec<f32> {
        let size = self.from.outputs;
        let mut scores = product(&Matrix::from_rows(SQUARES, size, to), from);
        let scale = (size as f32).sqrt();
        scores.iter_mut().for_each(|s| *s /= scale);
        let promotions = product(&self.promotion, &to[56 * size..]);
        for file in 0..8 {
            for (target, extra) in promotions.as_chunks::<4>().0.iter().enumerate() {
                let base = scores[(48 + file) * SQUARES + 56 + target];
                scores.extend(extra.iter().map(|e| base + e * scale));
            }
        }
        scores
    }

    fn result(&self, mut mean: Vec<f32>) -> [f32; 3] {
        self.norm_mean.apply(&mut mean);
        let mut hidden = self.result_hidden.apply(&mean);
        hidden.iter_mut().for_each(|v| *v = v.max(0.0));
        let out = self.result.apply(&hidden);
        [out[0], out[1], out[2]]
    }
}

pub fn softmax(row: &mut [f32]) {
    let highest = row.iter().copied().fold(f32::NEG_INFINITY, f32::max);
    row.iter_mut().for_each(|v| *v = (*v - highest).exp());
    let sum: f32 = row.iter().sum();
    row.iter_mut().for_each(|v| *v /= sum);
}

/// `x` times the share of the normal distribution below `x`. That share comes from a table that is computed at the
/// start by summing up the bell curve; between two entries a cubic with the known slopes is exact to about 1e-9.
pub struct Gelu {
    /// Share, and slope times the step, for every entry.
    pub table: Vec<[f32; 2]>,
}

pub const REACH: f32 = 6.0;
pub const STEPS: f32 = 64.0;

impl Gelu {
    fn new() -> Self {
        let density = |x: f64| (-x * x / 2.0).exp() / std::f64::consts::TAU.sqrt();
        let (count, step) = (2 * (REACH * STEPS) as usize + 2, 1.0 / f64::from(STEPS));
        // Below -6 lies less than 1e-9.
        let mut share = 0.0;
        let mut table = Vec::with_capacity(count);
        for i in 0..count {
            let x = i as f64 * step - f64::from(REACH);
            table.push([share as f32, (density(x) * step) as f32]);
            // Simpson's rule
            share += step / 6.0 * (density(x) + 4.0 * density(x + step / 2.0) + density(x + step));
        }
        Self { table }
    }

    fn apply(&self, values: &mut [f32]) {
        for x in values {
            *x *= self.share(*x);
        }
    }

    fn share(&self, x: f32) -> f32 {
        if x >= REACH {
            return 1.0;
        }
        if x.is_nan() || x <= -REACH {
            return 0.0;
        }
        let at = (x + REACH) * STEPS;
        let (index, t) = (at as usize, at.fract());
        let ([a, da], [b, db]) = (self.table[index], self.table[index + 1]);
        a + t * (da + t * ((3.0 * (b - a) - 2.0 * da - db) + t * (2.0 * (a - b) + da + db)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn share_of_the_normal_distribution() {
        let gelu = Gelu::new();
        // Values of the standard normal table.
        for (x, want) in [
            (0.0, 0.5),
            (1.0, 0.841_344_8),
            (1.96, 0.975_002_1),
            (-0.5, 0.308_537_54),
            (3.0, 0.998_650_1),
            (-9.0, 0.0),
            (9.0, 1.0),
        ] {
            assert!((gelu.share(x) - want).abs() < 3e-7, "{x}: {}", gelu.share(x));
        }
    }
}
