"""Bộ đếm Python ở máy chủ phải cho cùng kết quả với bộ đếm TypeScript trên điện thoại."""
import json
from pathlib import Path

from app.engine import HoldEngine, make_engine

ROOT = Path(__file__).resolve().parents[2]
DATA = json.loads((Path(__file__).parent / "fixtures" / "engine_parity.json").read_text())
CRIT = json.loads((ROOT / "criteria" / "defaults.json").read_text(encoding="utf-8"))


def test_engine_parity():
    for case in DATA:
        eng = make_engine(CRIT[case["exercise"]])
        reps = []
        for t, P in case["frames"]:
            out = eng.step(P, t)
            if out.get("rep"):
                reps.append(out["rep"])
        if isinstance(eng, HoldEngine):
            eng.close(case["frames"][-1][0])
            got = eng.segment_dicts()
        else:
            got = reps
        assert got == case["expected"], case["name"]
