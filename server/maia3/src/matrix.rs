//! Matrix products in plain Rust. The loops have fixed sizes, so that the compiler turns them into vector code.

/// Results computed side by side, and rows computed at once.
const WIDTH: usize = 16;
const ROWS: usize = 4;

/// The matrix of a linear layer (`outputs` x `inputs`), stored in strips of `WIDTH` outputs.
pub struct Matrix {
    pub outputs: usize,
    pub inputs: usize,
    strips: Vec<[f32; WIDTH]>,
}

impl Matrix {
    pub fn new(outputs: usize, inputs: usize) -> Self {
        Self { outputs, inputs, strips: vec![[0.0; WIDTH]; outputs.div_ceil(WIDTH) * inputs] }
    }

    /// `values` has one row of `inputs` numbers per output.
    pub fn from_rows(outputs: usize, inputs: usize, values: &[f32]) -> Self {
        let mut this = Self::new(outputs, inputs);
        for (output, row) in values.chunks_exact(inputs).enumerate() {
            this.set_row(output, row);
        }
        this
    }

    pub fn set_row(&mut self, output: usize, row: &[f32]) {
        let strip = &mut self.strips[output / WIDTH * self.inputs..][..self.inputs];
        for (cell, value) in strip.iter_mut().zip(row) {
            cell[output % WIDTH] = *value;
        }
    }

    /// Fills the matrix from one row of `outputs` numbers per input.
    pub fn set_columns<'a>(&mut self, columns: impl Iterator<Item = &'a [f32]>) {
        for (input, column) in columns.enumerate() {
            for (strip, part) in column.chunks(WIDTH).enumerate() {
                self.strips[strip * self.inputs + input][..part.len()].copy_from_slice(part);
            }
        }
    }

    /// The weights in blocks of four outputs times four inputs, the inputs of one output next to each other. Both sizes
    /// have to be multiples of four.
    pub fn blocks_of_four(&self) -> Vec<f32> {
        let mut out = Vec::with_capacity(self.outputs * self.inputs);
        for first in (0..self.outputs).step_by(4) {
            let strip = &self.strips[first / WIDTH * self.inputs..][..self.inputs];
            for inputs in strip.as_chunks::<4>().0 {
                out.extend((first..first + 4).flat_map(|output| inputs.iter().map(move |cell| cell[output % WIDTH])));
            }
        }
        out
    }

    /// Multiplies every row of `x` (`inputs` numbers each) with the matrix; `out` gets `outputs` numbers per row.
    pub fn apply(&self, x: &[f32], out: &mut [f32]) {
        assert_eq!(x.len() / self.inputs, out.len() / self.outputs);
        for (x, out) in x.chunks(ROWS * self.inputs).zip(out.chunks_mut(ROWS * self.outputs)) {
            // A smaller last group repeats its first row; the surplus results are not used.
            let count = x.len() / self.inputs;
            let row = |r: usize| &x[if r < count { r } else { 0 } * self.inputs..][..self.inputs];
            let rows = [row(0), row(1), row(2), row(3)];
            for (s, strip) in self.strips.chunks_exact(self.inputs).enumerate() {
                let sums = product(rows, strip);
                for (r, sums) in sums.iter().enumerate().take(count) {
                    let line = &mut out[r * self.outputs..][..self.outputs][s * WIDTH..];
                    let width = line.len().min(WIDTH);
                    line[..width].copy_from_slice(&sums[..width]);
                }
            }
        }
    }
}

#[inline(never)]
fn product(rows: [&[f32]; ROWS], strip: &[[f32; WIDTH]]) -> [[f32; WIDTH]; ROWS] {
    let [a, b, c, d] = rows.map(|r| &r[..strip.len()]);
    let mut sums = [[0.0; WIDTH]; ROWS];
    for (i, weights) in strip.iter().enumerate() {
        for (sum, x) in sums.iter_mut().zip([a[i], b[i], c[i], d[i]]) {
            for (sum, weight) in sum.iter_mut().zip(weights) {
                *sum = add_product(x, *weight, *sum);
            }
        }
    }
    sums
}

/// One instruction where the processor is known to have it. Elsewhere `mul_add` would be a slow function call.
#[inline(always)]
fn add_product(a: f32, b: f32, sum: f32) -> f32 {
    if cfg!(any(target_arch = "aarch64", target_feature = "fma")) { a.mul_add(b, sum) } else { a * b + sum }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn products_match_the_definition() {
        let number = |i: usize| ((i * 37 + 11) % 23) as f32 - 11.0;
        for (count, inputs, outputs) in [(1, 1, 1), (3, 5, 3), (4, 16, 16), (9, 7, 35), (64, 33, 48)] {
            let weights: Vec<f32> = (0..outputs * inputs).map(number).collect();
            let x: Vec<f32> = (0..count * inputs).map(|i| number(i + 5)).collect();
            let mut want = vec![0.0; count * outputs];
            for r in 0..count {
                for o in 0..outputs {
                    want[r * outputs + o] = (0..inputs).map(|i| x[r * inputs + i] * weights[o * inputs + i]).sum();
                }
            }
            let mut got = vec![0.0; count * outputs];
            Matrix::from_rows(outputs, inputs, &weights).apply(&x, &mut got);
            assert_eq!(got, want);

            let columns: Vec<f32> =
                (0..inputs).flat_map(|i| (0..outputs).map(move |o| (o, i))).map(|(o, i)| weights[o * inputs + i]).collect();
            let mut matrix = Matrix::new(outputs, inputs);
            matrix.set_columns(columns.chunks(outputs));
            matrix.apply(&x, &mut got);
            assert_eq!(got, want);
        }
    }
}
