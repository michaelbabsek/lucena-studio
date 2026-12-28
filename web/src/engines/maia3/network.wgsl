// SPDX-License-Identifier: AGPL-3.0-only
// The parts of the network that repeat, for the graphics processor. `SIDE` (numbers per head / 4) and `WIDTH` (numbers
// per square / 4) are put in front when the program starts. All matrices have multiples of four rows and columns.

struct Shape {
    // Inputs and outputs in groups of four, rows per position.
    inputs: u32,
    outputs: u32,
    rows: u32,
    gelu: u32,
}

const SQUARES = 64u;

// How many positions are computed at once.
@group(0) @binding(0) var<uniform> batch: vec4u;

// Linear layer: every invocation computes four outputs of four rows. A column of `weights` belongs to one output.
@group(0) @binding(1) var<uniform> shape: Shape;
@group(0) @binding(2) var<storage, read> x: array<vec4f>;
@group(0) @binding(3) var<storage, read> weights: array<mat4x4f>;
@group(0) @binding(4) var<storage, read> bias: array<vec4f>;
@group(0) @binding(5) var<storage, read> bell: array<vec2f>;
@group(0) @binding(6) var<storage, read_write> out: array<vec4f>;

// Share of the normal distribution below `v`, like `Gelu::share`.
fn share(v: f32) -> f32 {
    if v >= REACH { return 1.0; }
    if !(v > -REACH) { return 0.0; }
    let at = (v + REACH) * STEPS;
    let index = u32(at);
    let t = at - f32(index);
    let a = bell[index];
    let b = bell[index + 1u];
    return a.x + t * (a.y + t * ((3.0 * (b.x - a.x) - 2.0 * a.y - b.y) + t * (2.0 * (a.x - b.x) + a.y + b.y)));
}

fn finish(sum: vec4f, group: u32) -> vec4f {
    let v = sum + bias[group];
    if shape.gelu == 0u { return v; }
    return v * vec4f(share(v.x), share(v.y), share(v.z), share(v.w));
}

@compute @workgroup_size(8, 8)
fn linear(@builtin(global_invocation_id) id: vec3u) {
    if id.x >= shape.outputs || id.y * 4u >= shape.rows * batch.x { return; }
    let first = id.y * 4u;
    let row = first * shape.inputs;
    let strip = id.x * shape.inputs;
    var a = vec4f();
    var b = vec4f();
    var c = vec4f();
    var d = vec4f();
    for (var i = 0u; i < shape.inputs; i++) {
        let w = weights[strip + i];
        a += x[row + i] * w;
        b += x[row + shape.inputs + i] * w;
        c += x[row + 2u * shape.inputs + i] * w;
        d += x[row + 3u * shape.inputs + i] * w;
    }
    let to = first * shape.outputs + id.x;
    out[to] = finish(a, id.x);
    out[to + shape.outputs] = finish(b, id.x);
    out[to + 2u * shape.outputs] = finish(c, id.x);
    out[to + 3u * shape.outputs] = finish(d, id.x);
}

// Attention: x is the head, y the asking square, z the position.
@group(0) @binding(1) var<storage, read> projected: array<vec4f>;
@group(0) @binding(2) var<storage, read> pairs: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> joined: array<vec4f>;

@compute @workgroup_size(8, 8)
fn attend(@builtin(global_invocation_id) id: vec3u) {
    if id.x * SIDE >= WIDTH || id.y >= SQUARES || id.z >= batch.x { return; }
    // Queries, keys and values lie one after the other in every row.
    let start = id.z * SQUARES * 3u * WIDTH + id.x * SIDE;
    let near = (id.z * (WIDTH / SIDE) + id.x) * 1024u + id.y * 16u;
    var query: array<vec4f, SIDE>;
    for (var i = 0u; i < SIDE; i++) { query[i] = projected[start + id.y * 3u * WIDTH + i]; }
    let scale = inverseSqrt(f32(SIDE * 4u));
    var scores: array<f32, SQUARES>;
    var highest = -1e30;
    for (var square = 0u; square < SQUARES; square++) {
        let key = start + (square * 3u + 1u) * WIDTH;
        var sum = 0.0;
        for (var i = 0u; i < SIDE; i++) { sum += dot(query[i], projected[key + i]); }
        scores[square] = sum * scale + pairs[near + square / 4u][square % 4u];
        highest = max(highest, scores[square]);
    }
    var total = 0.0;
    for (var square = 0u; square < SQUARES; square++) {
        scores[square] = exp(scores[square] - highest);
        total += scores[square];
    }
    var mixed: array<vec4f, SIDE>;
    for (var square = 0u; square < SQUARES; square++) {
        let value = start + (square * 3u + 2u) * WIDTH;
        for (var i = 0u; i < SIDE; i++) { mixed[i] += scores[square] * projected[value + i]; }
    }
    let to = (id.z * SQUARES + id.y) * WIDTH + id.x * SIDE;
    for (var i = 0u; i < SIDE; i++) { joined[to + i] = mixed[i] / total; }
}

// Adds `change` and scales every row to the same size.
@group(0) @binding(1) var<storage, read_write> state: array<vec4f>;
@group(0) @binding(2) var<storage, read> change: array<vec4f>;
@group(0) @binding(3) var<storage, read> factor: array<vec4f>;

@compute @workgroup_size(16)
fn join(@builtin(global_invocation_id) id: vec3u) {
    if id.x >= SQUARES * batch.x { return; }
    let row = id.x * WIDTH;
    var square = 0.0;
    for (var i = 0u; i < WIDTH; i++) {
        let v = state[row + i] + change[row + i];
        square += dot(v, v);
    }
    let scale = inverseSqrt(square / f32(WIDTH * 4u) + 1.1920929e-7);
    for (var i = 0u; i < WIDTH; i++) {
        state[row + i] = (state[row + i] + change[row + i]) * scale * factor[i];
    }
}

// Layer norm. `shape.outputs` is the length of a row.
@group(0) @binding(2) var<storage, read_write> values: array<vec4f>;
@group(0) @binding(3) var<storage, read> spread: array<vec4f>;

@compute @workgroup_size(16)
fn normalise(@builtin(global_invocation_id) id: vec3u) {
    if id.x >= shape.rows * batch.x { return; }
    let size = shape.outputs;
    let row = id.x * size;
    var mean = 0.0;
    for (var i = 0u; i < size; i++) { mean += dot(values[row + i], vec4f(1.0)); }
    mean /= f32(size * 4u);
    var variance = 0.0;
    for (var i = 0u; i < size; i++) {
        let v = values[row + i] - mean;
        variance += dot(v, v);
    }
    let scale = inverseSqrt(variance / f32(size * 4u) + 1e-5);
    for (var i = 0u; i < size; i++) {
        values[row + i] = (values[row + i] - mean) * scale * spread[i] + bias[i];
    }
}

// Average over the squares of a position.
@group(0) @binding(1) var<storage, read> squares: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> average: array<vec4f>;

@compute @workgroup_size(16, 4)
fn mean(@builtin(global_invocation_id) id: vec3u) {
    if id.x >= WIDTH || id.y >= batch.x { return; }
    var sum = vec4f();
    for (var square = 0u; square < SQUARES; square++) { sum += squares[(id.y * SQUARES + square) * WIDTH + id.x]; }
    average[id.y * WIDTH + id.x] = sum / f32(SQUARES);
}
