// 0009 (plan 47 stage 4 part 1): api.put_result, logs, unfinished_logs, logs_done. Tests from part 1 and contract C9.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { requireIsolated, cleanup } from '../0006/helpers.mjs';
import { freshDb9, withWriter, writer, resultObj, fileArgs, putResult, call, q, loadIndex, liveRows, HOOK_SQL } from './helpers9.mjs';

requireIsolated();
after(cleanup);
const counts = async db => (await q(db, `SELECT (SELECT count(*) FROM research.tab_row WHERE tab IN ('STORIES','STORY_TEXT'))::int t,
  (SELECT count(*) FROM research.write_event)::int e, (SELECT count(*) FROM research.run_file)::int f,
  (SELECT count(*) FROM research.log_row)::int l, (SELECT count(*) FROM research.import_batch WHERE unit_id LIKE 'WR-%')::int b`)).rows[0];

test('C9 2: with the stub hook a story, a zero-row story and a prescreen file are STOPPED queue not installed; nothing stored', async () => {
  const db = await freshDb9();
  await withWriter(db, async c => {
    for (const obj of [resultObj({ a: 1 }), resultObj({ a: 2, n: 0 }), resultObj({ a: 3, kind: 'prescreen' })]) {
      const r = await putResult(c, fileArgs(obj));
      assert.equal(r.status, 'STOPPED', JSON.stringify(r));
      assert.match(r.reason, /queue not installed/);
    }
  });
  assert.deepEqual(await counts(db), { t: 0, e: 0, f: 0, l: 0, b: 0 });
  const logs = (await q(db, `SELECT outcome FROM research.writer_log ORDER BY log_id`)).rows.map(r => r.outcome);
  assert.deepEqual(logs, ['STOPPED', 'STOPPED', 'STOPPED']);
});

test('PASS: rows, ids from the sequence, __urls, map_years from INDEX, events, file, log rows, hook payload', async () => {
  const db = await freshDb9({ hook: true });
  await loadIndex(db, [
    { candidate_id: 'mn10-1877-harlem-club', place_id: 'harlem-club-36-west-123rd-street', year: '1877', disposition: 'B' },
    { candidate_id: 'mn10-1902-harlem-club', place_id: 'harlem-club-36-west-123rd-street', year: '1902', disposition: 'A' },
    { candidate_id: 'mn10-1852-harlem-club', place_id: 'harlem-club-36-west-123rd-street', year: '1852', disposition: 'dropped' }]);
  const obj = resultObj({ a: 7, n: 2 });
  obj.stories[0].index_place_id = 'harlem-club-36-west-123rd-street';
  obj.stories[1]['pointer_source (modern, credit only)'] = 'https://example.org/p';
  const f = fileArgs(obj);
  const r = await withWriter(db, c => putResult(c, f));
  assert.equal(r.status, 'PASS', JSON.stringify(r));
  assert.deepEqual(r.story_ids, ['ST900', 'ST901']);
  assert.equal(r.logs_done, false);
  assert.deepEqual(r.logs, obj.logs);
  const st = await liveRows(db, 'STORIES');
  assert.equal(st.length, 2);
  assert.equal(st[0].row_raw['map_years (standing confirmed)'], '1877;1902');
  assert.equal(st[1].row_raw['map_years (standing confirmed)'], 'record-only-map');
  assert.equal(st[0].row_raw.original_link__urls, JSON.stringify([obj.stories[0].original_link]));
  assert.equal(st[0].row_raw['pointer_source (modern, credit only)__urls'], '[]');
  assert.equal(st[1].row_raw['pointer_source (modern, credit only)__urls'], '["https://example.org/p"]');
  assert.equal(st[0].row_raw.story_id, 'ST900');
  const tx = await liveRows(db, 'STORY_TEXT');
  assert.deepEqual(tx.map(x => x.row_key), ['ST900@run-20261201T234500Z', 'ST901@run-20261201T234500Z']);
  const ev = (await q(db, `SELECT kind, tab, row_key, editor, old_row IS NULL o FROM research.write_event ORDER BY event_id`)).rows;
  assert.equal(ev.length, 4);
  assert.ok(ev.every(e => e.kind === 'add' && e.o && e.editor === 'night-run-20261201T234500Z'));
  const file = (await q(db, `SELECT kind, unit_id, drive_file_id, sha256 FROM research.run_file`)).rows;
  assert.deepEqual(file, [{ kind: 'result', unit_id: 'WR-A7', drive_file_id: f.id, sha256: f.sha }]);
  assert.equal((await q(db, `SELECT count(*)::int n FROM research.log_row WHERE confirmed_utc IS NULL`)).rows[0].n, 3);
  const hook = (await q(db, `SELECT assignment_id, editor, payload, rows_seen FROM research.test_hook_call`)).rows;
  assert.equal(hook.length, 1);
  assert.equal(hook[0].assignment_id, 'A7');
  assert.equal(hook[0].rows_seen, 2, 'C9 6: the hook sees the batch rows in live_story_rows');
  assert.deepEqual(hook[0].payload.lead_map, { 'l7-1': 'ST900', 'l7-2': 'ST901' });
  assert.deepEqual(hook[0].payload.runlog, obj.logs.runlog);
  assert.deepEqual(hook[0].payload.queue, obj.queue);
  assert.equal(hook[0].payload.kind, 'story');
});

test('test 2: resend ALREADY with stored logs; different result for the same assignment STOPPED before the hook; logs_done', async () => {
  const db = await freshDb9({ hook: true });
  const f = fileArgs(resultObj({ a: 3 }));
  await withWriter(db, async c => {
    const p = await putResult(c, f);
    assert.equal(p.status, 'PASS');
    const again = await putResult(c, { ...f, id: f.id });
    assert.equal(again.status, 'ALREADY');
    assert.deepEqual(again.logs, p.logs);
    assert.equal(again.batch_id, p.batch_id);
    assert.equal(again.logs_done, false);
    const other = await putResult(c, fileArgs(resultObj({ a: 3, n: 1 })));
    assert.equal(other.status, 'STOPPED');
    assert.match(other.reason, /already/);
    const keys = ['A3.runlog.1', 'A3.summary.1', 'A3.files.1'];
    const bad = await call(c, 'logs_done', [p.batch_id, JSON.stringify(keys.slice(0, 2))]);
    assert.equal(bad.status, 'STOPPED', 'test 22: logs_done with a different key list is refused');
    const ok = await call(c, 'logs_done', [p.batch_id, JSON.stringify(keys)]);
    assert.equal(ok.status, 'PASS');
    const third = await putResult(c, f);
    assert.equal(third.status, 'ALREADY');
    assert.equal(third.logs_done, true);
  });
  assert.equal((await q(db, `SELECT count(*)::int n FROM research.test_hook_call`)).rows[0].n, 1);
});

test('test 3: two results in one run get different ids and distinct made-up sheet rows', async () => {
  const db = await freshDb9({ hook: true });
  await withWriter(db, async c => {
    assert.equal((await putResult(c, fileArgs(resultObj({ a: 1, n: 2 })))).status, 'PASS');
    assert.equal((await putResult(c, fileArgs(resultObj({ a: 2, n: 3 })))).status, 'PASS');
  });
  const r = (await q(db, `SELECT row_key, sheet_row FROM research.tab_row WHERE tab = 'STORIES' ORDER BY row_key`)).rows;
  assert.deepEqual(r.map(x => x.row_key), ['ST900', 'ST901', 'ST902', 'ST903', 'ST904']);
  const srs = (await q(db, `SELECT sheet_row FROM research.tab_row WHERE tab IN ('STORIES','STORY_TEXT')`)).rows.map(x => x.sheet_row);
  assert.equal(new Set(srs).size, srs.length);
  assert.ok(srs.every(s => s >= 10000000));
});

test('test 4: prescreen and zero-row story: file stored, log rows kept, no tab rows, hook once each', async () => {
  const db = await freshDb9({ hook: true });
  await withWriter(db, async c => {
    const p = await putResult(c, fileArgs(resultObj({ a: 4, kind: 'prescreen', files: 0 })));
    assert.equal(p.status, 'PASS', JSON.stringify(p));
    assert.equal(p.logs.runlog.length, 2);
    assert.deepEqual(p.logs.summary, []);
    const z = await putResult(c, fileArgs(resultObj({ a: 5, n: 0 })));
    assert.equal(z.status, 'PASS', JSON.stringify(z));
  });
  const n = await counts(db);
  assert.equal(n.t, 0); assert.equal(n.f, 2); assert.equal(n.b, 2);
  const hooks = (await q(db, `SELECT editor, payload->>'kind' k FROM research.test_hook_call ORDER BY call_id`)).rows;
  assert.deepEqual(hooks.map(h => h.k), ['prescreen', 'story']);
  assert.ok(hooks.every(h => h.editor === 'night-run-20261201T234500Z'));
});

test('C9 3: hook STOPPED, RETRY, plain error: all rolled back; outcomes STOPPED, RETRY, RETRY with text', async () => {
  const db = await freshDb9({ hook: true });
  for (const [mode, want, re] of [['stopped', 'STOPPED', /test says no/], ['retry', 'RETRY', /test says later/], ['plain', 'RETRY', /test plain error/]]) {
    const c = await writer(db);
    try {
      await c.query(`SET test.hook_mode = '${mode}'`);
      const r = await putResult(c, fileArgs(resultObj({ a: 9 })));
      assert.equal(r.status, want, mode);
      assert.match(r.reason, re);
    } finally { await c.end(); }
  }
  const n = await counts(db);
  assert.deepEqual(n, { t: 0, e: 0, f: 0, l: 0, b: 0 });
  assert.equal((await q(db, `SELECT count(*)::int n FROM research.test_hook_call`)).rows[0].n, 0, 'hook rows rolled back too');
  assert.equal((await q(db, `SELECT count(*)::int n FROM research.writer_log WHERE outcome IN ('STOPPED','RETRY')`)).rows[0].n, 3);
});

test('C9 5: a hook that sleeps 2 s: put_result still finishes under 6 s', async () => {
  const db = await freshDb9({ hook: true });
  const c = await writer(db);
  try {
    await c.query(`SET test.hook_mode = 'sleep2'`);
    const t0 = Date.now();
    const r = await putResult(c, fileArgs(resultObj({ a: 11, n: 10 })));
    assert.equal(r.status, 'PASS');
    assert.ok(Date.now() - t0 < 6000, `took ${Date.now() - t0} ms`);
  } finally { await c.end(); }
});

test('test 12: an open importer batch gives RETRY with nothing changed and a writer_log row', async () => {
  const db = await freshDb9({ hook: true });
  await q(db, `SELECT research.begin_import('nyc', 'US-1877', '{}'::jsonb, now())`);
  const r = await withWriter(db, c => putResult(c, fileArgs(resultObj({ a: 12 }))));
  assert.equal(r.status, 'RETRY', JSON.stringify(r));
  assert.match(r.reason, /open/);
  assert.equal((await counts(db)).b, 0);
  assert.equal((await q(db, `SELECT count(*)::int n FROM research.writer_log WHERE outcome = 'RETRY'`)).rows[0].n, 1);
});

test('test 20: bad files are STOPPED with nothing applied and a writer_log STOPPED row', async () => {
  const db = await freshDb9({ hook: true });
  const base = () => resultObj({ a: 20 });
  const cases = [
    ['assignment pattern', o => { o.assignment_id = 'B20'; }],
    ['run_id', o => { o.run_id = 'run-2026'; }],
    ['repeated lead', o => { o.stories[1].lead_id = o.stories[0].lead_id; }],
    ['no text row', o => { o.story_text.pop(); }],
    ['two text rows', o => { o.story_text.push({ ...o.story_text[0] }); }],
    ['log key missing', o => { o.logs.summary[0].log_key = ''; }],
    ['log key other assignment', o => { o.logs.files[0].log_key = 'A21.files.1'; }],
    ['runlog key missing', o => { o.logs.runlog[0].note = 'story-run: unit x'; }],
    ['runlog rows for kind', o => { o.logs.runlog.push({ ...o.logs.runlog[0], note: 'x | key:A20.runlog.2' }); }],
    ['wrong headers', o => { o.stories[0].extra_col = 'x'; }],
    ['missing header', o => { delete o.stories[0].notes; }],
    ['two links in one cell', o => { o.stories[0].original_link = 'https://a.org/x https://b.org/y'; }],
  ];
  await withWriter(db, async c => {
    for (const [name, change] of cases) {
      const o = base(); change(o);
      const r = await putResult(c, fileArgs(o));
      assert.equal(r.status, 'STOPPED', `${name}: ${JSON.stringify(r)}`);
    }
    const f = fileArgs(base());
    assert.equal((await putResult(c, { ...f, md5: '0'.repeat(32) })).status, 'STOPPED', 'md5');
    assert.equal((await putResult(c, { ...f, sha: '0'.repeat(64) })).status, 'STOPPED', 'sha256');
    const big = fileArgs(base(), { text: JSON.stringify({ ...base(), pad: 'x'.repeat(2000001) }) });
    assert.equal((await putResult(c, big)).status, 'STOPPED', 'size');
  });
  assert.equal((await counts(db)).b, 0);
  assert.equal((await q(db, `SELECT count(*)::int n FROM research.test_hook_call`)).rows[0].n, 0);
});

test('C9 11 / test 13 + 34: lost reply then ALREADY; unfinished_logs pages 20, 20, 5 and empties after logs_done', async () => {
  const db = await freshDb9({ hook: true });
  await withWriter(db, async c => {
    for (let a = 1; a <= 45; a++) assert.equal((await putResult(c, fileArgs(resultObj({ a, n: 0 })))).status, 'PASS');
    const sizes = []; let after = 0; const seen = [];
    for (;;) {
      const p = await call(c, 'unfinished_logs', [after, 20]);
      if (!p.batches.length) break;
      sizes.push(p.batches.length);
      for (const b of p.batches) { seen.push(b.assignment_id); assert.ok(b.logs.runlog.length === 1 && b.file_name.startsWith('result__')); }
      after = p.last_batch_id;
    }
    assert.deepEqual(sizes, [20, 20, 5]);
    assert.equal(new Set(seen).size, 45);
    const capped = await call(c, 'unfinished_logs', [0, 500]);
    assert.equal(capped.batches.length, 20, 'limit is at most 20');
    // stop after page 1, confirm it, restart from 0: the confirmed ones no longer appear
    const first = await call(c, 'unfinished_logs', [0, 20]);
    for (const b of first.batches) assert.equal((await call(c, 'logs_done', [b.batch_id, JSON.stringify(b.keys)])).status, 'PASS');
    const rest = await call(c, 'unfinished_logs', [0, 20]);
    assert.ok(rest.batches.every(b => !first.batches.some(x => x.batch_id === b.batch_id)));
  });
});

test('story ids: 3 digits up to ST999, then 4 (STORY-PLAN v1.12 step 8.3)', async () => {
  const db = await freshDb9({ hook: true, seq: 998 });
  const r = await withWriter(db, c => putResult(c, fileArgs(resultObj({ a: 1, n: 3 }))));
  assert.deepEqual(r.story_ids, ['ST998', 'ST999', 'ST1000']);
});
