"""Runs the original model code and writes its raw results for a few positions.

usage: PYTHONPATH=path/to/maia3 python3 make_reference.py FOLDER_WITH_NETWORKS reference.json
"""

import json
import sys
import time
from collections import deque
from types import SimpleNamespace

import chess
import torch
from maia3.dataset import get_historical_tokens, get_legal_moves_mask, tokenize_board
from maia3.model_registry import BASE_SIZE_CONFIG, MODEL_SPECS
from maia3.models import MAIA3Model
from maia3.utils import get_all_possible_moves, mirror_move

CASES = [
    (None, "", 1500, 1500),
    (None, "e2e4", 600, 600),
    (None, "e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1 f8e7 f1e1 b7b5", 2600, 2600),
    (None, "d2d4 d7d5 c2c4 e7e6 b1c3 g8f6 c1g5 f8e7 e2e3", 1100, 2200),
    (None, "e2e4 a7a6 e4e5 d7d5", 1900, 1300),
    ("8/P6k/8/8/8/8/8/K7 w - - 0 1", "", 1000, 1000),
    ("4k3/8/8/8/8/8/1p5K/R1N5 b - - 0 1", "", 2000, 1700),
    ("r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5Q2/PPPP1PPP/RNB1K1NR b KQkq - 3 3", "g8h6 d2d3 h6g4", 800, 2400),
]
torch.set_grad_enabled(False)
names = {m: i for i, m in enumerate(get_all_possible_moves())}
out = {}
for spec in MODEL_SPECS:
    size = spec.name.removeprefix("maia3-")
    if size not in ("5m", "23m", "79m"):
        continue
    cfg = SimpleNamespace(**{**BASE_SIZE_CONFIG, **spec.config})
    model = MAIA3Model(cfg)
    state = torch.load(f"{sys.argv[1]}/maia3-{size}.pt", map_location="cpu", weights_only=True)
    print(size, model.load_state_dict({k.replace("smolgen", "gab"): v for k, v in state.items()}, strict=False))
    model.eval()
    rows = []
    for start, moves, own, other in CASES:
        board = chess.Board(start) if start else chess.Board()
        history = deque([tokenize_board(board)], maxlen=8)
        for m in moves.split():
            board.push_uci(m)
            history.append(tokenize_board(board))
        tokens = get_historical_tokens(history, cfg, 0.0, 0.0, 0.0, 0.0).unsqueeze(0)
        begin = time.time()
        policy, value, _ = model(tokens, torch.tensor([own]), torch.tensor([other]))
        took = time.time() - begin
        assert int(get_legal_moves_mask(board, names).sum()) == board.legal_moves.count()
        logits = {}
        for m in sorted(m.uci() for m in board.legal_moves):
            logits[m] = round(policy[0, names[m if board.turn else mirror_move(m)]].item(), 5)
        rows.append({"start": start, "moves": moves.split(), "own": own, "other": other, "logits": logits, "value": [round(v, 5) for v in value[0].tolist()]})
        print(size, f"{took * 1000:.0f} ms", max(logits, key=logits.get), value[0].softmax(0).tolist())
    out[size] = rows
json.dump(out, open(sys.argv[2], "w"), separators=(",", ":"))
