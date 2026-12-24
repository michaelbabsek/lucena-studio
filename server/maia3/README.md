# maia3-uci

Runs the [Maia-3](https://github.com/CSSLab/maia3) networks of the Computational Social Science Lab, University of
Toronto, as a UCI engine: `maia3-uci NETWORK.pt`. It predicts which move a person of a given rating would play. Lucena
Trainer starts it as a separate program.

**Licence:** AGPL-3.0, unlike the rest of the repository, because the network is rebuilt after `maia3/models.py`,
`dataset.py`, `utils.py` and `uci.py` of the original (commit `1e13597c42d4858b7cfd7cfdae01e297263364b2`). See
[LICENSE](LICENSE). The networks are not part of the repository.

- `checkpoint.rs` reads the published PyTorch files. It knows only the few pickle instructions that describe a table of
  tensors and never executes anything from the file.
- `matrix.rs` and `network.rs` do the computing, on the processor and without further libraries.
- `position.rs` turns a game into the input of the network, with the last eight positions from the `moves` of UCI.

| Option | Meaning |
| ------ | ------- |
| `Elo`, `SelfElo`, `OppoElo` | rating of both players, the side to move, its opponent (Lichess blitz; trained from about 600 to 2600) |
| `Levels` | ratings that will be asked for one after the other; they are evaluated together |

`tests/reference.json` holds results of the original code for eight positions and all three networks, written by
`tests/make_reference.py` with PyTorch 2.15. The test compares every legal move and allows a difference of 0.0005; it
runs when `LUCENA_TEST_MAIA3` names the folder with the networks, as in `nix build .#maia3`:

```sh
LUCENA_TEST_MAIA3=/path/to/networks cargo test --release -p maia3-uci
```
