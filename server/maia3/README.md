# maia3-uci

Runs the [Maia-3](https://github.com/CSSLab/maia3) networks of the Computational Social Science Lab, University of
Toronto, as a UCI engine: `maia3-uci NETWORK.pt`. It predicts which move a person of a given rating would play. Lucena
Studio starts it as a separate program.

**Licence:** AGPL-3.0, unlike the rest of the repository, because the network is rebuilt after `maia3/models.py`,
`dataset.py`, `utils.py` and `uci.py` of the original (commit `1e13597c42d4858b7cfd7cfdae01e297263364b2`). See
[LICENSE](LICENSE). The networks are not part of the repository.

- `checkpoint.rs` reads the published PyTorch files. It knows only the few pickle instructions that describe a table of
  tensors and never executes anything from the file.
- `matrix.rs` and `network.rs` do the computing on the processor.
- `gpu.rs` and `network.wgsl` do the same on the graphics processor (Metal, Vulkan), for up to 16 positions at once,
  with [wgpu](https://github.com/gfx-rs/wgpu). When the network is loaded, both compute the first position. The graphics
  processor is used only if it gets the same numbers and is clearly faster with four at once; if it fails later, the processor goes on.
  `MAIA3_DEVICE=cpu` switches it off, messages about it go to standard error.
- `position.rs` turns a game into the input of the network, with the last eight positions from the `moves` of UCI.

| Option | Meaning |
| ------ | ------- |
| `Elo`, `SelfElo`, `OppoElo` | rating of both players, the side to move, its opponent (Lichess blitz; trained from about 600 to 2600) |
| `Levels` | ratings that will be asked for one after the other; they are evaluated together |

Questions may be sent before earlier ones are answered. What is waiting is computed together, and the answers keep the
order of the questions. On an Apple M4 a position takes (milliseconds):

| Network | Processor, one core | Graphics, alone | Graphics, 8 waiting |
| ------- | ------------------- | --------------- | ------------------- |
| 79M | 91 | 19 | 12 |
| 23M | 24 | 10 | 4 |
| 5M | 7 | 4 | 1 |

`tests/reference.json` holds results of the original code for eight positions and all three networks, written by
`tests/make_reference.py` with PyTorch 2.15. The test compares every legal move and allows a difference of 0.0005; it
runs when `LUCENA_TEST_MAIA3` names the folder with the networks, as in `nix build .#maia3`:

```sh
LUCENA_TEST_MAIA3=/path/to/networks cargo test --release -p maia3-uci
```
