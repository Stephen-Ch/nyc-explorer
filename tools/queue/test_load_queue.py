"""Tests for load_queue.py and wayback_queue.py that need no database (the database runs are db/test/0010/load.test.mjs
and wayback.test.mjs). Fixtures only (tools/queue/fixtures.py). Run: python3 -m unittest discover -s tools/queue"""
import contextlib
import copy
import io
import json
import os
import tempfile
import unittest
from types import SimpleNamespace

import fixtures
import load_queue as lq
import wayback_queue as wq


def jload(path):
    with open(path, encoding='utf-8') as fh:
        return json.load(fh)


def text(path):
    with open(path, encoding='utf-8') as fh:
        return fh.read()


class Snap(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp(prefix='lq-')
        fixtures.write(self.d)
        self.f = lambda n: os.path.join(self.d, n)

    def args(self, **kw):
        a = dict(story_queue=self.f('story_queue.json'), runlog=self.f('runlog.json'), stories=self.f('stories.json'),
                 hold_list=self.f('holds.md'), hold_marker='P5 only', hold_range=['ST1085-ST1089'])
        a.update(kw)
        return SimpleNamespace(**a)

    def put(self, name, obj):
        with open(self.f(name), 'w', encoding='utf-8') as fh:
            json.dump(obj, fh)
        return self.f(name)


class Reading(Snap):
    def test_counts_on_the_dec3_shaped_fixture(self):
        p = lq.plan_load(self.args())
        self.assertEqual(len(p['units']), 6)
        self.assertEqual(p['round_cap'], 88)
        self.assertEqual(p['round_base'], 80)            # box runs, a wrong note and a prescreen "story-run" never count
        self.assertEqual(len(p['prescreen_done']), 75)    # an end row without a start, and skipped ids, never count
        self.assertNotIn('ST1098', p['prescreen_done'])
        self.assertNotIn('ST1099', p['prescreen_done'])
        self.assertEqual(len(p['holds']), 8)
        self.assertEqual(p['hold_src']['ST1070'], 'notes "P5 only"')
        self.assertEqual(p['hold_src']['ST1090'], 'list holds.md')
        self.assertEqual(p['hold_src']['ST1086'], 'range ST1085-ST1089')

    def test_units_keep_sheet_order_blocked_n_and_last_run(self):
        u = {x['unit_id']: x for x in lq.plan_load(self.args())['units']}
        self.assertEqual(u['ST-S-1927']['sheet_order'], 2)
        self.assertEqual(u['ST-MN01-1927']['blocked_n'], 1)
        self.assertEqual(u['ST-MN03-1877']['blocked_n'], 2)
        self.assertEqual(u['ST-MN01-1902']['blocked_n'], 0)
        self.assertEqual(u['ST-MN01-1927']['run_id'], 'run-20261202T024500Z')

    def test_counting_agrees_with_the_oracle(self):
        import oracle
        rl = lq.runlog_rows(lq.values(self.f('runlog.json')))
        self.assertEqual(lq.count_round_base(rl), oracle.round_count(rl))
        self.assertEqual(lq.count_prescreen_done(rl), oracle.prescreen_done(rl))

    def refuse(self, mutate, msg):
        sq = jload(self.f('story_queue.json'))
        mutate(sq['values'])
        with self.assertRaisesRegex(lq.LoadError, msg):
            lq.plan_load(self.args(story_queue=self.put('sq.json', sq)))

    def test_refusals(self):
        self.refuse(lambda v: v[3].__setitem__(3, 'claimed'), 'is claimed')
        self.refuse(lambda v: v[3].__setitem__(3, 'Done'), 'is not one of')
        self.refuse(lambda v: v[0].__setitem__(15, '8 8'), 'round cap')
        self.refuse(lambda v: v[0].__setitem__(4, 'run'), 'header')
        self.refuse(lambda v: v.append(list(v[2])), 'twice')
        self.refuse(lambda v: v[2].__setitem__(1, 'MN02'), 'disagree')
        self.refuse(lambda v: v[2].__setitem__(4, '3.0'), 'whole number')
        self.refuse(lambda v: v[2].__setitem__(8, '2026-12-01 00:45'), 'ISO UTC')
        self.refuse(lambda v: v[2].append('stray'), 'right of column O')
        self.refuse(lambda v: v.__delitem__(slice(1, None)), 'no unit rows')

    def test_open_ended_read_skips_blank_rows_and_reads_past_them(self):
        sq = jload(self.f('story_queue.json'))
        sq['values'] += [['', ''], ['ST-W-1852', 'W', '1852', 'open', '0', '0', '0', '', '', '', '0', '0', '', '', '']]
        p = lq.plan_load(self.args(story_queue=self.put('sq.json', sq)))
        self.assertEqual(len(p['units']), 7)
        self.assertEqual(p['units'][-1]['sheet_order'], len(sq['values']))

    def test_slots(self):
        self.assertEqual(lq.parse_slots('23:45,7:15'), ['07:15', '23:45'])
        for bad in ('7:14', '23:46', '19:45,20:44', '1,2', '19:45,19:45', ','.join(f'{h}:00' for h in range(8, 14))):
            with self.assertRaises(lq.LoadError, msg=bad):
                lq.parse_slots(bad)

    def test_hold_ranges(self):
        with self.assertRaisesRegex(lq.LoadError, 'is not ST'):
            lq.hold_ids([], ranges=['ST20-ST10'])
        ids, _ = lq.hold_ids([], ranges=['ST998-ST1001'])
        self.assertEqual(ids, ['ST998', 'ST999', 'ST1000', 'ST1001'])


class Building(Snap):
    def build(self, *extra):
        out = self.f('load.sql')
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            rc = lq.main(['build', '--target', 'rehearsal', '--story-queue', self.f('story_queue.json'), '--runlog', self.f('runlog.json'),
                          '--stories', self.f('stories.json'), '--hold-list', self.f('holds.md'), '--hold-marker', 'P5 only',
                          '--hold-range', 'ST1085-ST1089', '--slots', '19:45,20:45', '--out', out, *extra])
        return rc, (text(out) if os.path.exists(out) else '')

    def test_sql_shape(self):
        rc, sql = self.build('--expect', self.f('expect.json'))
        self.assertEqual(rc, 0)
        self.assertLess(sql.index("IF '__TARGET__'".replace('__TARGET__', 'rehearsal')), sql.index('BEGIN;'))
        self.assertTrue(sql.rstrip().endswith('COMMIT;'))
        self.assertIn("'it''s stopped by hand'", sql)                       # quotes doubled
        self.assertIn('old focus: "ships"', sql)
        self.assertIn("set_config('nyc.queue_source', 'load', true)", sql)
        self.assertIn('round_base = 80', sql)
        self.assertEqual(sql.count('INSERT INTO research.story_unit'), 6)
        self.assertEqual(sql.count('INSERT INTO research.prescreen_seen'), 75)
        self.assertEqual(sql.count('INSERT INTO research.story_hold'), 8)
        self.assertNotIn('__TARGET__', sql)

    def test_expect_mismatch_refuses_and_writes_nothing(self):
        bad = self.put('exp.json', {'prescreen_seen': 74})
        rc, sql = self.build('--expect', bad)
        self.assertEqual(rc, 2)
        self.assertEqual(sql, '')

    def test_expect_is_required_and_must_name_every_count(self):
        out = self.f('load.sql')
        with contextlib.redirect_stderr(io.StringIO()) as err:
            rc = lq.main(['build', '--target', 'rehearsal', '--story-queue', self.f('story_queue.json'), '--runlog', self.f('runlog.json'),
                          '--stories', self.f('stories.json'), '--slots', '19:45', '--out', out])
        self.assertEqual(rc, 2)
        self.assertIn('needs --expect', err.getvalue())
        rc, sql = self.build('--expect', self.put('empty.json', {}))
        self.assertEqual((rc, sql), (2, ''))
        exp = jload(self.f('expect.json'))
        exp['holds_sha256'] = '0' * 64                        # same count, other ids
        rc, sql = self.build('--expect', self.put('other.json', exp))
        self.assertEqual((rc, sql), (2, ''))

    def refuse_runlog(self, rows, msg):
        rl = jload(self.f('runlog.json'))
        rl['values'] += rows
        with self.assertRaisesRegex(lq.LoadError, msg):
            lq.plan_load(self.args(runlog=self.put('rl.json', rl)))

    def test_counting_differences_with_the_oracle_stop_the_build(self):
        self.refuse_runlog([['t', 'run-p0', 'prescreen', 'prescreen-run: end  done ST1080']], 'count RUNLOG differently')
        self.refuse_runlog([['t', 'run-z', 'prescreen', 'prescreen-run: start']], 'start rows without an end')

    def test_dollar_tags_and_fractional_seconds_refuse(self):
        sq = jload(self.f('story_queue.json'))
        sq['values'][2][12] = 'see $z9$ here'
        with self.assertRaisesRegex(lq.LoadError, 'dollar-quote'):
            lq.plan_load(self.args(story_queue=self.put('sq.json', sq)))
        sq = jload(self.f('story_queue.json'))
        sq['values'][2][8] = '2026-12-01T00:45:00.5Z'
        with self.assertRaisesRegex(lq.LoadError, 'ISO UTC'):
            lq.plan_load(self.args(story_queue=self.put('sq.json', sq)))

    def test_the_sql_checks_the_environment_again_inside_the_transaction(self):
        rc, sql = self.build('--expect', self.f('expect.json'))
        body = sql[sql.index('BEGIN;'):]
        self.assertIn("coalesce(research.env_now(), 'unmarked') <> 'rehearsal'", body)
        self.assertIn('SET LOCAL standard_conforming_strings = on;', body)
        self.assertIn("SET client_encoding = 'UTF8';", sql)

    def test_a_hold_missing_from_stories_refuses(self):
        with contextlib.redirect_stderr(io.StringIO()):
            rc = lq.main(['build', '--target', 'rehearsal', '--story-queue', self.f('story_queue.json'), '--runlog', self.f('runlog.json'),
                         '--stories', self.f('stories.json'), '--hold-range', 'ST1095-ST1200', '--slots', '19:45', '--out', self.f('x.sql')])
        self.assertEqual(rc, 2)


class Verifying(Snap):
    def db_like(self, p):
        """What db/queue/load_check.sql returns after a correct load (the oracle's own answers for the derived parts)."""
        import oracle
        units = [{'unit_id': u['unit_id'], 'zone': u['zone'], 'year': int(u['year']), 'sheet_order': u['sheet_order'],
                  'status': u['status'], 'runs': u['runs'], 'zero_runs': u['zero_runs'], 'attempts': u['attempts'],
                  'blocked_n': u['blocked_n'], 'notes': u['notes'], 'focus': u['focus'], 'before_focus': u['before_focus'],
                  'last_run_id': u['run_id'] or None, 'last_start_utc': u['claimed_at_utc'] or None,
                  'last_end_utc': u['finished_at_utc'] or None} for u in p['units']]
        st = [dict(s) for s in p['stories']]
        return {'env': 'rehearsal', 'assignments': 0, 'slot_log': 0, 'load_events': len(units) + len(p['holds']) + 1,
                'units': units, 'state': {'round_cap': 88, 'round_base': 80, 'paused': True},
                'prescreen_seen': [{'story_id': i, 'assignment_id': 'before-cutover', 'done': True} for i in p['prescreen_done']], 'holds': list(p['holds']), 'slots': ['19:45'],
                'candidates_all': oracle.prescreen_candidates(st, p['prescreen_done']),
                'candidates_free': oracle.prescreen_candidates(st, p['prescreen_done'], holds=p['holds']),
                'choose': {'kind': 'story', 'unit_id': 'ST-MN01-1927'}, 'stories': st}

    def test_a_correct_load_passes_and_each_change_is_named(self):
        p = lq.plan_load(self.args())
        good = self.db_like(p)
        self.assertEqual(lq.verify(p, good, ['19:45'], 'rehearsal')[0], [])
        for change, msg in ((lambda d: d['units'][0].__setitem__('notes', 'x'), 'ST-S-1927 notes'),
                            (lambda d: d['units'].pop(), 'units: database 5'),
                            (lambda d: d['state'].__setitem__('paused', False), 'not paused'),
                            (lambda d: d['prescreen_seen'].pop(), 'prescreen_seen'),
                            (lambda d: d['holds'].pop(), 'holds'),
                            (lambda d: d['candidates_free'].reverse(), 'candidates_free'),
                            (lambda d: d['choose'].__setitem__('unit_id', 'ST-MN02-1852'), 'next pick'),
                            (lambda d: d.pop('candidates_free'), 'lacks'),
                            (lambda d: d['prescreen_seen'][0].__setitem__('assignment_id', 'A1'), 'not finished before-cutover'),
                            # the reviewer's case: a row the database misses as pending (tab before the part) is caught
                            (lambda d: d.__setitem__('env', 'production'), 'not rehearsal'),
                            (lambda d: d.__setitem__('assignments', 1), 'assignments'),
                            (lambda d: d.__setitem__('stories', []), 'live STORIES differ'),
                            (lambda d: d.__setitem__('stories', [x for x in d['stories'] if x['story_id'] != 'ST1090']), 'held ids not among'),
                            (lambda d: d['stories'].append({'story_id': 'ST1200', 'notes': 'lead y |\tpending hand-read',
                                                            'added': '2026-10-01'}), 'candidates_all')):
            d = copy.deepcopy(good)
            change(d)
            self.assertTrue(any(msg in b for b in lq.verify(p, d, ['19:45'], 'rehearsal')[0]), msg)


class Wayback(unittest.TestCase):
    def snap(self, **kw):
        s = {'env': 'rehearsal', 'fence': {'closed': True, 'final_queue_event': 40}, 'max_queue_event': 40,
             'state': {'round_cap': 81, 'round_base': 80, 'paused': False}, 'round_count': 80,
             'units': [{'unit_id': 'ST-MN02-1852', 'zone': 'MN02', 'year': 1852, 'sheet_order': 2, 'status': 'open', 'runs': 0,
                        'zero_runs': 0, 'attempts': 0, 'blocked_n': 0, 'notes': '', 'focus': '', 'before_focus': '',
                        'last_run_id': None, 'last_start_utc': None, 'last_end_utc': None, 'delights': 0, 'records': 3}],
             'choose': {'kind': 'story', 'unit_id': 'ST-MN02-1852'}, 'candidates_free': [], 'prescreen_done': [],
             'finished_by_skips': [], 'holds': [], 'open_assignments': []}
        s.update(kw)
        return s

    def test_rows_refuse_an_open_fence_or_a_later_event(self):
        with self.assertRaisesRegex(wq.WaybackError, 'open'):
            wq.tab_rows(self.snap(fence={'closed': False}), 'rehearsal')
        with self.assertRaisesRegex(wq.WaybackError, 'after the fence'):
            wq.tab_rows(self.snap(max_queue_event=41), 'rehearsal')
        with self.assertRaisesRegex(wq.WaybackError, 'the target is production'):
            wq.tab_rows(self.snap(), 'production')

    def test_rows_and_check(self):
        rows = wq.tab_rows(self.snap(), 'rehearsal')
        self.assertEqual(rows[0][15], '81')
        self.assertEqual(rows[1][:5], ['ST-MN02-1852', 'MN02', '1852', 'open', '0'])
        self.assertEqual(rows[1][10:12], ['0', '3'])
        runlog = [{'time_utc': 't', 'run_id': f'r{i}', 'unit_id': 'ST-MN01-1852', 'note': 'story-run: x'} for i in range(80)]
        bad, _ = wq.check(self.snap(), rows, runlog, [], rows, 'rehearsal')
        self.assertEqual(bad, [])
        bad, _ = wq.check(self.snap(), rows, runlog[1:], [], rows, 'rehearsal')
        self.assertTrue(any('round count' in b for b in bad))
        t = copy.deepcopy(rows)
        t[1][3] = 'done'
        bad, _ = wq.check(self.snap(), t, runlog, [], rows, 'rehearsal')
        self.assertTrue(any('read-back' in b for b in bad))
        t2 = copy.deepcopy(rows)
        t2[1].append('stray in column Q')
        bad, _ = wq.check(self.snap(), t2, runlog, [], rows, 'rehearsal')
        self.assertTrue(any('read-back' in b for b in bad))
        bad, _ = wq.check(self.snap(), t, runlog, [], t, 'rehearsal')    # tab and rows changed together: still caught
        self.assertTrue(any('not the rows this snapshot makes' in b for b in bad))
        self.assertTrue(any(b.startswith('next:') for b in bad))

    def test_skip_finished_ids_are_named_not_counted(self):
        st = [{'story_id': 'ST2001', 'notes': 'pending hand-read', 'added': '2026-11-01'},
              {'story_id': 'ST2002', 'notes': 'pending hand-read', 'added': '2026-11-02'}]
        runlog = [{'time_utc': 't', 'run_id': f'r{i}', 'unit_id': 'ST-MN01-1852', 'note': 'story-run: x'} for i in range(81)]
        s = self.snap(round_count=81, finished_by_skips=['ST2001'], candidates_free=['ST2002'],
                      choose={'kind': 'prescreen', 'prescreen_ids': ['ST2002'], 'district_pick': 'ST-MN02-1852'})
        rows = wq.tab_rows(s, 'rehearsal')
        bad, notes = wq.check(s, rows, runlog, st, rows, 'rehearsal')
        self.assertEqual(bad, [])
        self.assertTrue(any('ST2001' in n for n in notes))


if __name__ == '__main__':
    unittest.main()
