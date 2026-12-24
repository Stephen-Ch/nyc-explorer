"""Tests for oracle.py, written from the rule texts (STORY-PLAN v1.12, plan 47
part 2 draft 11 sections 6 and 9, amendment 1 draft 8 rule A and round 2 cut).
Run: python3 -m unittest /tmp/nyc/tools/queue/test_oracle.py -v
"""
import copy
import os
import sys
import unittest
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import oracle as O  # noqa: E402

NY = ZoneInfo("America/New_York")


def ny(day, hh, mm):
    """New York wall time on 2026-12-<day> -> UTC ISO string."""
    return O.fmt_utc(datetime(2026, 12, day, hh, mm, tzinfo=NY))


def shift(iso, minutes):
    return O.fmt_utc(O.parse_utc(iso) + timedelta(minutes=minutes))


PENDING_IDS = ["ST943", "ST945", "ST947", "ST949", "ST950", "ST951", "ST952",
               "ST953", "ST955", "ST956", "ST958", "ST959", "ST962"]
SLOTS_10 = [ny(10, 19, 45), ny(10, 20, 45), ny(10, 21, 45), ny(10, 22, 45), ny(10, 23, 45)]
SLOTS_11 = [ny(11, 19, 45), ny(11, 20, 45), ny(11, 21, 45), ny(11, 22, 45), ny(11, 23, 45)]
UNIT = "ST-MN12-1852"


def box_units():
    out = []
    for z in ("SQ", "N", "S", "W", "E"):
        for y in (1852, 1877, 1902, 1927, 1952, 1977, 2002):
            out.append({"unit_id": "ST-%s-%d" % (z, y), "status": "done", "runs": 2,
                        "zero_runs": 2, "attempts": 0, "blocked_n": 0,
                        "notes": "blocked:0 | left: none", "focus": ""})
    return out


def district_units():
    def u(uid, st, runs=0):
        return {"unit_id": uid, "status": st, "runs": runs, "zero_runs": 0,
                "attempts": 0, "blocked_n": 0, "notes": "blocked:0 | left: x", "focus": ""}
    return [u("ST-MN03-1852", "wait-places"), u("ST-MN06-1852", "wait-paywall"),
            u("ST-MN07-1877", "stopped", 3), u("ST-MN12-1852", "partial", 2),
            u("ST-MN12-1902", "open"), u("ST-MN14-1877", "open")]


def stories():
    return [{"story_id": s, "notes": "lead x-L1 | pending hand-read", "added": "2026-12-01",
             "zone": "MN12", "tier": "record"} for s in PENDING_IDS] + [
        {"story_id": "ST900", "notes": "lead y", "added": "2026-11-01", "tier": "delight"}]


def start(**kw):
    s = {"units": box_units() + district_units(), "round_count": 80, "round_cap": 88,
         "stories": stories(), "prescreen_done": [], "prescreen_skips": {}, "holds": [],
         "slots": SLOTS_10, "paused": False}
    s.update(kw)
    return s


def call(t, **kw):
    e = {"t": t, "type": "call"}
    e.update(kw)
    return e


def story_result(aid, t, run_start, added=0, delights=0, leads=3,
                 left=("place a",), opened=3, refused=0, unit=UNIT, new=()):
    return {"t": t, "type": "result", "assignment_id": aid, "run_start": run_start,
            "kind": "story",
            "queue": {"unit_id": unit, "opened": opened, "refused": refused,
                      "leads_to_skeptics": leads, "left_to_do": list(left),
                      "not_reached": []},
            "added_in_window": added, "unit_delights": delights,
            "new_stories": list(new)}


def pre_result(aid, t, run_start, done=(), skipped=()):
    return {"t": t, "type": "result", "assignment_id": aid, "run_start": run_start,
            "kind": "prescreen", "queue": {"done": list(done), "skipped": list(skipped)}}


def sim(events, now=None, **kw):
    sc = {"start": start(**kw), "events": events}
    if now:
        sc["now"] = now
    return O.simulate(sc)


# ====================================================================== scenarios

class TestScenarios(unittest.TestCase):

    def test_S1_first_slot(self):
        r = sim([call(ny(10, 19, 5))])
        a = r["assignments"]
        self.assertEqual(len(a), 1)
        self.assertEqual((a[0]["id"], a[0]["kind"], a[0]["unit_id"]), ("A1", "story", UNIT))
        self.assertEqual(a[0]["slot"], SLOTS_10[0])
        self.assertEqual(r["slot_log"][SLOTS_10[0]], "A1")

    def test_S1_call_before_window_decides_nothing(self):
        r = sim([call(ny(10, 19, 4))])
        self.assertEqual(r["assignments"], [])
        self.assertEqual(r["calls"][0]["answer"], "none")

    def test_S2_dead_run_then_next_slot(self):
        ev = [call(ny(10, 19, 5)), call(ny(10, 20, 5)), call(ny(10, 20, 21)),
              call(ny(10, 20, 31)),
              story_result("A2", ny(10, 21, 20), SLOTS_10[1], added=1, delights=3)]
        r = sim(ev, now=ny(11, 6, 30))
        self.assertEqual([c["answer"] for c in r["calls"]],
                         ["assigned", "open", "open", "assigned"])
        a1, a2 = r["assignments"]
        self.assertEqual(a1["state"], "expired")
        self.assertEqual((a2["unit_id"], a2["slot"]), (UNIT, SLOTS_10[1]))
        self.assertEqual(r["dead"], [{"id": "A1", "work": UNIT, "k": 1}])

    def test_S2_counts_unchanged_by_dead_run(self):
        ev = [call(ny(10, 19, 5)), call(ny(10, 20, 31))]
        r = sim(ev)
        u = r["units"][UNIT]
        self.assertEqual((u["runs"], u["zero_runs"], u["status"]), (2, 0, "partial"))
        self.assertEqual(r["round_count"], 80)

    def test_S3_task_off_all_night(self):
        ev = [call(ny(10, 19, 5))] + [call(ny(10, h, 31)) for h in (20, 21, 22, 23)]
        r = sim(ev, now=ny(11, 6, 30))
        self.assertEqual([a["unit_id"] for a in r["assignments"]], [UNIT] * 5)
        self.assertEqual(r["assignments"][4]["state"], "open")
        self.assertEqual([d["k"] for d in r["dead"]], [1, 2, 3, 4, 5])
        self.assertEqual(r["units"][UNIT]["status"], "partial")
        self.assertEqual(len(r["calls"]), 5)

    def test_S4_result_before_next_slot(self):
        new = [{"story_id": "ST970", "notes": "lead a | pending hand-read", "added": "2026-12-10"},
               {"story_id": "ST971", "notes": "lead b | pending hand-read", "added": "2026-12-10"}]
        ev = [call(ny(10, 19, 5)),
              story_result("A1", ny(10, 20, 20), shift(SLOTS_10[0], 1), added=2,
                           delights=4, new=new),
              call(ny(10, 20, 31))]
        r = sim(ev)
        self.assertEqual(r["results"][0]["outcome"], "applied")
        a1, a2 = r["assignments"]
        self.assertEqual(a1["state"], "done")
        u = r["units"][UNIT]
        self.assertEqual((u["runs"], u["zero_runs"], u["status"]), (3, 0, "partial"))
        self.assertEqual(a2["unit_id"], UNIT)
        self.assertEqual(r["round_count"], 81)

    def test_S5_result_then_tick(self):
        ev = [call(ny(10, 19, 5)),
              story_result("A1", ny(10, 20, 29), SLOTS_10[0], added=0),
              call(ny(10, 20, 31))]
        r = sim(ev)
        self.assertEqual(r["results"][0]["outcome"], "applied")
        self.assertEqual(r["units"][UNIT]["runs"], 3)
        self.assertEqual(r["assignments"][1]["unit_id"], UNIT)
        self.assertEqual(r["slot_log"][SLOTS_10[1]], "A2")

    def test_S6_result_retry_holds_handout(self):
        ev = [call(ny(10, 19, 5)),
              {"t": ny(10, 20, 31), "type": "result_waiting", "on": True},
              call(ny(10, 20, 31)), call(ny(10, 20, 41)), call(ny(10, 20, 48)),
              {"t": ny(10, 21, 1), "type": "result_waiting", "on": False},
              story_result("A1", ny(10, 21, 1), SLOTS_10[0], added=1, delights=3),
              call(ny(10, 21, 5))]
        r = sim(ev)
        self.assertEqual([c["answer"] for c in r["calls"]],
                         ["assigned", "result wait", "result wait", "none", "assigned"])
        self.assertEqual(r["slot_log"][SLOTS_10[1]], "undecided")
        self.assertEqual(r["results"][0]["outcome"], "applied")
        self.assertEqual(r["units"][UNIT]["runs"], 3)
        self.assertEqual(r["assignments"][1]["slot"], SLOTS_10[2])
        self.assertEqual(r["assignments"][0]["state"], "done")

    def test_S6b_late_result_superseded(self):
        ev = [call(ny(10, 19, 5)), call(ny(10, 20, 31)),
              story_result("A1", ny(10, 20, 50), SLOTS_10[0], added=2, delights=5)]
        r = sim(ev)
        self.assertIn("superseded", r["results"][0]["outcome"])
        self.assertTrue(r["results"][0]["outcome"].startswith("STOPPED"))
        u = r["units"][UNIT]
        self.assertEqual((u["runs"], u["status"]), (2, "partial"))
        self.assertEqual(r["round_count"], 80)
        self.assertEqual(r["assignments"][1]["state"], "open")

    def test_S7_cap_reached_gives_prescreen(self):
        ev = [call(ny(10, 19, 5)),
              story_result("A1", ny(10, 20, 20), SLOTS_10[0], added=0),
              call(ny(10, 20, 31))]
        r = sim(ev, round_count=87)
        self.assertEqual(r["round_count"], 88)
        a2 = r["assignments"][1]
        self.assertEqual(a2["kind"], "prescreen")
        self.assertEqual(a2["prescreen_ids"], ["ST943", "ST945", "ST947", "ST949", "ST950",
                                               "ST951", "ST952", "ST953", "ST955"])

    def test_S8_prescreen_dies_same_ids_next_slot(self):
        r = sim([call(ny(10, 19, 5)), call(ny(10, 20, 31))], now=ny(11, 6, 30),
                round_count=88)
        a1, a2 = r["assignments"]
        self.assertEqual(a1["kind"], "prescreen")
        self.assertEqual(a2["prescreen_ids"], a1["prescreen_ids"])
        self.assertEqual(r["dead"][0], {"id": "A1", "work": "prescreen", "k": 1})

    def test_S9_cap_and_nothing_to_prepare(self):
        r = sim([call(ny(10, 19, 5))], round_count=88, prescreen_done=PENDING_IDS)
        self.assertEqual(r["assignments"], [])
        self.assertEqual(r["slot_log"][SLOTS_10[0]], O.REASON_CAP)
        self.assertTrue(r["idle"])
        self.assertTrue(r["calls"][0]["idle"])

    def test_S10_cap_raise_ends_idle(self):
        ev = [{"t": ny(10, 15, 0), "type": "cap", "value": 94}, call(ny(10, 19, 5))]
        r = sim(ev, round_count=88, prescreen_done=PENDING_IDS)
        self.assertFalse(r["idle"])
        self.assertEqual((r["assignments"][0]["kind"], r["assignments"][0]["unit_id"]),
                         ("story", UNIT))

    def test_S11_unit_set_done_meanwhile(self):
        ev = [call(ny(10, 19, 5)),
              {"t": ny(10, 19, 50), "type": "set", "unit_id": UNIT, "col": "status",
               "value": "done"},
              story_result("A1", ny(10, 20, 20), SLOTS_10[0], added=0)]
        r = sim(ev)
        u = r["units"][UNIT]
        self.assertEqual(u["status"], "done")
        self.assertEqual(u["runs"], 3)
        self.assertEqual(r["round_count"], 81)

    def test_S15_skips_on_two_evenings(self):
        sl = [SLOTS_10[3], SLOTS_10[4], SLOTS_11[0], SLOTS_11[1]]
        ev = [call(shift(sl[0], -40)),
              pre_result("A1", shift(sl[0], 20), sl[0], skipped=["ST943"]),
              call(shift(sl[1], -14)),
              pre_result("A2", ny(11, 0, 5), sl[1], skipped=["ST943"]),
              call(shift(sl[2], -40)),
              pre_result("A3", shift(sl[2], 20), sl[2], skipped=["ST943"]),
              call(shift(sl[3], -14))]
        r = sim(ev, round_count=88, slots=sl)
        a = r["assignments"]
        self.assertTrue(all(x["kind"] == "prescreen" for x in a))
        self.assertIn("ST943", a[1]["prescreen_ids"])
        self.assertIn("ST943", a[2]["prescreen_ids"])
        self.assertNotIn("ST943", a[3]["prescreen_ids"])
        self.assertEqual(r["prescreen_skips"]["ST943"], ["2026-12-10", "2026-12-11"])

    def test_S15_after_first_evening_one_date(self):
        sl = [SLOTS_10[3], SLOTS_10[4]]
        ev = [call(shift(sl[0], -40)),
              pre_result("A1", shift(sl[0], 20), sl[0], skipped=["ST943"]),
              call(shift(sl[1], -14)),
              pre_result("A2", ny(11, 0, 5), sl[1], skipped=["ST943"])]
        r = sim(ev, round_count=88, slots=sl)
        self.assertEqual(r["prescreen_skips"]["ST943"], ["2026-12-10"])

    def test_S15_superseded_prescreen_adds_no_skip(self):
        ev = [call(ny(10, 19, 5)), call(ny(10, 20, 31)),
              pre_result("A1", ny(10, 20, 50), SLOTS_10[0], skipped=["ST943"])]
        r = sim(ev, round_count=88)
        self.assertIn("superseded", r["results"][0]["outcome"])
        self.assertEqual(r["prescreen_skips"], {})

    def test_S16_pause_cancels_unstarted(self):
        ev = [call(ny(10, 19, 5)), {"t": ny(10, 19, 10), "type": "pause"},
              call(ny(10, 19, 20))]
        r = sim(ev, now=ny(11, 6, 30))
        self.assertEqual(r["assignments"][0]["state"], "cancelled")
        self.assertEqual(r["calls"][1]["answer"], "paused")
        self.assertEqual(r["dead"], [])

    def test_pause_after_slot_start_does_not_cancel(self):
        ev = [call(ny(10, 19, 5)), {"t": ny(10, 19, 50), "type": "pause"}]
        r = sim(ev)
        self.assertEqual(r["assignments"][0]["state"], "open")

    def test_S22_run_window(self):
        for off, ok in ((-3, False), (-2, True), (5, True), (6, False)):
            r = sim([call(ny(10, 19, 5)),
                     story_result("A1", ny(10, 20, 20), shift(SLOTS_10[0], off))])
            out = r["results"][0]["outcome"]
            if ok:
                self.assertEqual(out, "applied", off)
            else:
                self.assertIn("outside the run window", out, off)
                self.assertEqual(r["units"][UNIT]["runs"], 2)

    def test_S22_file_finding(self):
        asg = [{"id": "A1", "slot": SLOTS_10[0], "expires": shift(SLOTS_10[0], 45)},
               {"id": "A2", "slot": SLOTS_10[1], "expires": shift(SLOTS_10[1], 45)}]
        f = O.find_assignment_file
        self.assertIsNone(f(asg, shift(SLOTS_10[0], -3)))
        self.assertEqual(f(asg, shift(SLOTS_10[0], -2)), "A1")
        self.assertEqual(f(asg, shift(SLOTS_10[0], 5)), "A1")
        self.assertIsNone(f(asg, shift(SLOTS_10[0], 6)))
        self.assertEqual(f(asg, shift(SLOTS_10[1], -2)), "A2")

    def test_copy_not_fresh_waits(self):
        r = sim([call(ny(10, 19, 5), copy_fresh=False), call(ny(10, 19, 15))])
        self.assertEqual(r["calls"][0]["answer"], "wait")
        self.assertEqual(r["slot_log"][SLOTS_10[0]], "A1")

    def test_result_for_cancelled_or_done_refused(self):
        ev = [call(ny(10, 19, 5)), story_result("A1", ny(10, 20, 0), SLOTS_10[0]),
              story_result("A1", ny(10, 20, 5), SLOTS_10[0])]
        r = sim(ev)
        self.assertTrue(r["results"][1]["outcome"].startswith("STOPPED"))
        self.assertEqual(r["units"][UNIT]["runs"], 3)

    def test_wrong_unit_refused(self):
        ev = [call(ny(10, 19, 5)),
              story_result("A1", ny(10, 20, 0), SLOTS_10[0], unit="ST-MN12-1902")]
        r = sim(ev)
        self.assertTrue(r["results"][0]["outcome"].startswith("STOPPED"))

    def test_holds_cut_free_text_from_assignment(self):
        units = box_units() + district_units()
        for u in units:
            if u["unit_id"] == UNIT:
                u["notes"] = "blocked:0 | left: ST1408-ST1412; ST 1335"
                u["focus"] = "reopened: ST1408"
        r = sim([call(ny(10, 19, 5))], units=units, holds=["ST1408"])
        a = r["assignments"][0]
        self.assertEqual((a["left_to_do"], a["focus"]), ("", ""))
        r = sim([call(ny(10, 19, 5))], units=units, holds=[])
        a = r["assignments"][0]
        self.assertEqual(a["left_to_do"], "ST1408-ST1412; ST 1335")
        self.assertEqual(a["focus"], "reopened: ST1408")

    def test_held_ids_never_in_prescreen(self):
        r = sim([call(ny(10, 19, 5))], round_count=88, holds=["ST943", "ST945"])
        ids = r["assignments"][0]["prescreen_ids"]
        self.assertNotIn("ST943", ids)
        self.assertNotIn("ST945", ids)
        self.assertEqual(ids[0], "ST947")
        self.assertEqual(len(ids), 9)


# ====================================================================== unit tests

class TestRoundCount(unittest.TestCase):
    def test_counts(self):
        rl = [{"unit_id": "ST-MN12-1852", "note": "story-run: unit ST-MN12-1852, ..."},
              {"unit_id": "ST-MN01-1902", "note": "story-run: unit ..."},
              {"unit_id": "ST-SQ-1852", "note": "story-run: unit ST-SQ-1852"},
              {"unit_id": "prescreen", "note": "prescreen-run: start"},
              {"unit_id": "ST-MN12-1852", "note": "another run active"},
              {"unit_id": "ST-MN12-1852", "note": " story-run: leading space"},
              {"unit_id": "st-mn12-1852", "note": "story-run: lower case"}]
        self.assertEqual(O.round_count(rl), 2)


class TestPrescreenDone(unittest.TestCase):
    def test_done_part_only_and_start_needed(self):
        rl = [{"run_id": "r1", "note": "prescreen-run: start"},
              {"run_id": "r1", "note": "prescreen-run: end done ST700,ST701 | skipped ST702"},
              {"run_id": "r2", "note": "prescreen-run: end done ST800 | skipped -"},
              {"run_id": "r3", "note": "prescreen-run: start"},
              {"run_id": "r3", "note": "prescreen-run: end done ST1001 | skipped -"},
              {"run_id": "r4", "note": "prescreen-run: start"},
              {"run_id": "r4", "note": "prescreen-run: end done - | skipped ST999"}]
        self.assertEqual(O.prescreen_done(rl), ["ST700", "ST701", "ST1001"])


class TestChoose(unittest.TestCase):
    def st(self, units, **kw):
        s = {"units": units, "round_count": 0, "round_cap": 88, "stories": [],
             "prescreen_done": [], "prescreen_skips": {}, "holds": []}
        s.update(kw)
        return s

    def u(self, uid, st):
        return {"unit_id": uid, "status": st}

    def test_box_before_district(self):
        units = [self.u("ST-MN01-1852", "partial"), self.u("ST-W-1902", "open")]
        self.assertEqual(O.choose(self.st(units)), {"kind": "story", "unit_id": "ST-W-1902"})

    def test_box_partial_before_open_in_sheet_order(self):
        units = [self.u("ST-SQ-1852", "open"), self.u("ST-N-1877", "partial"),
                 self.u("ST-E-1902", "partial")]
        self.assertEqual(O.choose(self.st(units))["unit_id"], "ST-N-1877")

    def test_box_sheet_order_for_open(self):
        units = [self.u("ST-S-1852", "open"), self.u("ST-SQ-1852", "open")]
        self.assertEqual(O.choose(self.st(units))["unit_id"], "ST-S-1852")

    def test_district_number_then_partial_then_year(self):
        units = [self.u("ST-MN12-1852", "partial"), self.u("ST-MN02-1902", "open"),
                 self.u("ST-MN02-1877", "open"), self.u("ST-MN02-1902b", "done")]
        self.assertEqual(O.choose(self.st(units))["unit_id"], "ST-MN02-1877")
        units.append(self.u("ST-MN02-1902", "partial"))
        units = [self.u("ST-MN12-1852", "partial"), self.u("ST-MN02-1877", "open"),
                 self.u("ST-MN02-1902", "partial")]
        self.assertEqual(O.choose(self.st(units))["unit_id"], "ST-MN02-1902")
        units = [self.u("ST-MN10-1852", "open"), self.u("ST-MN9-1852", "open")]
        self.assertEqual(O.choose(self.st(units))["unit_id"], "ST-MN9-1852")

    def test_never_chosen_statuses(self):
        units = [self.u("ST-SQ-1852", s) for s in
                 ("done", "stopped", "wait-paywall", "wait-places", "claimed")]
        units += [self.u("ST-MN01-1852", "wait-places"), self.u("ST-MN01-1877", "stopped")]
        self.assertEqual(O.choose(self.st(units)),
                         {"kind": "nothing", "reason": "nothing: queue finished"})

    def test_box_never_prescreen_at_cap(self):
        units = [self.u("ST-SQ-1852", "open")]
        self.assertEqual(O.choose(self.st(units, round_count=200))["kind"], "story")

    def test_prescreen_order_and_cut(self):
        stories = [{"story_id": "ST%d" % n, "notes": "pending hand-read",
                    "added": "2026-12-%02d" % (20 - n % 5)} for n in range(700, 715)]
        stories.append({"story_id": "ST600", "notes": "lead q | pending hand-read extra"})
        stories.append({"story_id": "ST601", "notes": "lead q|pending hand-read",
                        "added": "2026-12-01"})
        units = [self.u("ST-MN01-1852", "open")]
        r = O.choose(self.st(units, round_count=88, stories=stories))
        self.assertEqual(r["kind"], "prescreen")
        self.assertEqual(r["district_pick"], "ST-MN01-1852")
        self.assertEqual(r["prescreen_ids"],
                         ["ST601", "ST704", "ST709", "ST714", "ST703", "ST708", "ST713",
                          "ST702", "ST707"])

    def test_prescreen_excludes_done_skipped_twice_held(self):
        stories = [{"story_id": s, "notes": "pending hand-read", "added": "2026-12-01"}
                   for s in ("ST1", "ST701", "ST702", "ST703", "ST704")]
        stories[0]["story_id"] = "ST700"
        units = [self.u("ST-MN01-1852", "open")]
        r = O.choose(self.st(units, round_count=88, stories=stories,
                             prescreen_done=["ST700"],
                             prescreen_skips={"ST701": ["2026-12-10", "2026-12-11"],
                                              "ST702": ["2026-12-10", "2026-12-10"]},
                             holds=["ST703"]))
        self.assertEqual(r["prescreen_ids"], ["ST702", "ST704"])

    def test_cap_nothing(self):
        units = [self.u("ST-MN01-1852", "open")]
        self.assertEqual(O.choose(self.st(units, round_count=88)),
                         {"kind": "nothing",
                          "reason": "nothing: round cap reached, no pages to prepare"})

    def test_cap_must_be_digits(self):
        units = [self.u("ST-MN01-1852", "open")]
        for bad in ("12.0", "12 ", "twelve", "", None):
            with self.assertRaises(ValueError):
                O.choose(self.st(units, round_cap=bad))
        self.assertEqual(O.choose(self.st(units, round_cap="94"))["kind"], "story")


class TestApply(unittest.TestCase):
    def unit(self, **kw):
        u = {"unit_id": "ST-MN12-1852", "status": "partial", "runs": 2, "zero_runs": 0,
             "blocked_n": 0, "focus": ""}
        u.update(kw)
        return u

    def q(self, **kw):
        q = {"unit_id": "ST-MN12-1852", "opened": 5, "refused": 1, "leads_to_skeptics": 6,
             "left_to_do": ["a", "b"], "not_reached": []}
        q.update(kw)
        return q

    def test_normal_partial(self):
        r = O.apply_story_result(self.unit(), self.q(), 1, 3)
        self.assertEqual(r, {"status": "partial", "runs": 3, "zero_runs": 0, "blocked_n": 0,
                             "attempts": 0, "notes": "blocked:0 | left: a; b"})

    def test_blocked_once(self):
        r = O.apply_story_result(self.unit(zero_runs=1), self.q(opened=1, refused=2), 0, 3)
        self.assertEqual((r["runs"], r["zero_runs"], r["blocked_n"], r["status"]),
                         (2, 1, 1, "partial"))
        self.assertTrue(r["notes"].startswith("blocked:1 | left: "))

    def test_blocked_open_unit_becomes_partial(self):
        r = O.apply_story_result(self.unit(status="open", runs=0), self.q(opened=0, refused=1),
                                 0, 0)
        self.assertEqual((r["status"], r["runs"]), ("partial", 0))

    def test_equal_refused_opened_not_blocked(self):
        r = O.apply_story_result(self.unit(blocked_n=1), self.q(opened=2, refused=2), 0, 0)
        self.assertEqual((r["blocked_n"], r["runs"]), (0, 3))

    def test_blocked_twice_wins(self):
        r = O.apply_story_result(self.unit(blocked_n=1, runs=5, zero_runs=1),
                                 self.q(opened=0, refused=3), 0, 9)
        self.assertEqual(r["status"], "stopped")
        self.assertEqual(r["notes"], "blocked:2 | left: a; b | blocked twice")
        self.assertEqual((r["runs"], r["zero_runs"]), (5, 1))

    def test_zero_runs_increment_and_done(self):
        r = O.apply_story_result(self.unit(zero_runs=1), self.q(), 0, 3)
        self.assertEqual((r["zero_runs"], r["status"]), (2, "done"))

    def test_zero_runs_reset(self):
        r = O.apply_story_result(self.unit(zero_runs=1), self.q(), 2, 3)
        self.assertEqual(r["zero_runs"], 0)

    def test_few_leads_keeps_zero_runs(self):
        r = O.apply_story_result(self.unit(zero_runs=1), self.q(leads_to_skeptics=5), 0, 3)
        self.assertEqual((r["zero_runs"], r["status"], r["runs"]), (1, "partial", 3))
        r = O.apply_story_result(self.unit(zero_runs=1),
                                 self.q(leads_to_skeptics=2, left_to_do=[], not_reached=["x"]),
                                 0, 3)
        self.assertEqual(r["zero_runs"], 1)

    def test_few_leads_but_nothing_left_counts(self):
        r = O.apply_story_result(self.unit(zero_runs=1),
                                 self.q(leads_to_skeptics=2, left_to_do=[], not_reached=[]),
                                 0, 3)
        self.assertEqual((r["zero_runs"], r["status"]), (2, "done"))
        self.assertEqual(r["notes"], "blocked:0 | left: none")

    def test_few_leads_district_pending_sets_zero(self):
        r = O.apply_story_result(self.unit(zero_runs=1), self.q(leads_to_skeptics=2), 1, 3)
        self.assertEqual(r["zero_runs"], 0)

    def test_few_leads_box_delight_keeps_zero_runs_literal_reading(self):
        r = O.apply_story_result(self.unit(unit_id="ST-SQ-1877", zero_runs=1),
                                 self.q(unit_id="ST-SQ-1877", leads_to_skeptics=2), 1, 3)
        self.assertEqual(r["zero_runs"], 1)

    def test_eight_delights_done(self):
        r = O.apply_story_result(self.unit(), self.q(), 1, 8)
        self.assertEqual(r["status"], "done")
        self.assertNotIn("runs cap", r["notes"])

    def test_reopened_focus_not_closed_by_delights(self):
        r = O.apply_story_result(self.unit(focus="reopened: more 1880s"), self.q(), 1, 12)
        self.assertEqual(r["status"], "partial")
        r = O.apply_story_result(self.unit(focus="reopened: x", zero_runs=1), self.q(), 0, 12)
        self.assertEqual(r["status"], "done")

    def test_runs_cap_six(self):
        r = O.apply_story_result(self.unit(runs=5), self.q(), 1, 2)
        self.assertEqual((r["runs"], r["status"]), (6, "done"))
        self.assertEqual(r["notes"], "blocked:0 | left: a; b | runs cap")

    def test_notes_cut_300_keeps_reason(self):
        left = ["place number %03d" % i for i in range(40)]
        r = O.apply_story_result(self.unit(runs=5), self.q(left_to_do=left), 1, 2)
        self.assertEqual(len(r["notes"]), 300)
        self.assertTrue(r["notes"].endswith(" | runs cap"))
        self.assertTrue(r["notes"].startswith("blocked:0 | left: place number 000; "))
        r = O.apply_story_result(self.unit(), self.q(left_to_do=left), 1, 2)
        self.assertEqual(len(r["notes"]), 300)

    def test_done_unit_keeps_done_counts_update(self):
        r = O.apply_story_result(self.unit(status="done", zero_runs=1), self.q(), 0, 2)
        self.assertEqual((r["status"], r["runs"], r["zero_runs"]), ("done", 3, 2))
        r = O.apply_story_result(self.unit(status="stopped", runs=5), self.q(), 0, 2)
        self.assertEqual((r["status"], r["runs"]), ("stopped", 6))
        self.assertNotIn("runs cap", r["notes"])

    def test_attempts_reset(self):
        u = self.unit()
        u["attempts"] = 2
        self.assertEqual(O.apply_story_result(u, self.q(), 1, 1)["attempts"], 0)


class TestWayBack(unittest.TestCase):
    HEADER = O.TAB_COLS

    def row(self, uid, status, runs="0"):
        return [uid, "", "", status, runs, "0", "0", "", "", "", "0", "0", "", "", ""]

    def test_next_from_tab(self):
        rows = [self.HEADER] + [self.row("ST-SQ-1852", "done"),
                                self.row("ST-MN12-1852", "partial", "2"),
                                self.row("ST-MN12-1902", "open")]
        runlog = [{"unit_id": "ST-MN12-1852", "note": "story-run: x", "run_id": "a"}] * 3
        r = O.next_unit_from_tab(rows, runlog, stories(), "88")
        self.assertEqual(r["round_count"], 3)
        self.assertEqual(r["next"], {"kind": "story", "unit_id": UNIT})
        self.assertEqual(len(r["prescreen_set"]), 13)

    def test_tab_at_cap_prescreen(self):
        rows = [self.HEADER, self.row("ST-MN12-1852", "partial")]
        runlog = ([{"unit_id": "ST-MN12-1852", "note": "story-run: x", "run_id": "a"}] * 3 +
                  [{"unit_id": "prescreen", "note": "prescreen-run: start", "run_id": "p"},
                   {"unit_id": "prescreen", "note": "prescreen-run: end done ST943 | skipped ST945",
                    "run_id": "p"}])
        r = O.next_unit_from_tab(rows, runlog, stories(), "3")
        self.assertEqual(r["next"]["kind"], "prescreen")
        self.assertEqual(r["next"]["prescreen_ids"][0], "ST945")
        self.assertNotIn("ST943", r["prescreen_set"])

    def test_claimed_row_is_error(self):
        rows = [self.HEADER, self.row("ST-SQ-1852", "claimed")]
        r = O.next_unit_from_tab(rows, [], [], "88")
        self.assertIsNone(r["next"])
        self.assertIn("claimed", r["error"])

    def test_bad_p1_for_district(self):
        rows = [self.HEADER, self.row("ST-MN12-1852", "open")]
        r = O.next_unit_from_tab(rows, [], [], "12.0")
        self.assertEqual(r["error"], "round cap missing")


class TestCli(unittest.TestCase):
    def test_cli_choose(self):
        import json
        import subprocess
        import tempfile
        st = start()
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f:
            json.dump(st, f)
            p = f.name
        try:
            out = subprocess.run([sys.executable, O.__file__, "choose", p],
                                 capture_output=True, text=True, check=True).stdout
            self.assertEqual(json.loads(out), {"kind": "story", "unit_id": UNIT})
        finally:
            os.unlink(p)


if __name__ == "__main__":
    unittest.main()
