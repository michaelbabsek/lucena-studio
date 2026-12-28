// The parts of an Lc0 transformer, for the graphics processor. `network.ts` puts `num`, `num4` and `num4x4` in front:
// 16 bit numbers where the device has them, otherwise 32 bit. Every length is counted in groups of four numbers.

const SQUARES = 64u;

struct Batch { positions: u32, moves: u32 }
@group(0) @binding(0) var<uniform> batch: Batch;

// 0 none, 1 relu, 2 relu squared, 3 mish, 4 swish, 5 selu
override ACTIVATION = 0u;

fn activate(v: vec4f) -> num4 {
    switch ACTIVATION {
        case 1u: { return num4(max(v, vec4f())); }
        case 2u: { let r = max(v, vec4f()); return num4(r * r); }
        case 3u: {
            let e = exp(min(v, vec4f(20.0)));
            let n = e * e + 2.0 * e;
            return num4(v * (n / (n + 2.0)));
        }
        case 4u: { return num4(v / (1.0 + exp(-max(v, vec4f(-60.0))))); }
        case 5u: {
            return num4(1.05070098 * select(1.67326324 * (exp(min(v, vec4f())) - 1.0), v, v > vec4f()));
        }
        default: { return num4(v); }
    }
}

// Linear layer. Every invocation computes four outputs of four rows. A column of `weights` belongs to one input.
override INPUTS = 1u;
override OUTPUTS = 1u;
/** Rows per position. */
override ROWS = 1u;

@group(0) @binding(1) var<storage, read> x: array<num4>;
@group(0) @binding(2) var<storage, read> weights: array<num4x4>;
@group(0) @binding(3) var<storage, read> bias: array<num4>;
@group(0) @binding(4) var<storage, read_write> out: array<num4>;

@compute @workgroup_size(8, 4)
fn linear(@builtin(global_invocation_id) id: vec3u) {
    if id.x >= OUTPUTS || id.y * 4u >= ROWS * batch.positions { return; }
    let row = id.y * 4u * INPUTS;
    let strip = id.x * INPUTS;
    // Sums of 16 bit numbers would be a tenth faster and five times less exact.
    var a = vec4f(bias[id.x]);
    var b = a;
    var c = a;
    var d = a;
    for (var i = 0u; i < INPUTS; i++) {
        let w = mat4x4f(weights[strip + i]);
        a += w * vec4f(x[row + i]);
        b += w * vec4f(x[row + INPUTS + i]);
        c += w * vec4f(x[row + 2u * INPUTS + i]);
        d += w * vec4f(x[row + 3u * INPUTS + i]);
    }
    let to = id.y * 4u * OUTPUTS + id.x;
    out[to] = activate(a);
    out[to + OUTPUTS] = activate(b);
    out[to + 2u * OUTPUTS] = activate(c);
    out[to + 3u * OUTPUTS] = activate(d);
}

// From the planes to the numbers of every square: x is the output, y the square, z the position.
@group(0) @binding(1) var<storage, read> planes: array<f32>;
// For every square: what is added before the activation, then factor and addition after it.
@group(0) @binding(3) var<storage, read> places: array<num4>;

@compute @workgroup_size(8, 8)
fn embed(@builtin(global_invocation_id) id: vec3u) {
    if id.x >= OUTPUTS || id.y >= SQUARES || id.z >= batch.positions { return; }
    let place = id.y * OUTPUTS + id.x;
    var sum = vec4f(places[place]);
    for (var i = 0u; i < INPUTS; i++) {
        let at = (id.z * INPUTS + i) * 256u + id.y;
        sum += mat4x4f(weights[id.x * INPUTS + i]) * vec4f(planes[at], planes[at + 64u], planes[at + 128u], planes[at + 192u]);
    }
    let size = SQUARES * OUTPUTS;
    out[id.z * size + place] = activate(sum) * places[size + place] + places[2u * size + place];
}

// Attention: x is the head, y the asking square, z the position.
override HEADS = 1u;
override SIDE = 1u;

@group(0) @binding(1) var<storage, read> projected: array<num4>;
@group(0) @binding(2) var<storage, read> pairs: array<num4>;
@group(0) @binding(3) var<storage, read_write> joined: array<num4>;

@compute @workgroup_size(8, 8)
fn attend(@builtin(global_invocation_id) id: vec3u) {
    if id.x >= HEADS || id.y >= SQUARES || id.z >= batch.positions { return; }
    let width = HEADS * SIDE;
    // Queries, keys and values lie one after the other in every row.
    let start = id.z * SQUARES * 3u * width + id.x * SIDE;
    let near = (id.z * HEADS + id.x) * 1024u + id.y * 16u;
    let asking = start + id.y * 3u * width;
    let scale = num(inverseSqrt(f32(SIDE * 4u)));
    var scores: array<num4, 16>;
    var highest = num(-30000.0);
    for (var group = 0u; group < 16u; group++) {
        let key = start + (group * 12u + 1u) * width;
        var sum = num4();
        for (var i = 0u; i < SIDE; i++) {
            let q = projected[asking + i] * scale;
            sum += num4(
                dot(q, projected[key + i]),
                dot(q, projected[key + 3u * width + i]),
                dot(q, projected[key + 6u * width + i]),
                dot(q, projected[key + 9u * width + i]),
            );
        }
        sum += pairs[near + group];
        scores[group] = sum;
        highest = max(highest, max(max(sum.x, sum.y), max(sum.z, sum.w)));
    }
    var total = 0.0;
    for (var group = 0u; group < 16u; group++) {
        let share = exp(vec4f(scores[group] - highest));
        scores[group] = num4(share);
        total += dot(share, vec4f(1.0));
    }
    let part = num(1.0 / total);
    let to = (id.z * SQUARES + id.y) * width + id.x * SIDE;
    for (var i = 0u; i < SIDE; i++) {
        var mixed = num4();
        for (var group = 0u; group < 16u; group++) {
            let value = start + (group * 12u + 2u) * width + i;
            let s = scores[group];
            mixed += s.x * projected[value] + s.y * projected[value + 3u * width]
                + s.z * projected[value + 6u * width] + s.w * projected[value + 9u * width];
        }
        joined[to + i] = mixed * part;
    }
}

// Layer norm over rows of `OUTPUTS`.
override ALPHA = 1.0;
override EPSILON = 1e-6;

@group(0) @binding(1) var<storage, read_write> state: array<num4>;
// Scale, then shift.
@group(0) @binding(2) var<storage, read> spread: array<num4>;
@group(0) @binding(3) var<storage, read> change: array<num4>;

// What to subtract from the values and to multiply them with, so that their average is 0 and their spread 1.
fn scaling(sum: f32, squares: f32) -> vec2f {
    let mean = sum / f32(OUTPUTS * 4u);
    return vec2f(mean, inverseSqrt(max(squares / f32(OUTPUTS * 4u) - mean * mean, 0.0) + EPSILON));
}

fn scaled(v: vec4f, by: vec2f, group: u32) -> num4 {
    return num4((v - by.x) * by.y * vec4f(spread[group]) + vec4f(spread[OUTPUTS + group]));
}

@compute @workgroup_size(16)
fn normalise(@builtin(global_invocation_id) id: vec3u) {
    if id.x >= ROWS * batch.positions { return; }
    let row = id.x * OUTPUTS;
    var sum = 0.0;
    var squares = 0.0;
    for (var i = 0u; i < OUTPUTS; i++) {
        let v = vec4f(state[row + i]);
        sum += dot(v, vec4f(1.0));
        squares += dot(v, v);
    }
    let by = scaling(sum, squares);
    for (var i = 0u; i < OUTPUTS; i++) { state[row + i] = scaled(vec4f(state[row + i]), by, i); }
}

/** Adds the weakened `change` first. */
@compute @workgroup_size(16)
fn add(@builtin(global_invocation_id) id: vec3u) {
    if id.x >= ROWS * batch.positions { return; }
    let row = id.x * OUTPUTS;
    var sum = 0.0;
    var squares = 0.0;
    for (var i = 0u; i < OUTPUTS; i++) {
        let v = vec4f(state[row + i]) + ALPHA * vec4f(change[row + i]);
        sum += dot(v, vec4f(1.0));
        squares += dot(v, v);
    }
    let by = scaling(sum, squares);
    for (var i = 0u; i < OUTPUTS; i++) {
        state[row + i] = scaled(vec4f(state[row + i]) + ALPHA * vec4f(change[row + i]), by, i);
    }
}

// The results of all positions, then the moves that were asked for.
@group(0) @binding(1) var<storage, read_write> results: array<f32>;
@group(0) @binding(2) var<storage, read> outcome: array<num4>;
@group(0) @binding(3) var<storage, read> left: array<num4>;

@compute @workgroup_size(16)
fn collect(@builtin(global_invocation_id) id: vec3u) {
    if id.x >= batch.positions { return; }
    let v = outcome[id.x];
    results[id.x * 4u] = f32(v.x);
    results[id.x * 4u + 1u] = f32(v.y);
    results[id.x * 4u + 2u] = f32(v.z);
    results[id.x * 4u + 3u] = f32(left[id.x].x);
}

// From (6 bits), to (6 bits), promotion (2 bits) and position of every move.
@group(0) @binding(2) var<storage, read> wanted: array<u32>;
@group(0) @binding(3) var<storage, read> leaving: array<num4>;
@group(0) @binding(4) var<storage, read> arriving: array<num4>;
@group(0) @binding(5) var<storage, read> promoting: array<num4>;

@compute @workgroup_size(64)
fn moves(@builtin(global_invocation_id) id: vec3u) {
    if id.x >= batch.moves { return; }
    let code = wanted[id.x];
    let first = (code >> 14u) * SQUARES;
    let a = (first + (code & 63u)) * OUTPUTS;
    let b = (first + ((code >> 6u) & 63u)) * OUTPUTS;
    let piece = (code >> 12u) & 3u;
    var sum = 0.0;
    var extra = 0.0;
    for (var i = 0u; i < OUTPUTS; i++) {
        let to = vec4f(arriving[b + i]);
        sum += dot(vec4f(leaving[a + i]), to);
        if piece > 0u { extra += dot(to, vec4f(promoting[(piece - 1u) * OUTPUTS + i])); }
    }
    results[batch.positions * 4u + id.x] = sum * inverseSqrt(f32(OUTPUTS * 4u)) + extra;
}
