"""Seat states over time: VACANT, OCCUPIED.

Per seat there is one "bucket" fed by whether a person is seen there. Each processed
frame pours in (seen) or drains (not seen); a frame where the seat's view is blocked
changes nothing. The bucket has to fill completely to switch on and empty completely
to switch off, so short glitches in either direction never flip a seat:

    person seen for   occupy_after_s  in a row  ->  OCCUPIED
    nobody seen for   vacate_after_s  in a row  ->  no longer OCCUPIED

Everything is in seconds, not frames, so it behaves the same at 5 fps and at 30 fps.
"""
from __future__ import annotations

VACANT, OCCUPIED = "VACANT", "OCCUPIED"
STATE_CODE = {VACANT: 0, OCCUPIED: 1}
CODE_STATE = {v: k for k, v in STATE_CODE.items()}

DEFAULTS = {
    "occupy_after_s": 2.0,
    "vacate_after_s": 4.0,
    "vacate_extra_per_row_s": 0.5,   # back rows are missed more often: give them longer
    "max_dt_s": 0.5,                 # a stalled stream must not count as a long observation
}


class _Bucket:
    __slots__ = ("level", "on", "t")

    def __init__(self):
        self.level, self.on, self.t = 0.0, False, None

    def feed(self, t: float, seen, rise_s: float, fall_s: float, max_dt: float) -> None:
        dt = 0.0 if self.t is None else max(0.0, min(max_dt, t - self.t))
        self.t = t
        if seen is None:           # view blocked: keep what we believed
            return
        if seen:
            self.level = min(1.0, self.level + (dt / rise_s if rise_s > 0 else 1.0))
            if self.level >= 1.0:
                self.on = True
        else:
            self.level = max(0.0, self.level - (dt / fall_s if fall_s > 0 else 1.0))
            if self.level <= 0.0:
                self.on = False


class SeatStates:
    def __init__(self, seat_ids: list[str], rows: dict | None = None, cfg: dict | None = None):
        self.cfg = {**DEFAULTS, **(cfg or {})}
        self.seat_ids = list(seat_ids)
        self.rows = rows or {}
        self.person = {s: _Bucket() for s in self.seat_ids}
        self.states = {s: VACANT for s in self.seat_ids}
        self.changed_at = {s: None for s in self.seat_ids}

    def _state(self, sid: str) -> str:
        return OCCUPIED if self.person[sid].on else VACANT

    def update(self, t: float, present: dict) -> list:
        """Feed one frame.

        present: {seat_id: True / False / None(blocked)} for every seat.
        Returns the list of changes [(seat_id, new_state), ...].
        """
        c = self.cfg
        changes = []
        for sid in self.seat_ids:
            vacate = c["vacate_after_s"] + c["vacate_extra_per_row_s"] * max(0, self.rows.get(sid, 1) - 1)
            self.person[sid].feed(t, present.get(sid, False), c["occupy_after_s"], vacate, c["max_dt_s"])
            new = self._state(sid)
            if new != self.states[sid]:
                self.states[sid] = new
                self.changed_at[sid] = t
                changes.append((sid, new))
        return changes

    def settle(self, present: dict) -> dict:
        """One still picture: take what is seen as the state, no waiting."""
        for sid in self.seat_ids:
            p = self.person[sid]
            seen = bool(present.get(sid, False))   # blocked counts as not seen: a still has no history
            p.on, p.level = seen, 1.0 if seen else 0.0
            self.states[sid] = self._state(sid)
        return dict(self.states)

    def snapshot(self) -> dict:
        return dict(self.states)

    def codes(self) -> dict:
        return {s: STATE_CODE[v] for s, v in self.states.items()}
