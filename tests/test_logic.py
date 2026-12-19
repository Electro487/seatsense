"""Checks for the seat logic that need no camera and no model: matching people to
seats, the timing of seat states, and the small tracker.

Run:  venv\\Scripts\\python.exe tests\\test_logic.py
"""
from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import numpy as np  # noqa: E402

from detection.assign import assign_people, blocked_seats  # noqa: E402
from detection.engine import Person  # noqa: E402
from detection.layout import load_calibration  # noqa: E402
from detection.state import OCCUPIED, VACANT, SeatStates  # noqa: E402
from detection.tracker import Tracker  # noqa: E402

W, H = 1448, 1086


def seats():
    return load_calibration(ROOT / "config" / "calibration.ai_test.json").seats(W, H)


def by_id():
    return {s.id: s for s in seats()}


def person_at(seat, dx=0.0, dy=0.0, width=0.55, below=-0.2):
    """A fake seated person: shoulders at the seat anchor (+ offset in seat widths)."""
    cx, cy = seat.anchor[0] + dx * seat.scale, seat.anchor[1] + dy * seat.scale
    half = width * seat.scale / 2
    k = np.zeros((17, 3), dtype=np.float32)
    k[5] = [cx + half, cy, 0.95]
    k[6] = [cx - half, cy, 0.95]
    k[0] = [cx, cy - 0.3 * seat.scale, 0.9]
    bottom = float(seat.cell[2:, 1].mean()) + below * seat.scale
    box = np.array([cx - 0.6 * seat.scale, cy - 0.5 * seat.scale, cx + 0.6 * seat.scale, bottom], dtype=np.float32)
    return Person(box, 0.9, k)


# ----------------------------------------------------------------------------- people -> seats
def test_everyone_gets_their_own_seat():
    all_seats = [s for s in seats() if s.visible]
    rng = np.random.default_rng(3)
    people = [person_at(s, *rng.uniform(-0.25, 0.25, 2)) for s in all_seats]
    infos = assign_people(people, seats())
    assert [i.seat for i in infos] == [s.id for s in all_seats]


def test_two_people_leaning_to_one_seat_take_two_seats():
    s = by_id()
    a = person_at(s["L2-2"], dx=+0.10)
    b = person_at(s["L2-3"], dx=-0.55)       # sits on L2-3 but leans far towards L2-2
    infos = assign_people([a, b], seats())
    assert {infos[0].seat, infos[1].seat} == {"L2-2", "L2-3"}, [i.seat for i in infos]


def test_person_in_the_aisle_matches_nothing():
    s = by_id()
    mid = (s["L2-4"].anchor + s["R2-1"].anchor) / 2
    p = person_at(s["L2-4"])
    shift = mid - s["L2-4"].anchor
    p.kpts[:, :2] += shift
    p.box[[0, 2]] += shift[0]
    infos = assign_people([p], seats())
    assert infos[0].seat is None and infos[0].reject == "no_seat_near", infos[0]


def test_too_big_or_standing_people_are_not_seated():
    s = by_id()
    big = person_at(s["R3-2"], width=1.6)            # someone near the camera lining up with a back seat
    standing = person_at(s["R3-2"], below=+3.0)      # box reaches the floor far below that desk
    for p, why in ((big, "too_big"), (standing, "standing")):
        info = assign_people([p], seats())[0]
        assert info.seat is None and info.reject == why, info


def test_seat_outside_the_picture_is_never_used():
    s = by_id()
    assert not s["R1-4"].visible
    info = assign_people([person_at(s["R1-4"])], seats())[0]
    assert info.seat != "R1-4"


def test_seat_hidden_behind_a_standing_person_is_unknown_not_empty():
    s = by_id()
    stander = person_at(s["L3-2"], below=+3.0)       # stands in front, covering L3-2's anchor
    stander.box[1] = s["L3-2"].anchor[1] - 0.6 * s["L3-2"].scale
    infos = assign_people([stander], seats())
    assert infos[0].seat is None
    assert "L3-2" in blocked_seats([stander], infos, seats())
    assert "R1-1" not in blocked_seats([stander], infos, seats())


def test_moving_person_is_flagged():
    s = by_id()
    infos = assign_people([person_at(s["L1-1"])], seats(), speeds=[1.2], tracks=[7])
    assert infos[0].seat == "L1-1" and infos[0].moving and infos[0].track == 7


# ----------------------------------------------------------------------------- timing
def run(states, seat, t0, t1, seen, fps=10.0, other=None):
    """Feed observations for one seat from t0 to t1. Returns [(t, state)] changes for that seat."""
    out, n = [], int(round((t1 - t0) * fps))
    for i in range(n):
        t = t0 + i / fps
        present = {seat: seen(t) if callable(seen) else seen}
        present.update(other or {})
        for sid, new in states.update(t, present):
            if sid == seat:
                out.append((round(t, 2), new))
    return out


def test_sitting_down_takes_occupy_after_seconds():
    st = SeatStates(["L1-1"], {"L1-1": 1})
    ch = run(st, "L1-1", 0, 5, True)
    assert len(ch) == 1 and ch[0][1] == OCCUPIED and 1.9 <= ch[0][0] <= 2.2, ch


def test_leaving_takes_vacate_after_and_back_rows_longer():
    st = SeatStates(["L1-1", "L4-1"], {"L1-1": 1, "L4-1": 4})
    run(st, "L1-1", 0, 3, True, other={"L4-1": True})
    assert st.states == {"L1-1": OCCUPIED, "L4-1": OCCUPIED}
    front = run(st, "L1-1", 3, 12, False, other={"L4-1": False})
    assert front == [(7.0, VACANT)] or 6.9 <= front[0][0] <= 7.2, front
    assert st.changed_at["L4-1"] > st.changed_at["L1-1"] + 1.0   # row 4: 4.0 + 3 x 0.5 = 5.5 s


def test_walker_passing_by_never_flips_a_seat():
    st = SeatStates(["R3-1"], {"R3-1": 3})
    ch = run(st, "R3-1", 0, 20, lambda t: 5.0 <= t < 6.0 or 11.0 <= t < 12.2)
    assert ch == [], ch


def test_flickering_detection_still_becomes_occupied_and_stays():
    st = SeatStates(["L4-2"], {"L4-2": 4})
    seen = lambda t: int(round(t * 10)) % 10 < 7        # seen in 7 of every 10 frames
    ch = run(st, "L4-2", 0, 60, seen)
    assert ch and ch[0][1] == OCCUPIED and len(ch) == 1, ch


def test_blocked_view_holds_the_state():
    st = SeatStates(["L2-2"], {"L2-2": 2})
    run(st, "L2-2", 0, 3, True)
    assert run(st, "L2-2", 3, 30, None) == []            # somebody stands in front for 27 s
    assert st.states["L2-2"] == OCCUPIED


def test_stalled_stream_does_not_count_as_a_long_look():
    st = SeatStates(["L1-1"], {"L1-1": 1})
    assert st.update(0.0, {"L1-1": True}) == []
    assert st.update(30.0, {"L1-1": True}) == []          # one frame after a 30 s gap
    assert st.states["L1-1"] == VACANT


def test_still_picture_is_taken_at_face_value():
    st = SeatStates(["A", "B", "C"])
    assert st.settle({"A": True, "B": False, "C": None}) == {"A": OCCUPIED, "B": VACANT, "C": VACANT}
    assert st.settle({"A": False, "B": False, "C": True}) == {"A": VACANT, "B": VACANT, "C": OCCUPIED}


# ----------------------------------------------------------------------------- tracker
def test_tracker_speed():
    tr = Tracker()
    for i in range(20):
        t = i * 0.1
        ids, speeds = tr.update([(100.0, 100.0), (300.0 + 100.0 * t, 200.0)], [100.0, 100.0], t)
    assert ids[0] != ids[1]
    assert speeds[0] < 0.01 and 0.8 < speeds[1] < 1.1, speeds
    first = ids
    ids, _ = tr.update([(300.0 + 100.0 * 2.0, 200.0), (100.0, 100.0)], [100.0, 100.0], 2.0)   # order swapped
    assert ids == [first[1], first[0]]


def main():
    tests = [(n, f) for n, f in globals().items() if n.startswith("test_") and callable(f)]
    failed = 0
    for name, fn in tests:
        try:
            fn()
            print(f"PASS {name}")
        except Exception as e:
            failed += 1
            print(f"FAIL {name}: {type(e).__name__}: {e}")
    print(f"{len(tests) - failed}/{len(tests)} passed")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
