#!/usr/bin/env python3
"""Independent oracle for the story-research queue (plan 47 part 2).

Written only from rule texts:
  - STORY-PLAN v1.12: "Units and order", District units D8/D9, step 1 Claim,
    step 8.5/8.6, Pre-screen runs S1-S2.
  - plan-47-stage4-part2-draft11: section 6 (rules v1.12 does not have),
    section 3 (result/queue object shapes), section 2 H1 (8.5/8.6 field
    updates, "added in own window and zone"), section 9 (scenario table).
  - plan47-part2-a1 amendment1-draft8: rule A/A2 (held ids are never
    prescreen candidates) and the round 2 scope cut (no free text in a story
    assignment while any hold exists).
Never from the database code. Every interpretation the text leaves open is
marked READING.

Python 3 standard library only.
Usage: python3 oracle.py <command> <input.json>   (prints JSON)
Commands: round_count, prescreen_done, choose, apply_story_result, simulate,
          next_unit_from_tab, find_assignment_file
"""

import json
import re
import sys
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

NY = ZoneInfo("America/New_York")

BOX_PREFIXES = ("ST-SQ-", "ST-N-", "ST-S-", "ST-E-", "ST-W-")
DISTRICT_PREFIX = "ST-MN"
REASON_FINISHED = "nothing: queue finished"
REASON_CAP = "nothing: round cap reached, no pages to prepare"
PENDING = "pending hand-read"
MAX_PRESCREEN = 9
NOTES_MAX = 300
EXPIRY = timedelta(minutes=45)          # section 6 rule 2
DECIDE_BEFORE = timedelta(minutes=40)   # section 6 rule 4
DECIDE_AFTER = timedelta(minutes=2)
RUN_BEFORE = timedelta(minutes=2)       # section 6 rule 10
RUN_AFTER = timedelta(minutes=5)


# ---------------------------------------------------------------- helpers

def parse_utc(s):
    """ISO time -> aware UTC datetime. Accepts a leading apostrophe and 'Z'."""
    if isinstance(s, datetime):
        return s.astimezone(timezone.utc)
    s = str(s).strip().lstrip("'")
    if s.endswith("Z"):
        s = s[:-1] + "+00:00"
    d = datetime.fromisoformat(s)
    if d.tzinfo is None:
        d = d.replace(tzinfo=timezone.utc)
    return d.astimezone(timezone.utc)


def fmt_utc(d):
    return d.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def notes_parts(notes):
    """STORIES notes are parts joined with ' | ' (v1.12 'Where everything lives')."""
    return [p.strip() for p in str(notes or "").split("|") if p.strip()]


def is_pending(story):
    return PENDING in notes_parts(story.get("notes"))


def story_num(sid):
    m = re.search(r"\d+", str(sid))
    return int(m.group(0)) if m else 10 ** 9


def added_key(story):
    # READING: `added` (STORIES column T) is a date; compare on its first 10
    # characters (YYYY-MM-DD) after dropping a leading apostrophe. A blank or
    # unreadable date sorts after every real date.
    a = str(story.get("added") or "").strip().lstrip("'")[:10]
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", a):
        return (0, a)
    return (1, "")


def is_box(unit_id):
    return str(unit_id).startswith(BOX_PREFIXES)


def is_district(unit_id):
    return str(unit_id).startswith(DISTRICT_PREFIX)


def district_number(unit_id):
    m = re.match(r"ST-MN(\d+)-", str(unit_id))
    return int(m.group(1)) if m else 10 ** 6


def unit_year(unit_id):
    m = re.search(r"-(\d{4})$", str(unit_id))
    return int(m.group(1)) if m else 0


def evening_date(slot_utc):
    # READING: the texts say "the evening date of this assignment's slot"
    # without a formula; per the task brief, the slot's New York date after
    # subtracting 6 hours (so a slot just after midnight belongs to the
    # evening before). All real slots are 7:15am-11:45pm, so the shift never
    # changes the date for them.
    return (parse_utc(slot_utc).astimezone(NY) - timedelta(hours=6)).date().isoformat()


# ---------------------------------------------------------------- 1. round count

def round_count(runlog):
    """v1.12 step 1: RUNLOG rows whose unit_id starts ST-MN and whose note
    starts 'story-run:'. (S1: rows with unit_id `prescreen` never count; they
    fail the ST-MN test anyway.)"""
    n = 0
    for r in runlog:
        uid = str(r.get("unit_id") or "")
        note = str(r.get("note") or "")
        if uid.startswith(DISTRICT_PREFIX) and note.startswith("story-run:"):
            n += 1
    return n


# ---------------------------------------------------------------- 2. prescreen done

def _done_part(note):
    # End note: `prescreen-run: end done <ids> | skipped <ids>`.
    # READING: ids are taken only from the `done` part: the text after
    # 'prescreen-run: end' up to the first '|'. The S2 regex ST\d{3,4} is
    # applied exactly as written (no extra word boundaries).
    rest = note[len("prescreen-run: end"):]
    return rest.split("|", 1)[0]


def prescreen_done(runlog):
    starts = {str(r.get("run_id") or "") for r in runlog
              if str(r.get("note") or "").startswith("prescreen-run: start")}
    done = set()
    for r in runlog:
        note = str(r.get("note") or "")
        if not note.startswith("prescreen-run: end"):
            continue
        if str(r.get("run_id") or "") not in starts:
            continue
        done.update(re.findall(r"ST\d{3,4}", _done_part(note)))
    return sorted(done, key=lambda s: (story_num(s), s))


# ---------------------------------------------------------------- 3. chooser

def finished_by_skips(prescreen_skips):
    """Section 6 rule 6: skipped on 2 different evening dates."""
    return {sid for sid, dates in (prescreen_skips or {}).items()
            if len(set(dates)) >= 2}


def prescreen_candidates(stories, done=(), skips=None, holds=()):
    """S2 candidates + section 6 rule 6 + amendment rule A2 (held ids never
    candidates). Sorted oldest `added` first, then lowest story_id. Not cut.
    READING: a story row with `live` false (retired by a day edit) is not a
    candidate; rows without the key are live."""
    done = set(done or ())
    gone = finished_by_skips(skips)
    holds = set(holds or ())
    c = [s for s in stories
         if s.get("live", True)
         and is_pending(s)
         and s["story_id"] not in done
         and s["story_id"] not in gone
         and s["story_id"] not in holds]
    c.sort(key=lambda s: (added_key(s), story_num(s["story_id"])))
    return [s["story_id"] for s in c]


def pick_unit(units):
    """v1.12 step 1 unit order. Returns a unit_id or None."""
    box = [u for u in units if is_box(u["unit_id"])]
    for st in ("partial", "open"):
        for u in box:
            if u.get("status") == st:
                return u["unit_id"]
    dist = [(i, u) for i, u in enumerate(units)
            if is_district(u["unit_id"]) and u.get("status") in ("partial", "open")]
    if not dist:
        return None
    # district number, then partial before open, then year. READING: sheet
    # order breaks any remaining tie (two rows with the same id cannot exist).
    dist.sort(key=lambda iu: (district_number(iu[1]["unit_id"]),
                              0 if iu[1]["status"] == "partial" else 1,
                              unit_year(iu[1]["unit_id"]), iu[0]))
    return dist[0][1]["unit_id"]


def _cap_number(cap):
    # D9: P1 written with the digits 0-9 only. READING: in the queue model the
    # cap is a stored setting; an int is accepted, a string must be digits
    # only; anything else is "round cap missing" and is raised as an error
    # (v1.12 stops without claiming; it is not one of the two `nothing` answers).
    if isinstance(cap, bool):
        raise ValueError("round cap missing")
    if isinstance(cap, int):
        return cap
    if isinstance(cap, str) and re.fullmatch(r"[0-9]+", cap):
        return int(cap)
    raise ValueError("round cap missing")


def choose(state):
    units = state.get("units", [])
    uid = pick_unit(units)
    if uid is None:
        return {"kind": "nothing", "reason": REASON_FINISHED}
    if is_box(uid):
        return {"kind": "story", "unit_id": uid}
    cap = _cap_number(state.get("round_cap"))
    if int(state.get("round_count", 0)) < cap:
        return {"kind": "story", "unit_id": uid}
    ids = prescreen_candidates(state.get("stories", []),
                               state.get("prescreen_done", []),
                               state.get("prescreen_skips", {}),
                               state.get("holds", []))
    if not ids:
        return {"kind": "nothing", "reason": REASON_CAP}
    return {"kind": "prescreen", "prescreen_ids": ids[:MAX_PRESCREEN],
            "district_pick": uid}


# ---------------------------------------------------------------- 4. 8.5 / 8.6

def build_notes(blocked_n, left_to_do, reasons):
    """READING (notes layout): `blocked:<n> | left: <left_to_do joined '; ' or
    'none'>`, then each status reason part (`blocked twice`, `runs cap`) as a
    further ` | ` part at the end. The whole is cut to 300 characters (H1
    says "cut to 300"; v1.12 says "under 300"; H1 is followed). To keep a
    reason part from being cut away, only the `left:` text is shortened.
    READING: `left:` holds `left_to_do` only; v1.12 step 5 already adds
    `not reached` targets to "left to do" inside the run."""
    left = "; ".join(str(x) for x in (left_to_do or [])) or "none"
    head = "blocked:%d | left: " % blocked_n
    tail = "".join(" | " + r for r in reasons)
    room = NOTES_MAX - len(head) - len(tail)
    if len(left) > room:
        left = left[:max(room, 0)]
    return (head + left + tail)[:NOTES_MAX]


def apply_story_result(unit, queue_obj, added_in_window, unit_delights):
    """v1.12 8.5/8.6 as H1 restates them, plus section 6 rule 8.

    unit: {unit_id?, status, runs, zero_runs, blocked_n, focus}
    queue_obj: {unit_id, opened, refused, leads_to_skeptics, left_to_do, not_reached}
    added_in_window: rows this run added in the unit's own window and zone
        (box: tier delight; district: delight or `pending hand-read`).
    unit_delights: the unit's recomputed delights count (K) after the run.
    """
    status = unit.get("status")
    runs = int(unit.get("runs") or 0)
    zero = int(unit.get("zero_runs") or 0)
    bn = int(unit.get("blocked_n") or 0)
    focus = str(unit.get("focus") or "")
    uid = str(unit.get("unit_id") or queue_obj.get("unit_id") or "")

    opened = int(queue_obj.get("opened") or 0)
    refused = int(queue_obj.get("refused") or 0)
    leads = int(queue_obj.get("leads_to_skeptics") or 0)
    left = list(queue_obj.get("left_to_do") or [])
    not_reached = list(queue_obj.get("not_reached") or [])

    blocked = refused > opened
    reasons = []
    if blocked:
        bn += 1                     # runs and zero_runs unchanged
    else:
        bn = 0
        runs += 1
        if leads < 6 and (left or not_reached):
            # fewer than 6 leads reached a skeptic: zero_runs unchanged ...
            # READING: ... except the one case the text names: a district run
            # that wrote a pending row in its own window and zone sets 0. A
            # box run with < 6 leads keeps zero_runs even if it added a delight
            # (the text names only the district case).
            if is_district(uid) and added_in_window > 0:
                zero = 0
        else:
            zero = zero + 1 if added_in_window == 0 else 0

    can_change = status in ("open", "partial")      # section 6 rule 8
    new_status = status
    if can_change:
        if bn >= 2:
            new_status = "stopped"
            reasons.append("blocked twice")         # wins over 8.6
        else:
            # READING: a blocked run below blocked:2 still gets the 8.6
            # done/partial test (its runs and zero_runs are unchanged, so only
            # the delights count can close it); an open unit becomes partial.
            delights_close = unit_delights >= 8 and not focus.startswith("reopened:")
            if delights_close or zero >= 2 or runs >= 6:
                new_status = "done"
                if runs >= 6:
                    reasons.append("runs cap")
            else:
                new_status = "partial"
    # READING: when the status may not change (rule 8), no reason part is
    # written; the counts, attempts and the blocked/left notes still update.
    return {"status": new_status, "runs": runs, "zero_runs": zero,
            "blocked_n": bn, "attempts": 0,
            "notes": build_notes(bn, left, reasons)}


# ---------------------------------------------------------------- assignment helpers

def left_part(notes):
    """Amendment A3 definition: `left_to_do` = the notes' `left:` part, cut to
    300 characters. READING: the part starting `left:` (after splitting on
    ' | '), with the prefix and one space removed."""
    for p in notes_parts(notes):
        if p.startswith("left:"):
            return p[len("left:"):].strip()[:NOTES_MAX]
    return ""


def find_assignment_file(assignments, run_start, now=None):
    """v2.0 step 0 (section 5): the file whose slot_utc is between start - 5
    min and start + 2 min and whose expires_utc is later than now."""
    st = parse_utc(run_start)
    now = parse_utc(now) if now else st
    hits = [a for a in assignments
            if st - RUN_AFTER <= parse_utc(a["slot"]) <= st + RUN_BEFORE
            and parse_utc(a["expires"]) > now]
    return hits[0]["id"] if len(hits) == 1 else (None if not hits else [a["id"] for a in hits])


# ---------------------------------------------------------------- 5. simulate

class Sim:
    def __init__(self, sc):
        self.units = []
        for u in sc.get("units", []):
            d = {"runs": 0, "zero_runs": 0, "attempts": 0, "blocked_n": 0,
                 "notes": "", "focus": ""}
            d.update(u)
            self.units.append(d)
        self.by_id = {u["unit_id"]: u for u in self.units}
        self.round_count = int(sc.get("round_count", 0))
        self.round_cap = sc.get("round_cap")
        self.stories = [dict(s) for s in sc.get("stories", [])]
        self.done = set(sc.get("prescreen_done", []))
        self.skips = {k: set(v) for k, v in (sc.get("prescreen_skips") or {}).items()}
        self.holds = set(sc.get("holds", []))
        self.slots = sorted(parse_utc(s) for s in sc.get("slots", []))
        self.paused = bool(sc.get("paused", False))
        self.result_waiting = False
        self.assignments = []
        self.slot_log = {}
        self.results = []
        self.calls = []
        self.now = None

    # -- state for the chooser
    def chooser_state(self):
        return {"units": self.units, "round_count": self.round_count,
                "round_cap": self.round_cap, "stories": self.stories,
                "prescreen_done": sorted(self.done),
                "prescreen_skips": {k: sorted(v) for k, v in self.skips.items()},
                "holds": sorted(self.holds)}

    def idle(self):
        # draft 11 section 2: idle = the chooser, run as if a slot were due
        # now, gives one of the two `nothing` answers.
        return choose(self.chooser_state())["kind"] == "nothing"

    def open_assignment(self):
        for a in self.assignments:
            if a["state"] == "open":
                return a
        return None

    def expire(self, t):
        # READING: expiry is lazy: it happens at a queue call (or is seen by
        # the hook for the superseded test), never by itself; S3 expects A5
        # still `open` at 6:30am with no call after it.
        for a in self.assignments:
            if a["state"] == "open" and t >= parse_utc(a["expires"]):
                a["state"] = "expired"

    def call(self, t, ev):
        self.expire(t)
        a = self.open_assignment()
        if a:
            return self._answer(t, "open", a["id"])
        if self.paused:
            return self._answer(t, "paused")
        due = [s for s in self.slots
               if fmt_utc(s) not in self.slot_log
               and s - DECIDE_BEFORE <= t <= s + DECIDE_AFTER]
        if not due:
            return self._answer(t, "none")
        s = due[0]
        if self.result_waiting:
            # rule 3, second sentence: no slot decided while a result waits
            return self._answer(t, "result wait")
        if ev.get("copy_fresh", True) is False:
            return self._answer(t, "wait")
        pick = choose(self.chooser_state())
        key = fmt_utc(s)
        if pick["kind"] == "nothing":
            self.slot_log[key] = pick["reason"]
            return self._answer(t, pick["reason"])
        aid = "A%d" % (len(self.assignments) + 1)
        a = {"id": aid, "kind": pick["kind"], "slot": key,
             "made": fmt_utc(t), "expires": fmt_utc(s + EXPIRY), "state": "open"}
        if pick["kind"] == "story":
            u = self.by_id[pick["unit_id"]]
            a["unit_id"] = u["unit_id"]
            # Amendment round 2 scope cut: while any hold exists, no free text.
            if self.holds:
                a["left_to_do"], a["focus"] = "", ""
            else:
                a["left_to_do"], a["focus"] = left_part(u.get("notes")), u.get("focus", "")
        else:
            a["prescreen_ids"] = pick["prescreen_ids"]
            a["district_pick"] = pick["district_pick"]
        self.assignments.append(a)
        self.slot_log[key] = aid
        return self._answer(t, "assigned", aid)

    def _answer(self, t, answer, aid=None):
        rec = {"t": fmt_utc(t), "answer": answer, "idle": self.idle()}
        if aid:
            rec["assignment_id"] = aid
        self.calls.append(rec)
        return rec

    def result(self, t, ev):
        aid = ev.get("assignment_id")
        out = {"t": fmt_utc(t), "assignment_id": aid}
        a = next((x for x in self.assignments if x["id"] == aid), None)

        def stop(reason):
            out["outcome"] = "STOPPED: " + reason
            self.results.append(out)
            return out

        if a is None:
            return stop("unknown assignment")
        if a["state"] in ("done", "cancelled"):
            return stop("assignment " + a["state"])
        if ev.get("kind") != a["kind"]:
            return stop("kind differs")
        q = ev.get("queue") or {}
        if a["kind"] == "story" and q.get("unit_id") != a["unit_id"]:
            return stop("unit differs")
        slot = parse_utc(a["slot"])
        rs = parse_utc(ev["run_start"])
        if not (slot - RUN_BEFORE <= rs <= slot + RUN_AFTER):     # rule 10
            return stop("run_id time outside the run window")
        if a["kind"] == "prescreen":
            d, sk = set(q.get("done", [])), set(q.get("skipped", []))
            if not (d | sk) <= set(a["prescreen_ids"]) or d & sk:
                return stop("queue object fails its shape")
        expired = a["state"] == "expired" or t >= parse_utc(a["expires"])
        if expired:
            newer = [x for x in self.assignments
                     if int(x["id"][1:]) > int(a["id"][1:])
                     and x["state"] != "cancelled"
                     and x["kind"] == a["kind"]
                     and (a["kind"] == "prescreen" or x.get("unit_id") == a.get("unit_id"))]
            if newer:
                return stop("superseded")                          # rule 3
        # apply whole
        if a["kind"] == "story":
            u = self.by_id[a["unit_id"]]
            new = apply_story_result(u, q, int(ev.get("added_in_window", 0)),
                                     int(ev.get("unit_delights", 0)))
            out["old"] = {k: u.get(k) for k in new}
            u.update(new)
            out["new"] = new
            for s in ev.get("new_stories", []):
                self.stories.append(dict(s))
            if is_district(a["unit_id"]):
                self.round_count += 1                              # rule 9
        else:
            ev_date = evening_date(a["slot"])
            for sid in q.get("done", []):
                self.done.add(sid)
            for sid in q.get("skipped", []):
                self.skips.setdefault(sid, set()).add(ev_date)
        a["state"] = "done"
        out["outcome"] = "applied"
        self.results.append(out)
        return out

    def pause(self, t):
        self.paused = True
        # rule 7: cancel an open assignment whose slot has not started
        for a in self.assignments:
            if a["state"] == "open" and parse_utc(a["slot"]) > t:
                a["state"] = "cancelled"

    def dead_lines(self, now):
        """Alarm line 1 shape (section 2 H2): not cancelled, expires passed,
        no result; k counted back over the same work, cancelled ones skipped."""
        lines = []
        for i, a in enumerate(self.assignments):
            if a["state"] in ("cancelled", "done") or parse_utc(a["expires"]) > now:
                continue
            k = 0
            for b in reversed(self.assignments[:i + 1]):
                same = (b["kind"] == a["kind"] and
                        (a["kind"] == "prescreen" or b.get("unit_id") == a.get("unit_id")))
                if not same or b["state"] == "cancelled":
                    continue
                if b["state"] != "done" and parse_utc(b["expires"]) <= now:
                    k += 1
                else:
                    break
            lines.append({"id": a["id"],
                          "work": a.get("unit_id") or "prescreen", "k": k})
        return lines

    def run(self, events):
        for ev in sorted(events, key=lambda e: parse_utc(e["t"])):
            t = parse_utc(ev["t"])
            self.now = t
            typ = ev["type"]
            if typ == "call":
                self.call(t, ev)
            elif typ == "result":
                self.result(t, ev)
            elif typ == "pause":
                self.pause(t)
            elif typ == "unpause":
                self.paused = False
            elif typ == "set":
                self.by_id[ev["unit_id"]][ev["col"]] = ev["value"]
            elif typ == "cap":
                self.round_cap = ev["value"]
            elif typ == "result_waiting":
                self.result_waiting = bool(ev.get("on", True))
            else:
                raise ValueError("unknown event type " + typ)

    def output(self, now=None):
        now = parse_utc(now) if now else (self.now or datetime.now(timezone.utc))
        slot_log = {fmt_utc(s): self.slot_log.get(fmt_utc(s), "undecided")
                    for s in self.slots}
        return {"assignments": self.assignments,
                "units": {u["unit_id"]: u for u in self.units},
                "round_count": self.round_count,
                "round_cap": self.round_cap,
                "paused": self.paused,
                "prescreen_done": sorted(self.done, key=story_num),
                "prescreen_skips": {k: sorted(v) for k, v in sorted(self.skips.items())},
                "slot_log": slot_log,
                "results": self.results,
                "calls": self.calls,
                "idle": self.idle(),
                "dead": self.dead_lines(now)}


def simulate(scenario):
    """scenario: {start: {...choose state, units with full fields, slots,
    paused}, events: [...], now?: time for the dead-assignment lines}.
    The start keys may also sit at the top level."""
    start = dict(scenario.get("start", {}))
    for k in ("units", "round_count", "round_cap", "stories", "prescreen_done",
              "prescreen_skips", "holds", "slots", "paused"):
        if k in scenario and k not in start:
            start[k] = scenario[k]
    sim = Sim(start)
    sim.run(scenario.get("events", []))
    return sim.output(scenario.get("now"))


# ---------------------------------------------------------------- 6. way-back check

TAB_COLS = ["unit_id", "zone", "year", "status", "runs", "zero_runs", "attempts",
            "run_id", "claimed_at_utc", "finished_at_utc", "delights", "records",
            "notes", "focus", "before_focus"]


def next_unit_from_tab(story_queue_rows, runlog, stories, p1, holds=None):
    """v1.12 step 1 on a STORY_QUEUE tab (header row then unit rows) with
    RUNLOG and STORIES. Returns {next, round_count, prescreen_set}.
    READING: column names come from the header row when it has them, else
    the fixed v1.12 order. v1.12 has no holds or skip rule; `holds` is
    optional and empty by default. prescreen_set is the full S2 candidate
    list (not cut to 9); `next` carries the first 9 when it is a prescreen.
    The 71-row count check is not made (amendment B: read open-ended)."""
    header = [str(h).strip() for h in story_queue_rows[0]] if story_queue_rows else []
    cols = header if "unit_id" in header and "status" in header else TAB_COLS
    units, errors = [], []
    for row in story_queue_rows[1:]:
        cells = list(row) + [""] * (len(cols) - len(row))
        d = {c: str(cells[i]).strip() for i, c in enumerate(cols)}
        if not d.get("unit_id"):
            continue
        if d.get("status") == "claimed":
            errors.append("claimed row %s: outside this check" % d["unit_id"])
        units.append(d)
    rc = round_count(runlog)
    done = prescreen_done(runlog)
    pset = prescreen_candidates(stories, done, {}, holds or ())
    out = {"round_count": rc, "prescreen_set": pset, "prescreen_done": done}
    if errors:
        out["error"] = "; ".join(errors)
        out["next"] = None
        return out
    p1s = str(p1 if p1 is not None else "")
    state = {"units": units, "round_count": rc, "stories": stories,
             "prescreen_done": done, "prescreen_skips": {}, "holds": holds or []}
    # The cap matters only for a district pick (v1.12 step 1).
    uid = pick_unit(units)
    if uid is not None and is_district(uid) and not re.fullmatch(r"[0-9]+", p1s):
        out["error"] = "round cap missing"
        out["next"] = None
        return out
    state["round_cap"] = int(p1s) if re.fullmatch(r"[0-9]+", p1s) else 0
    out["next"] = choose(state)
    return out


# ---------------------------------------------------------------- CLI

def main(argv):
    if len(argv) != 3:
        print(__doc__)
        return 2
    cmd, path = argv[1], argv[2]
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    if cmd == "round_count":
        res = round_count(data)
    elif cmd == "prescreen_done":
        res = prescreen_done(data)
    elif cmd == "choose":
        res = choose(data)
    elif cmd == "apply_story_result":
        res = apply_story_result(data["unit"], data["queue"],
                                 int(data.get("added_in_window", 0)),
                                 int(data.get("unit_delights", 0)))
    elif cmd == "simulate":
        res = simulate(data)
    elif cmd == "next_unit_from_tab":
        res = next_unit_from_tab(data["story_queue_rows"], data["runlog"],
                                 data["stories"], data.get("p1"), data.get("holds"))
    elif cmd == "find_assignment_file":
        res = find_assignment_file(data["assignments"], data["run_start"], data.get("now"))
    else:
        print("unknown command " + cmd, file=sys.stderr)
        return 2
    print(json.dumps(res, indent=2, sort_keys=True))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
