// Plan 47 stage 4 part 2 PR B: the queue tick (queue.gs) under fake Apps Script services, a fake clock and a fake
// queue door. Numbers refer to part 2 draft 11 test 10 and section 9 scenarios; amendment 1 draft 8 M5 and m3.
// The real door (0010) is in queue.db.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld, loadAll } from './shim.mjs';

const FOLDERS = ['results', 'results/done', 'results/stopped', 'edits', 'edits/done', 'edits/stopped',
  'queue-edits', 'queue-edits/stopped', 'assignments', 'assignments/stopped', 'reports', 'overnight'];
const MIN = 60000;
// Dec 10 2026, New York: 7:45pm = 00:45Z Dec 11
const SLOTS = ['2026-12-11T00:45:00Z', '2026-12-11T01:45:00Z', '2026-12-11T02:45:00Z', '2026-12-11T03:45:00Z', '2026-12-11T04:45:00Z'];
const iso = ms => new Date(ms).toISOString().replace('.000Z', 'Z');

// a fake queue door: a small model of next_assignment and put_queue_edit, plus overrides per function
function fakeQueue(w, { paused = false, idle = false, slots = SLOTS, open = null } = {}) {
  const d = { paused, idle, slots, open, decided: new Set(), num: 0, calls: [], override: {}, edits: [], wakes: 0, cap: 8 };
  const handed = (kind, s) => ({ assignment_id: `A${++d.num}`, kind, slot_utc: s, expires_utc: iso(Date.parse(s) + 45 * MIN),
    made_utc: iso(w.clock.t), ...(kind === 'story'
      ? { unit: { unit_id: 'ST-MN12-1852', zone: 'MN12', year: 1852, status: 'partial', runs: 2, focus: '', left_to_do: 'Pfaff' } }
      : { prescreen_ids: ['ST943', 'ST945'] }) });
  // like the database: the next 48 hours of slots (tomorrow's too)
  const next48 = () => d.slots.concat(d.slots.map(x => iso(Date.parse(x) + 24 * 60 * MIN))).filter(s => Date.parse(s) >= w.clock.t && Date.parse(s) <= w.clock.t + 48 * 60 * MIN);
  const answer = (ans, assignment = null) => ({ status: 'PASS', answer: ans, assignment, slots: next48(),
    paused: d.paused, paused_changed_utc: '2026-12-10T12:00:00Z', idle: d.idle, idle_reason: d.idle ? 'nothing: queue finished' : null,
    status_text: 'units ...' });
  d.handle = (fn, args) => {
    d.calls.push({ fn, args, at: w.clock.t });
    if (d.override[fn]) { const r = d.override[fn](args, d); if (r !== undefined) return r; }
    if (fn === 'put_queue_edit') {
      d.edits.push(args.file_name);
      const j = JSON.parse(args.content);
      for (const ch of j.changes) if (ch.op === 'setting' && ch.key === 'paused') d.paused = ch.new === 'true';
      if (d.paused && d.open && Date.parse(d.open.slot_utc) > w.clock.t) d.open = null;
      return { status: 'PASS', reason: null, applied: j.changes.length, paused: d.paused };
    }
    if (fn === 'next_assignment') {
      const now = w.clock.t;
      if (d.open && now > Date.parse(d.open.expires_utc)) d.open = null;
      if (d.open) return answer('open', d.open);
      if (d.paused) return answer('paused');
      const s = d.slots.find(x => now >= Date.parse(x) - 40 * MIN && now <= Date.parse(x) + 2 * MIN && !d.decided.has(x));
      if (!s) return answer('summary');
      d.decided.add(s);
      if (d.idle) return answer('nothing: queue finished');
      d.open = handed(d.kind || 'story', s);
      return answer('assigned', d.open);
    }
    throw new Error('fake door: ' + fn);
  };
  return d;
}

function world({ props = {}, now = '2026-12-10T18:00:00Z', ...door } = {}) {
  const w = makeWorld({ now, props });
  const F = {};
  for (const k of FOLDERS) F[k] = w.makeFolder(k);
  F['queue-edits/done'] = w.makeFolder('done', F['queue-edits'].getId());
  F['assignments/done'] = w.makeFolder('done', F['assignments'].getId());
  const ctx = loadAll(w, ['export.gs', 'queue.gs']);
  const d = fakeQueue(w, door);
  const s = {
    w, F, ctx, d, msLeft: 200000, awake: false, copyFresh: true, copyFreshUtc: '2026-12-10T17:00:00Z', pendingResults: [], scanComplete: true, pendingEdits: 0, editsScanComplete: true,
    later: m => { w.clock.t += m * MIN; },
    at: t => { w.clock.t = Date.parse(t); },
    drop: (name, body, k = 'queue-edits') => w.makeFile(F[k], name, typeof body === 'string' ? body : JSON.stringify(body)),
    names: k => [...w.files.values()].filter(f => f.kind === 'file' && !f.trashed && f.parents.has(F[k].getId())).map(f => f.name).sort(),
    file: (k, n) => [...w.files.values()].find(f => f.kind === 'file' && f.parents.has(F[k].getId()) && f.name === n),
    calls: fn => d.calls.filter(c => !fn || c.fn === fn),
  };
  // one tick, as writer.gs would call it; the door charges a wake unless awake (contract G1)
  s.tick = (over = {}) => {
    let woke = false;
    const c = {
      door: (fn, args) => {
        if (!s.awake && !woke) { if (d.wakes >= d.cap) return { budget: 'refused' }; d.wakes++; woke = true; }
        const r = d.handle(fn, args);
        w.clock.t += d.callMs || 300;
        return r;
      },
      env: 'local', folders: Object.fromEntries(Object.entries(F).map(([k, f]) => [k, f.getId()])),
      nowUtc: new Date(w.clock.t).toISOString(), msLeft: () => s.msLeft, wakeLeft: () => Math.max(0, d.cap - d.wakes),
      awake: s.awake, copyFresh: s.copyFresh, copyFreshUtc: s.copyFreshUtc, pendingResults: s.pendingResults, scanComplete: s.scanComplete,
      pendingEdits: s.pendingEdits, editsScanComplete: s.editsScanComplete,
      ...over,
    };
    return s.ctx.queueTick_(c);
  };
  // the cache as the load leaves it: what the first answer would say
  s.prime = (over = {}) => {
    Object.assign(w.props, { 'q47.slots': JSON.stringify(d.slots), 'q47.paused': JSON.stringify(d.paused), 'q47.idle': JSON.stringify(d.idle), ...over });
  };
  return s;
}
const qpause = (v, extra = {}) => ({ format: 'nyc-qedit/1', editor: 'stephen', why: 'w', changes: [{ op: 'setting', key: 'paused', old: String(!v), new: String(v) }], ...extra });
const qedit = (n = 1) => ({ format: 'nyc-qedit/1', editor: 'stephen', why: 'w',
  changes: Array.from({ length: n }, () => ({ op: 'setting', key: 'round_cap', old: '88', new: '94' })) });

test('10: a quiet paused day makes no Neon call and no Drive write; the tick returns the seven fields', () => {
  const s = world({ paused: true });
  s.prime();
  for (let i = 0; i < 6; i++) {
    const r = s.tick();
    assert.deepEqual(Object.keys(r).sort(), ['alarmText', 'capHit', 'nextDueUtc', 'openUntilUtc', 'statusText', 'tickComplete', 'tickMs']);
    assert.equal(r.capHit, false); assert.equal(r.alarmText, '');
    s.later(10);
  }
  assert.equal(s.calls().length, 0);
  assert.match(s.tick().statusText, /^paused/);
});

test('10, S20: an unpause file waiting while paused gets its own wake at the first run that sees it; the hand-out follows', () => {
  const s = world({ paused: true });
  s.prime();
  s.at('2026-12-11T00:10:00Z');   // 7:10pm, inside the 7:45pm slot window
  s.drop('qpause__20261210-1905__stephen.json', qpause(false));
  const r = s.tick();
  assert.deepEqual(s.calls().map(c => c.fn), ['put_queue_edit', 'next_assignment']);
  assert.deepEqual(s.names('queue-edits/done'), ['qpause__20261210-1905__stephen.json']);
  assert.deepEqual(s.names('assignments'), ['assignment__A1.json']);
  assert.equal(s.d.wakes, 1);
  assert.match(r.statusText, /running/);
  const f = JSON.parse(s.file('assignments', 'assignment__A1.json').bytes.toString());
  assert.deepEqual(Object.keys(f), ['format', 'assignment_id', 'kind', 'slot_utc', 'expires_utc', 'made_utc', 'unit']);
  assert.equal(f.format, 'nyc-assignment/1'); assert.equal(f.slot_utc, SLOTS[0]);
});

test('10: an unpause whose first try is RETRY waits 30 minutes for its next own wake; nextDueUtc is set meanwhile', () => {
  const s = world({ paused: true });
  s.prime();
  s.drop('qpause__20261210-1300__stephen.json', qpause(false));
  s.d.override.put_queue_edit = () => ({ status: 'RETRY', reason: 'lock timeout' });
  let r = s.tick();
  assert.equal(s.calls('put_queue_edit').length, 1);
  assert.equal(s.calls('next_assignment').length, 0, 'a pause file still waits: no hand-out call');
  assert.equal(r.nextDueUtc, '2026-12-10T18:30:00.000Z');
  s.later(10); r = s.tick();
  assert.equal(s.calls('put_queue_edit').length, 1, 'no try inside the 30 minutes');
  delete s.d.override.put_queue_edit;
  s.later(21); r = s.tick();
  assert.equal(s.calls('put_queue_edit').length, 2);
  assert.equal(s.d.paused, false);
});

test('10: paused with under 5 wakes left, a queue edit gets no own wake; an unpause with exactly 1 left uses it; with 0 it says so', () => {
  let s = world({ paused: true });
  s.prime();
  s.d.wakes = 4;                                  // 4 left
  s.drop('qedit__20261210-1300__stephen.json', qedit());
  let r = s.tick();
  assert.equal(s.calls().length, 0);
  assert.match(r.statusText, /wakes are kept for slots/);
  s = world({ paused: true }); s.prime();
  s.d.wakes = 7;                                  // 1 left
  s.drop('qpause__20261210-1300__stephen.json', qpause(false));
  s.tick();
  assert.equal(s.calls('put_queue_edit').length, 1);
  s = world({ paused: true }); s.prime();
  s.d.wakes = 8;                                  // 0 left
  s.drop('qpause__20261210-1300__stephen.json', qpause(false));
  r = s.tick();
  assert.equal(s.calls().length, 0);
  assert.match(r.statusText, /unpause waits for tomorrow/);
});

test('10: while not paused, at most 3 own edit wakes a day; the 4th edit rides the next slot call', () => {
  const s = world();
  s.prime();
  for (let i = 0; i < 4; i++) {
    s.drop(`qedit__20261210-130${i}__stephen.json`, qedit());
    s.tick();
    s.later(15);
  }
  assert.equal(s.calls('put_queue_edit').length, 3);
  assert.match(s.tick().statusText, /3 edit wakes used today/);
  s.at('2026-12-11T00:10:00Z');
  s.tick();
  assert.equal(s.calls('put_queue_edit').length, 4, 'the 4th edit goes with the rule b call');
  const order = s.d.calls.slice(-2).map(c => c.fn);
  assert.deepEqual(order, ['put_queue_edit', 'next_assignment']);
});

test('10, S1: a normal story night is 1 wake; no rule b call again before the cached expiry + 1 minute', () => {
  const s = world();
  s.prime();
  s.at('2026-12-11T00:05:00Z');                   // S - 40
  s.tick();
  assert.equal(s.d.wakes, 1);
  for (let i = 0; i < 6; i++) { s.later(10); s.tick(); }   // to S + 20: the open assignment is cached
  assert.equal(s.d.wakes, 1);
  // the run's result arrives at S + 30 (part 1 applies it); its hand-out waits for the next window
  s.d.open = null;
  s.at('2026-12-11T01:00:00Z'); s.tick();         // 1:00Z: no window open (next slot 01:45Z): no call
  assert.equal(s.d.wakes, 1);
});

test('10, S3: an all-dead night is exactly 5 wakes, none before the cached expires_utc + 1 minute', () => {
  const s = world();
  s.prime();
  s.at('2026-12-11T00:05:00Z');
  for (let t = Date.parse('2026-12-11T00:05:00Z'); t <= Date.parse('2026-12-11T05:00:00Z'); t += 10 * MIN) { s.w.clock.t = t; s.tick(); }
  // each hand-out call after the first comes only once the previous assignment's expiry + 1 minute has passed
  const na = s.calls('next_assignment');
  for (let i = 1; i < na.length; i++) {
    const prev = SLOTS[i - 1];
    assert.ok(na[i].at >= Date.parse(prev) + 46 * MIN, `call ${i + 1} at ${iso(na[i].at)}`);
  }
  assert.equal(s.d.wakes, 5);
  assert.equal(s.d.num, 5);
  assert.deepEqual(s.names('assignments'), ['assignment__A5.json']);
  assert.equal([...s.w.files.values()].filter(f => f.kind === 'file' && f.parents.has(s.F['assignments/done'].getId())).length, 4);
});

test('10, S21: a stale copy costs at most 1 wake per slot window until copyFreshUtc is newer than staleSeenUtc', () => {
  const s = world();
  s.prime();
  s.d.override.next_assignment = () => ({ status: 'PASS', answer: 'wait: copy not fresh', assignment: null, slots: SLOTS, paused: false, idle: false });
  s.at('2026-12-11T00:05:00Z');
  for (let i = 0; i < 4; i++) { s.tick(); s.later(10); }
  assert.equal(s.d.wakes, 1);
  assert.ok(s.w.props['q47.staleSeenUtc']);
  delete s.d.override.next_assignment;
  s.copyFreshUtc = iso(s.w.clock.t);              // part 1 copied the tabs after the wait answer
  s.tick();
  assert.equal(s.d.wakes, 2);
  assert.deepEqual(s.names('assignments'), ['assignment__A1.json']);
});

test('10: a stopped tab (copy not fresh) makes 0 wakes and says why', () => {
  const s = world();
  s.prime();
  s.copyFresh = false;
  s.at('2026-12-11T00:10:00Z');
  const r = s.tick();
  assert.equal(s.d.wakes, 0);
  assert.match(r.statusText, /slot held back: copy not fresh/);
});

test('10: a transport error at S - 40 stops the tick for the run; the next run still gets the slot', () => {
  const s = world();
  s.prime();
  s.d.override.next_assignment = () => ({ transport: 'HTTP 502' });
  s.at('2026-12-11T00:05:00Z');
  const r = s.tick();
  assert.match(r.statusText, /transport error/);
  delete s.d.override.next_assignment;
  s.later(10); s.tick();
  assert.deepEqual(s.names('assignments'), ['assignment__A1.json']);
});

test('10: rule d at most once a day (no future slot cached, not paused or idle)', () => {
  const s = world();
  s.prime({ 'q47.slots': '[]' });
  for (let i = 0; i < 5; i++) { s.tick(); s.later(10); }
  assert.equal(s.calls('next_assignment').length, 1);
});

test('10, S5: a missing assignment file is rewritten from the cache with 0 Neon calls', () => {
  const s = world();
  s.prime();
  s.at('2026-12-11T00:05:00Z');
  s.tick();
  const f = s.file('assignments', 'assignment__A1.json'); const bytes = f.bytes.toString();
  f.trashed = true;
  s.later(10);
  const before = s.calls().length;
  s.tick();
  assert.equal(s.calls().length, before);
  assert.equal(s.file('assignments', 'assignment__A1.json').bytes.toString(), bytes);
});

test('10, rule 7: a cancelled assignment\'s file moves to done before the new answer is acted on', () => {
  const s = world();
  s.prime();
  s.at('2026-12-11T00:05:00Z');
  s.tick();
  s.drop('qpause__20261210-1910__stephen.json', qpause(true));
  s.awake = true; s.later(1);
  s.tick();
  assert.deepEqual(s.names('assignments'), []);
  assert.equal(s.d.paused, true);
  assert.equal(JSON.parse(s.w.props['q47.paused']), true);
});

test('10: a refused budget is reported and stops the tick', () => {
  const s = world();
  s.prime();
  s.d.wakes = 8;
  s.at('2026-12-11T00:05:00Z');
  const r = s.tick();
  assert.match(r.statusText, /wake budget used up/);
  assert.equal(s.calls().length, 0);
});

test('10: stop notes after paused_changed_utc and in the last 24 hours raise alarmText while paused; old ones do not; never opened', () => {
  const s = world({ paused: true });
  s.prime({ 'q47.pausedChangedUtc': '2026-12-10T12:00:00Z' });
  const old = s.drop('stop__run-20261210T110000Z.json', '{}', 'overnight'); old.created = Date.parse('2026-12-10T11:00:00Z');
  const elsewhere = s.drop('stop__run-20261210T130000Z.json', '{}', 'reports'); elsewhere.created = Date.parse('2026-12-10T13:00:00Z');
  const fresh = s.drop('stop__run-20261210T140000Z.json', '{}', 'overnight'); fresh.created = Date.parse('2026-12-10T14:00:00Z');
  s.w.readError = f => /^stop__/.test(f.name);    // reading a stop note's content would throw
  let r = s.tick();
  assert.equal(r.alarmText, 'paused but a night run fired at 2026-12-10T14:00:00.000Z');
  s.later(24 * 60);
  r = s.tick();
  assert.equal(r.alarmText, '', 'a day later the note is old');
});

test('10, S24, S25: one listing; pause files first, then edits oldest first; at most 3 edits a call, the rest next run in order', () => {
  const s = world({ paused: true });
  s.prime();
  for (let i = 1; i <= 4; i++) { const f = s.drop(`qedit__20261210-120${i}__stephen.json`, qedit()); f.created = Date.parse('2026-12-10T12:00:00Z') + i * MIN; }
  const p = s.drop('qpause__20261210-1300__stephen.json', qpause(false)); p.created = Date.parse('2026-12-10T13:00:00Z');
  s.tick();
  assert.deepEqual(s.d.edits, ['qpause__20261210-1300__stephen.json', 'qedit__20261210-1201__stephen.json', 'qedit__20261210-1202__stephen.json']);
  assert.equal(s.w.searches.filter(x => x.folder === 'queue-edits').length, 1);
  s.later(10); s.tick();
  assert.deepEqual(s.d.edits.slice(3), ['qedit__20261210-1203__stephen.json', 'qedit__20261210-1204__stephen.json']);
});

test('10: over 200 waiting files sets capHit and a status line', () => {
  const s = world({ paused: true });
  s.prime();
  for (let i = 0; i < 205; i++) s.drop(`qedit__20261210-1200__e${i}.json`, qedit());
  const r = s.tick();
  assert.equal(r.capHit, true);
  assert.match(r.statusText, /more than 200 files/);
  assert.equal(r.tickComplete, false, 'a cap hit that does not throw still leaves the tick unfinished (final review m1)');
});

test('10, S28, S29: a pending result or an incomplete results scan stops next_assignment under rules a and b; it resumes after', () => {
  const s = world();
  s.prime();
  s.at('2026-12-11T00:05:00Z');
  s.pendingResults = ['A7'];
  let r = s.tick();
  assert.equal(s.calls('next_assignment').length, 0);
  assert.match(r.statusText, /slot held back: result waiting: A7/);
  s.awake = true; s.later(5); s.tick();
  assert.equal(s.calls('next_assignment').length, 0, 'rule a: still no hand-out');
  s.awake = false; s.pendingResults = []; s.scanComplete = false; s.later(5); r = s.tick();
  assert.equal(s.calls('next_assignment').length, 0);
  assert.match(r.statusText, /results folder not fully listed/);
  s.scanComplete = true; s.later(5); s.tick();
  assert.equal(s.calls('next_assignment').length, 1);
});

test('S26b, S26c: a refused pause keeps blocking hand-outs and is named in alarmText until dismissed to stopped/seen', () => {
  const s = world({ paused: true });
  s.prime();
  s.d.override.put_queue_edit = () => ({ status: 'STOPPED', reason: 'change 1: old value of paused is "false", the file says "true"' });
  s.drop('qpause__20261210-1300__stephen.json', qpause(false));
  let r = s.tick();
  assert.deepEqual(s.names('queue-edits/stopped'), ['qpause__20261210-1300__stephen.json']);
  assert.match(r.alarmText, /pause request refused: qpause__20261210-1300__stephen.json/);
  s.d.paused = false; s.prime({ 'q47.paused': 'false' });
  s.at('2026-12-11T00:10:00Z');
  r = s.tick();
  assert.equal(s.calls('next_assignment').length, 0, 'the refused pause still blocks');
  assert.match(r.alarmText, /pause request refused/);
  // Claude dismisses it: out of queue-edits/stopped (into its seen subfolder)
  const seen = s.w.makeFolder('seen', s.F['queue-edits/stopped'].getId());
  s.file('queue-edits/stopped', 'qpause__20261210-1300__stephen.json').moveTo(seen);
  s.later(1); r = s.tick();
  assert.equal(r.alarmText, '');
  assert.equal(s.calls('next_assignment').length, 1);
});

test('code panel: a misnamed file in queue-edits is never sent and is named in the status and alarm text', () => {
  const s = world({ paused: true });
  s.prime();
  s.drop('qpause_20261210-1300__stephen.json', qpause(false));      // one underscore
  s.drop('Copy of qedit__20261210-1300__stephen.json', qedit());
  const r = s.tick();
  assert.equal(s.calls().length, 0);
  assert.match(r.alarmText, /queue-edits file not read \(name must start qedit__ or qpause__\): Copy of qedit__20261210-1300__stephen.json/);
  assert.match(r.alarmText, /qpause_20261210-1300__stephen.json/);
  assert.match(r.statusText, /misnamed in queue-edits/);
});

test('10: the 5 s cap is checked before each call; a slow call over the cap still has its answer handled, then the run stops', () => {
  const s = world({ paused: true });
  s.prime();
  for (let i = 1; i <= 3; i++) s.drop(`qedit__20261210-120${i}__stephen.json`, qedit());
  s.d.callMs = 6000;                              // one call takes 6 s
  const r = s.tick();
  assert.equal(s.calls('put_queue_edit').length, 1);
  assert.deepEqual(s.names('queue-edits/done').length, 0);
  assert.equal([...s.w.files.values()].filter(f => f.kind === 'file' && f.parents.has(s.F['queue-edits/done'].getId())).length, 0,
    'the move after the slow call is itself a Drive call past the cap: it waits');
  assert.equal(r.capHit, true);
  s.d.callMs = 300; s.later(10); s.tick();
  assert.equal(s.d.edits.filter(n => n === 'qedit__20261210-1201__stephen.json').length, 1, 'the unmoved file waits 30 minutes');
  s.later(21); s.tick();
  assert.equal(s.d.edits.filter(n => n === 'qedit__20261210-1201__stephen.json').length, 2, 'sent again: ALREADY on the real door, then moved');
});

test('S22: a writer run 9 minutes late and one skipped still decide the slot inside S - 40 to S + 2; two skipped plus one late lose it', () => {
  let s = world(); s.prime();
  s.at('2026-12-11T00:14:00Z'); s.tick();         // runs at S-40 skipped, S-31 is 9 minutes late
  assert.equal(s.d.num, 1);
  s = world(); s.prime();
  s.at('2026-12-11T00:48:00Z'); s.tick();         // S + 3: past the window
  assert.equal(s.d.num, 0);
  assert.equal(s.calls('next_assignment').length, 0);
});

test('m3 (amendment 1): the assignment file carries the unit object exactly as the database handed it (empty texts under the cut)', () => {
  const s = world(); s.prime();
  s.d.override.next_assignment = (a, d) => {
    const h = { assignment_id: 'A1', kind: 'story', slot_utc: SLOTS[0], expires_utc: '2026-12-11T01:30:00Z', made_utc: '2026-12-11T00:05:00Z',
      unit: { unit_id: 'ST-MN12-1852', zone: 'MN12', year: 1852, status: 'partial', runs: 2, focus: '', left_to_do: '' } };
    return { status: 'PASS', answer: 'assigned', assignment: h, slots: SLOTS, paused: false, idle: false };
  };
  s.at('2026-12-11T00:05:00Z'); s.tick();
  const f = JSON.parse(s.file('assignments', 'assignment__A1.json').bytes.toString());
  assert.deepEqual(f.unit, { unit_id: 'ST-MN12-1852', zone: 'MN12', year: 1852, status: 'partial', runs: 2, focus: '', left_to_do: '' });
  assert.equal(JSON.stringify(f).includes('ST1408'), false);
});

test('M5 (amendment 1): an idle answer writes no assignment file and keeps no cached assignment', () => {
  const s = world({ idle: true }); s.prime({ 'q47.idle': 'false' });
  s.at('2026-12-11T00:05:00Z');
  const r = s.tick();
  assert.equal(s.calls('next_assignment').length, 1);
  assert.deepEqual(s.names('assignments'), []);
  assert.equal(s.w.props['q47.open'], undefined);
  assert.match(r.statusText, /idle: nothing: queue finished/);
  s.later(10); s.tick();
  assert.equal(s.calls('next_assignment').length, 1, 'idle: no more wakes');
});

// ---- fresh review 1 (PR B): each test failed on the first queue.gs ----

test('review B1, S16: a pause applied while the handout gate is shut still moves the cancelled assignment file at once; no rewrite while paused', () => {
  const s = world();
  s.prime();
  s.at('2026-12-11T00:05:00Z');
  s.tick();
  assert.deepEqual(s.names('assignments'), ['assignment__A1.json']);
  s.drop('qpause__20261210-1910__stephen.json', qpause(true));
  s.pendingResults = ['A0'];                      // the gate is shut: no next_assignment this run
  s.later(5); s.tick();
  assert.equal(s.calls('next_assignment').length, 1);
  assert.deepEqual(s.names('assignments'), []);
  assert.equal(s.w.props['q47.open'], undefined);
  s.later(40); s.tick();
  assert.deepEqual(s.names('assignments'), [], 'never rewritten while paused');
});

test('review M2: a pause file the listing sees but the search has not indexed still blocks the hand-out and is sent first', () => {
  const s = world();
  s.prime();
  s.w.searchError = () => false;
  const realSearch = s.F['queue-edits'].searchFiles;
  s.F['queue-edits'].searchFiles = () => ({ hasNext: () => false, next: () => null });   // search lags: finds nothing
  s.drop('qedit__20261210-1800__stephen.json', qedit());
  s.drop('qpause__20261210-1905__stephen.json', qpause(true));
  s.at('2026-12-11T00:10:00Z');
  s.awake = true;
  s.tick();
  assert.equal(s.d.edits[0], 'qpause__20261210-1905__stephen.json');
  assert.deepEqual(s.names('assignments'), []);
  s.F['queue-edits'].searchFiles = realSearch;
});

test('review M3: a Drive error after an answer still saves the cache: no second wake for the same assignment; rule d stays once a day', () => {
  const s = world();
  s.prime();
  s.at('2026-12-11T00:05:00Z');
  const real = s.F.assignments.createFile;
  s.F.assignments.createFile = () => { throw new Error('Drive create failed'); };
  let r = s.tick();
  assert.match(r.statusText, /tick stopped: Drive create failed/);
  assert.equal(JSON.parse(s.w.props['q47.open']).assignment_id, 'A1');
  s.F.assignments.createFile = real;
  s.later(10); s.tick();
  assert.equal(s.d.wakes, 1);
  assert.deepEqual(s.names('assignments'), ['assignment__A1.json'], 'rewritten from the saved cache');
  const t = world(); t.prime({ 'q47.slots': '[]' });
  t.F.assignments.getFiles = () => { throw new Error('Drive listing failed'); };
  for (let i = 0; i < 3; i++) { t.tick(); t.later(10); }
  assert.equal(t.d.wakes, 1, 'rule d once a day even when the run fails after the call');
});

test('review M4: a failed listing keeps every 30-minute backoff', () => {
  const s = world({ paused: true });
  s.prime();
  s.d.override.put_queue_edit = () => ({ status: 'RETRY', reason: 'lock timeout' });
  s.drop('qedit__20261210-1300__stephen.json', qedit());
  s.tick();
  assert.equal(s.calls('put_queue_edit').length, 1);
  const real = s.F['queue-edits'].getFiles;
  s.F['queue-edits'].getFiles = () => { throw new Error('Drive listing failed'); };
  s.later(5); s.tick();
  s.F['queue-edits'].getFiles = real;
  s.later(5); s.tick();
  assert.equal(s.calls('put_queue_edit').length, 1, 'still in backoff at +10 minutes');
});

test('review m5, 10: with 0 wakes left an unpause is not tried and nextDueUtc is the next day\'s first writer run (6:45am New York)', () => {
  const s = world({ paused: true });
  s.prime();
  s.d.wakes = 8;
  s.drop('qpause__20261210-1300__stephen.json', qpause(false));
  const r = s.tick();
  assert.equal(r.nextDueUtc, '2026-12-11T11:45:00.000Z');
});

test('review m6: the file records stay under 2 KB with many files in backoff', () => {
  const s = world({ paused: true });
  s.prime();
  s.d.override.put_queue_edit = () => ({ status: 'RETRY', reason: 'lock timeout' });
  s.d.cap = 1000;
  for (let i = 0; i < 60; i++) s.drop(`qedit__20261210-1200__e${i}.json`, qedit());
  for (let i = 0; i < 25; i++) { s.tick(); s.later(10); }
  const keys = Object.keys(s.w.props).filter(k => k.startsWith('q47.files'));
  assert.ok(keys.length >= 1);
  for (const k of keys) assert.ok(s.w.props[k].length < 2048, k + ' ' + s.w.props[k].length);
});

// ---- fresh review 2 (PR B): each test failed on the second queue.gs ----

test('review 2 P1: slow pause call: cancelled assignment file stranded, cache forgets it', () => {
  const s = world(); s.prime();
  s.at('2026-12-11T00:05:00Z'); s.tick();
  assert.deepEqual(s.names('assignments'), ['assignment__A1.json']);
  s.drop('qpause__20261210-1910__stephen.json', qpause(true));
  s.d.callMs = 6000; s.later(5);
  const r = s.tick();
  s.d.callMs = 300;
  s.d.wakes = 5; // only 3 wakes left today: rule c for a pause(true) file not allowed
  s.later(10); const r2 = s.tick();
  // at the slot: the night run finds a cancelled assignment file
  assert.deepEqual(s.names('assignments'), [], 'cancelled file should not remain');
});

test('review 2 P1b: done folder move failure after pause: file stranded', () => {
  const s = world(); s.prime();
  s.at('2026-12-11T00:05:00Z'); s.tick();
  s.drop('qpause__20261210-1910__stephen.json', qpause(true));
  s.w.moveError = (f, dest) => f.name.startsWith('assignment__');
  s.later(5); s.tick();
  s.w.moveError = null;
  for (let i=0;i<3;i++){ s.later(10); s.tick(); }
  assert.deepEqual(s.names('assignments'), []);
});

test('review 2 P2: a transport error on a paused edit wake clears the stop-note alarm', () => {
  const s = world({ paused: true });
  s.prime({ 'q47.pausedChangedUtc': '2026-12-10T12:00:00Z' });
  const n = s.drop('stop__run-x.json', '{}', 'overnight'); n.created = Date.parse('2026-12-10T14:00:00Z');
  let r = s.tick();
  assert.match(r.alarmText, /night run fired/);
  s.drop('qedit__20261210-1500__stephen.json', qedit());
  s.d.override.put_queue_edit = () => ({ transport: 'HTTP 502' });
  s.later(10); r = s.tick();
  assert.match(r.alarmText, /night run fired/, 'alarm lost: ' + JSON.stringify(r.alarmText));
});

test('review 2 P2b: a failed stopped-folder search drops the refused-pause alarm', () => {
  const s = world({ paused: false }); s.prime();
  s.drop('qpause__20261210-1300__stephen.json', qpause(true), 'queue-edits/stopped');
  let r = s.tick(); assert.match(r.alarmText, /pause request refused/);
  s.w.searchError = (f) => f.getId() === s.F['queue-edits/stopped'].getId();
  s.later(10); r = s.tick();
  assert.match(r.alarmText, /pause request refused/, 'alarm lost: ' + JSON.stringify(r.alarmText));
});

test('review 2 P3: record cap: a RETRY file is retried inside its 30-minute backoff', () => {
  const s = world({ paused: true }); s.prime();
  s.d.override.put_queue_edit = () => ({ status: 'RETRY', reason: 'lock timeout' });
  s.d.cap = 1000;
  for (let i = 0; i < 40; i++) s.drop(`qedit__20261210-1200__e${String(i).padStart(2,'0')}.json`, qedit());
  const sends = {};
  for (let i = 0; i < 12; i++) { s.tick(); s.later(1); }
  for (const c of s.calls('put_queue_edit')) (sends[c.args.file_name] ||= []).push(c.at);
  const early = Object.entries(sends).filter(([, t]) => t.some((x, k) => k && x - t[k-1] < 30*MIN));
  assert.equal(early.length, 0);
});

test('review 2 P3b: not paused, idle, 3 edit wakes used: a 4th edit (cap raise, S10) gets a nextDueUtc for tomorrow', () => {
  const s = world({ idle: true }); s.prime({ 'q47.idle': 'true', 'q47.slots': JSON.stringify(SLOTS) });
  s.at('2026-12-10T19:00:00Z');
  for (let i = 0; i < 4; i++) { s.drop(`qedit__20261210-140${i}__stephen.json`, qedit()); s.tick(); s.later(15); }
  const r = s.tick();
  assert.notEqual(r.nextDueUtc, null);
});

test('review 2 m4: a copied pause file ("Copy of qpause__...") is not sent but blocks hand-outs and raises the alarm', () => {
  const s = world(); s.prime();
  s.drop('Copy of qpause__20261210-1300__stephen.json', qpause(true));
  s.at('2026-12-11T00:10:00Z');
  const r = s.tick();
  assert.equal(s.calls().length, 0);
  assert.match(r.alarmText, /hand-outs blocked: Copy of qpause__/);
});

// ---- fresh review 3 (PR B): each test failed on the third queue.gs ----
test('review 3 P1: queue-edits listing fails while the search lags: a waiting pause file does not stop the hand-out', () => {
  const s = world(); s.prime();
  s.F['queue-edits'].searchFiles = () => ({ hasNext: () => false, next: () => null });   // search lag (review 1 M2)
  s.F['queue-edits'].getFiles = () => { throw new Error('Drive listing failed'); };
  s.drop('qpause__20261210-1905__stephen.json', qpause(true));
  s.at('2026-12-11T00:10:00Z');
  s.awake = true;
  const r = s.tick();
  assert.deepEqual(s.names('assignments'), [], 'handed out while a pause waits: ' + r.statusText);
});

test('review 3 P2: pause applied, then next_assignment transport error: cancelled file left in assignments though time remains', () => {
  const s = world(); s.prime();
  s.at('2026-12-11T00:05:00Z'); s.tick();
  assert.deepEqual(s.names('assignments'), ['assignment__A1.json']);
  s.drop('qpause__20261210-1910__stephen.json', qpause(true));
  s.d.override.next_assignment = () => ({ transport: 'HTTP 502' });
  s.later(5);
  const r = s.tick();
  assert.equal(r.capHit, false);
  assert.deepEqual(s.names('assignments'), [], 'cancelled file still readable by the 7:45 night run: ' + r.statusText);
});

test('review 3 P2b: pause applied, then a second edit transport error: cancelled file left', () => {
  const s = world(); s.prime();
  s.at('2026-12-11T00:05:00Z'); s.tick();
  s.drop('qpause__20261210-1910__stephen.json', qpause(true));
  s.drop('qedit__20261210-1911__stephen.json', qedit());
  const real = s.d.handle;
  s.d.override.put_queue_edit = (a) => a.file_name.startsWith('qedit') ? { transport: 'HTTP 502' } : undefined;
  s.later(5);
  const r = s.tick();
  assert.deepEqual(s.names('assignments'), [], 'cancelled file left: ' + r.statusText);
});

test('review 3 P3: a slow first pause search hits the cap: the refused-pause alarm vanishes for that run', () => {
  const s = world(); s.prime();
  s.drop('qpause__20261210-1300__stephen.json', qpause(true), 'queue-edits/stopped');
  let r = s.tick(); assert.match(r.alarmText, /pause request refused/);
  s.later(10);
  s.w.listMs = 5200;
  r = s.tick();
  s.w.listMs = 0;
  assert.match(r.alarmText, /pause request refused/, 'alarm lost: ' + JSON.stringify(r) );
});

test('review 3 P4: next_assignment RETRY inside a slot window: rule b re-calls every run', () => {
  const s = world(); s.prime();
  s.d.override.next_assignment = () => ({ status: 'RETRY', reason: 'lock timeout' });
  s.at('2026-12-11T00:05:00Z');
  for (let i = 0; i < 5; i++) { s.tick(); s.later(10); }
  assert.ok(s.d.wakes <= 2, 'wakes for one slot: ' + s.d.wakes);
});

// ---- Copilot review of PR 53 ----
test('Copilot 1: a queue edit file changed while its answer was on the way stays in queue-edits for the next run', () => {
  const s = world(); s.prime();
  const n = s.drop('qedit__20261210-1400__stephen.json', qedit());
  const real = s.d.handle;
  s.d.handle = (fn, args) => {
    const r = real(fn, args);
    if (fn === 'put_queue_edit') { n.bytes = Buffer.from(JSON.stringify(qedit(2)), 'utf8'); n.updated = s.w.clock.t + 1; }
    return r;
  };
  const r = s.tick();
  assert.deepEqual(s.names('queue-edits'), ['qedit__20261210-1400__stephen.json'], r.statusText);
  s.d.handle = real;
  s.later(10); s.tick();
  assert.equal(s.calls('put_queue_edit').length, 2);
  assert.deepEqual(s.names('queue-edits'), []);
});

test('Copilot 3: the next-morning due time is 6:45am New York across the spring clock change', () => {
  const s = world();
  // Sat Mar 13 2027, 11pm EST = 04:00Z Mar 14; the next morning is Sun Mar 14 (EDT from 2am): 6:45am EDT = 10:45Z
  assert.equal(new Date(s.ctx.qTomorrowFirstRun_(Date.parse('2027-03-13T16:00:00Z'))).toISOString(), '2027-03-14T10:45:00.000Z');
  // and the fall change: Sat Nov 6 2027 noon EDT; Sun Nov 7 6:45am EST = 11:45Z
  assert.equal(new Date(s.ctx.qTomorrowFirstRun_(Date.parse('2027-11-06T16:00:00Z'))).toISOString(), '2027-11-07T11:45:00.000Z');
});


// ---------------------------------------------------------------- STORY-PLAN v2.0 part B, C1 and C2

test('C1: no hand-out while an edit file waits in edits or the edits folder was not listed; the next run hands out', () => {
  const s = world();
  s.prime();
  s.at('2026-12-11T00:10:00Z');                              // 7:10pm New York, inside the 7:45 slot window
  s.pendingEdits = 1;
  let r = s.tick();
  assert.equal(s.calls('next_assignment').length, 0);
  assert.match(r.statusText, /handout waits: 1 edit files in edits/);
  s.pendingEdits = 0; s.editsScanComplete = false; s.later(10);
  r = s.tick();
  assert.equal(s.calls('next_assignment').length, 0);
  assert.match(r.statusText, /handout waits: edits folder not listed/);
  s.editsScanComplete = true; s.later(10);
  s.tick();
  assert.equal(s.calls('next_assignment').length, 1);
  assert.equal(s.names('assignments').length, 1);
});

test('C2: openUntilUtc is the open assignment expiry + 1 minute while it lasts, then null', () => {
  const s = world();
  s.prime();
  s.at('2026-12-11T00:10:00Z');
  const r = s.tick();
  const a = JSON.parse(s.w.props['q47.open']);
  assert.equal(r.openUntilUtc, new Date(Date.parse(a.expires_utc) + 60000).toISOString());
  s.at(new Date(Date.parse(a.expires_utc) + 61000).toISOString());
  const r2 = s.tick();                                        // the next slot's window is open: a new assignment
  const b2 = JSON.parse(s.w.props['q47.open'] || 'null');
  assert.ok(b2 && b2.assignment_id !== a.assignment_id, 'a new assignment is open');
  assert.equal(r2.openUntilUtc, new Date(Date.parse(b2.expires_utc) + 60000).toISOString());
  const q = world({ paused: true });                            // nothing open: null
  q.prime();
  assert.equal(q.tick().openUntilUtc, null);
});

test('C1 + rule d: a gate held by a waiting edit does not use up the day\'s rule d; the call comes once the edit is gone', () => {
  const s = world();
  s.prime({ 'q47.slots': '[]' });
  s.at('2026-12-10T18:00:00Z');
  s.pendingEdits = 1;
  let r = s.tick();
  assert.equal(s.calls().length, 0, 'no wake spent');
  s.pendingEdits = 0; s.later(10);
  r = s.tick();
  assert.equal(s.calls('next_assignment').length, 1, 'rule d still available');
});

test('B2 (ChatGPT round 1): tickComplete is false when the hand-out reply is lost (transport), true on a finished tick', () => {
  const s = world();
  s.prime();
  s.at('2026-12-11T00:10:00Z');
  s.d.override.next_assignment = () => ({ transport: 'HTTP 502' });
  const r = s.tick();
  assert.equal(r.tickComplete, false, 'a lost hand-out reply: the tick may not know of an open assignment');
  s.d.override.next_assignment = null;
  s.at('2026-12-11T00:12:00Z');
  const r2 = s.tick();
  assert.equal(r2.tickComplete, true);
  const q = world({ paused: true });
  q.prime();
  assert.equal(q.tick().tickComplete, true, 'a quiet paused tick finished');
});

test('final review m1: a failed cache save leaves the tick unfinished (tickComplete false)', () => {
  const s = world({ paused: true });
  s.prime();
  s.w.propsError = k => /^q47\./.test(k);
  const r = s.tick();
  assert.equal(r.tickComplete, false);
  assert.match(r.statusText, /cache not saved/);
  s.w.propsError = null;
  assert.equal(s.tick().tickComplete, true);
});
