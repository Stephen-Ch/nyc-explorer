// 0009 (plan 47 stage 4 part 1): edits, the event chain, the tracker copy door, mirror checks, tonight, copy_fresh.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { requireIsolated, cleanup, withLoader, putTab, rowsFor, nyDate, ago, tonight, tabStatus } from '../0006/helpers.mjs';
import { freshDb9, withWriter, resultObj, fileArgs, putResult, putEdit, call, q, liveRows, headersFor } from './helpers9.mjs';

requireIsolated();
after(cleanup);
const edit = (changes, editor = 'claude-2026-12-04') => ({ format: 'nyc-edit/1', editor, why: 'test', changes });
async function seeded(n = 2) {
  const db = await freshDb9({ hook: true });
  await withWriter(db, async c => assert.equal((await putResult(c, fileArgs(resultObj({ a: 1, n })))).status, 'PASS'));
  return db;
}
// export.gs canonicalHash_: sha256 of <utf8 length>:<text> per cell in header order
const rowHash = (tab, row) => crypto.createHash('sha256')
  .update(headersFor(tab).map(h => Buffer.byteLength(row[h] ?? '', 'utf8') + ':' + (row[h] ?? '')).join(''), 'utf8').digest('hex');

test('test 5 + P6: edit then reverse edit in one file: both events kept with editor and whole rows; row ends as it was', async () => {
  const db = await seeded();
  const before = (await liveRows(db, 'STORIES'))[0].row_raw;
  const f = fileArgs(edit([
    { op: 'edit', tab: 'STORIES', key: 'ST900', col: 'notes', old: before.notes, new: 'changed' },
    { op: 'edit', tab: 'STORIES', key: 'ST900', col: 'notes', old: 'changed', new: before.notes }]));
  const r = await withWriter(db, c => putEdit(c, f));
  assert.equal(r.status, 'PASS', JSON.stringify(r));
  const ev = (await q(db, `SELECT kind, editor, old_row->>'notes' o, new_row->>'notes' n FROM research.write_event WHERE kind = 'edit' ORDER BY event_id`)).rows;
  assert.deepEqual(ev, [{ kind: 'edit', editor: 'claude-2026-12-04', o: before.notes, n: 'changed' },
                        { kind: 'edit', editor: 'claude-2026-12-04', o: 'changed', n: before.notes }]);
  assert.deepEqual((await liveRows(db, 'STORIES'))[0].row_raw, before);
  assert.equal((await withWriter(db, c => putEdit(c, f))).status, 'ALREADY', 'same Drive file id: ALREADY');
});

test('edit to a link column sets its __urls; test 28: same content, new Drive id: applied again', async () => {
  const db = await seeded();
  const old = (await liveRows(db, 'STORIES'))[0].row_raw.original_link;
  const ch = [{ op: 'edit', tab: 'STORIES', key: 'ST900', col: 'original_link', old, new: 'https://archive.org/details/x' }];
  assert.equal((await withWriter(db, c => putEdit(c, fileArgs(edit(ch))))).status, 'PASS');
  const row = (await liveRows(db, 'STORIES'))[0].row_raw;
  assert.equal(row.original_link__urls, '["https://archive.org/details/x"]');
  const back = [{ op: 'edit', tab: 'STORIES', key: 'ST900', col: 'original_link', old: 'https://archive.org/details/x', new: '' }];
  const t = edit(back);
  assert.equal((await withWriter(db, c => putEdit(c, fileArgs(t)))).status, 'PASS');
  assert.equal((await liveRows(db, 'STORIES'))[0].row_raw.original_link__urls, '[]');
  const e1 = edit([{ op: 'edit', tab: 'STORIES', key: 'ST901', col: 'notes', old: (await liveRows(db, 'STORIES'))[1].row_raw.notes, new: 'B' }]);
  const e2 = edit([{ op: 'edit', tab: 'STORIES', key: 'ST901', col: 'notes', old: 'B', new: e1.changes[0].old }]);
  await withWriter(db, async c => {
    assert.equal((await putEdit(c, fileArgs(e1))).status, 'PASS');
    assert.equal((await putEdit(c, fileArgs(e2))).status, 'PASS');
    assert.equal((await putEdit(c, fileArgs(e1))).status, 'PASS', 'same content as an applied file, new Drive id: applied');
  });
  assert.equal((await liveRows(db, 'STORIES'))[1].row_raw.notes, 'B');
});

test('test 21: edits to the key, a __urls column, map_years, or with a stale old value: STOPPED, nothing applied', async () => {
  const db = await seeded();
  const row = (await liveRows(db, 'STORIES'))[0].row_raw;
  const bad = [
    { op: 'edit', tab: 'STORIES', key: 'ST900', col: 'story_id', old: 'ST900', new: 'ST999' },
    { op: 'edit', tab: 'STORIES', key: 'ST900', col: 'original_link__urls', old: row.original_link__urls, new: '[]' },
    { op: 'edit', tab: 'STORIES', key: 'ST900', col: 'map_years (standing confirmed)', old: row['map_years (standing confirmed)'], new: '1877' },
    { op: 'edit', tab: 'STORIES', key: 'ST900', col: 'notes', old: 'not the live value', new: 'x' },
    { op: 'edit', tab: 'STORY_TEXT', key: 'ST900@run-20261201T234500Z', col: 'run_id', old: 'run-20261201T234500Z', new: 'run-20261202T000000Z' },
    { op: 'edit', tab: 'INDEX', key: 'x', col: 'name', old: '', new: 'y' },
  ];
  await withWriter(db, async c => {
    for (const ch of bad) assert.equal((await putEdit(c, fileArgs(edit([ch])))).status, 'STOPPED', JSON.stringify(ch));
  });
  assert.equal((await q(db, `SELECT count(*)::int n FROM research.write_event WHERE kind <> 'add'`)).rows[0].n, 0);
});

test('test 6: retire by edit file: gone from the tab and live_story_rows; events kept; RUNLOG log rows unchanged', async () => {
  const db = await seeded();
  const r = await withWriter(db, c => putEdit(c, fileArgs(edit([
    { op: 'retire', tab: 'STORIES', key: 'ST900', reason: 'bad result' },
    { op: 'retire', tab: 'STORY_TEXT', key: 'ST900@run-20261201T234500Z', reason: 'bad result' }]))));
  assert.equal(r.status, 'PASS', JSON.stringify(r));
  assert.deepEqual((await liveRows(db, 'STORIES')).map(x => x.row_key), ['ST901']);
  assert.equal((await q(db, `SELECT count(*)::int n FROM research.live_story_rows WHERE row_key LIKE 'ST900%'`)).rows[0].n, 0);
  assert.equal((await q(db, `SELECT count(*)::int n FROM research.write_event WHERE kind = 'retire' AND new_row IS NULL`)).rows[0].n, 2);
  assert.equal((await q(db, `SELECT count(*)::int n FROM research.log_row WHERE dest = 'runlog'`)).rows[0].n, 1);
});

test('events_since: page, hw and later events for page keys (test 15d); copy_done forward only (test 22); copy_fresh (C9 4)', async () => {
  const db = await seeded(2);
  await withWriter(db, async c => {
    let p = await call(c, 'events_since', ['STORIES']);
    assert.equal(p.events.length, 2);
    assert.equal(p.hw, p.events[1].event_id);
    assert.equal((await call(c, 'writer_health')).copy_fresh, false);
    const row = (await liveRows(db, 'STORIES'))[0].row_raw;
    await putEdit(c, fileArgs(edit([{ op: 'edit', tab: 'STORIES', key: 'ST900', col: 'notes', old: row.notes, new: 'B' }])));
    await putEdit(c, fileArgs(edit([{ op: 'edit', tab: 'STORIES', key: 'ST900', col: 'notes', old: 'B', new: 'C' }])));
    p = await call(c, 'events_since', ['STORIES']);
    const chain = p.events.filter(e => e.row_key === 'ST900').map(e => e.new_row.notes);
    assert.deepEqual(chain, [row.notes, 'B', 'C']);
    assert.equal((await call(c, 'copy_done', ['STORIES', p.hw])).status, 'PASS');
    assert.equal((await call(c, 'copy_done', ['STORIES', p.hw - 1])).status, 'STOPPED', 'backwards refused');
    assert.equal((await call(c, 'copy_done', ['STORIES', p.hw + 100])).status, 'STOPPED', 'beyond hw refused');
    assert.equal((await call(c, 'writer_health')).copy_fresh, false, 'STORY_TEXT still behind');
    const t = await call(c, 'events_since', ['STORY_TEXT']);
    await call(c, 'copy_done', ['STORY_TEXT', t.hw]);
    assert.equal((await call(c, 'writer_health')).copy_fresh, true);
    assert.equal((await call(c, 'events_since', ['STORIES'])).events.length, 0);
    await call(c, 'mirror_stop', ['STORY_TEXT', 'test stop']);
    assert.equal((await call(c, 'writer_health')).copy_fresh, false, 'a stopped flag makes copy_fresh false');
  });
});

test('events_since page of 200: later events of page keys beyond the page come along', async () => {
  const db = await freshDb9({ hook: true });
  await withWriter(db, async c => {
    assert.equal((await putResult(c, fileArgs(resultObj({ a: 1, n: 100 })))).status, 'PASS');
    assert.equal((await putResult(c, fileArgs(resultObj({ a: 2, n: 100 })))).status, 'PASS');
    assert.equal((await putResult(c, fileArgs(resultObj({ a: 3, n: 50 })))).status, 'PASS');
    const row = (await liveRows(db, 'STORIES')).find(r => r.row_key === 'ST900').row_raw;
    await putEdit(c, fileArgs(edit([{ op: 'edit', tab: 'STORIES', key: 'ST900', col: 'notes', old: row.notes, new: 'late' }])));
    const p = await call(c, 'events_since', ['STORIES']);
    assert.equal(p.page_last - p.events[0].event_id + 1 >= 200 || p.events.length >= 200, true);
    assert.ok(p.events.some(e => e.row_key === 'ST900' && e.kind === 'edit' && e.new_row.notes === 'late'));
    assert.ok(!p.events.some(e => e.row_key === 'ST1100'), 'keys outside the page do not come');
  });
});

test('tab_snapshot + mirror_result: OK logs MIRROR_OK, moves cursor; a difference logs MIRROR_DIFF and stops the tab; tonight', async () => {
  const db = await seeded(2);
  await withWriter(db, async c => {
    const s = await call(c, 'tab_snapshot', ['STORIES']);
    assert.equal(s.rows.length, 2);
    const hashes = Object.fromEntries(s.rows.map(r => [r.row_key, rowHash('STORIES', r.row)]));
    const ok = await call(c, 'mirror_result', ['STORIES', JSON.stringify(hashes), s.event_id]);
    assert.equal(ok.status, 'MIRROR_OK', JSON.stringify(ok));
    const cur = (await q(db, `SELECT event_id FROM research.copy_cursor WHERE tab = 'STORIES'`)).rows[0];
    assert.equal(Number(cur.event_id), s.event_id);
    const t = await call(c, 'tab_snapshot', ['STORY_TEXT']);
    const bad = Object.fromEntries(t.rows.map(r => [r.row_key, rowHash('STORY_TEXT', r.row)]));
    bad[t.rows[0].row_key] = '0'.repeat(64);
    const diff = await call(c, 'mirror_result', ['STORY_TEXT', JSON.stringify(bad), t.event_id]);
    assert.equal(diff.status, 'MIRROR_DIFF');
    assert.deepEqual(diff.differences, [t.rows[0].row_key]);
    const flag = (await q(db, `SELECT stopped FROM research.mirror_flag WHERE tab = 'STORY_TEXT'`)).rows[0];
    assert.equal(flag.stopped, true);
  });
  const rows = (await q(db, `SELECT tab, status, snapshot_event_id IS NOT NULL s, copy_id FROM research.nightly_run WHERE status LIKE 'MIRROR%' ORDER BY run_row_id`)).rows;
  assert.deepEqual(rows, [{ tab: 'STORIES', status: 'MIRROR_OK', s: true, copy_id: null }, { tab: 'STORY_TEXT', status: 'MIRROR_DIFF', s: true, copy_id: null }]);
  const tn = await withLoader(db, c => tonight(c));
  assert.equal(tabStatus(tn, 'STORIES'), 'MIRROR_OK');
  assert.equal(tabStatus(tn, 'STORY_TEXT'), 'MIRROR_DIFF');
});

test('test 26 + 11c: put_tab on a writer-owned tab STOPPED; MIRROR rows change no newest-copy choice; copy tabs still work', async () => {
  const db = await seeded(1);
  const g = await nyDate(db);
  await withLoader(db, async c => {
    const r = await putTab(c, { group: g, tab: 'STORIES', rows: rowsFor('STORIES', 1) });
    assert.equal(r.status, 'STOPPED');
    assert.match(r.reason, /writer owns this tab/);
    const d = await putTab(c, { group: g, tab: 'DELIGHTS', rows: rowsFor('DELIGHTS', 2), utc: ago(5) });
    assert.equal(d.status, 'PASS');
  });
  await withWriter(db, async c => {
    const s = await call(c, 'tab_snapshot', ['STORIES']);
    await call(c, 'mirror_result', ['STORIES', JSON.stringify(Object.fromEntries(s.rows.map(r => [r.row_key, rowHash('STORIES', r.row)]))), s.event_id]);
  });
  await withLoader(db, async c => {
    const d2 = await putTab(c, { group: g, tab: 'DELIGHTS', rows: rowsFor('DELIGHTS', 2), utc: ago(1) });
    assert.equal(d2.status, 'NOTHING_NEW', 'a MIRROR row in between does not block the next copy');
  });
  const raw = (await q(db, `SELECT tab, status FROM research.raw_last_copy WHERE tab = 'DELIGHTS'`)).rows[0];
  assert.equal(raw.status, 'NOTHING_NEW');
  // owner opening TAB-STORIES on a writer-owned tab: refused by guard_row
  await assert.rejects(q(db, `BEGIN;
    SELECT research.begin_import('nyc', 'TAB-STORIES', '{"tabs":{"STORIES":[]},"headers":{"STORIES":[]}}'::jsonb, now());
    INSERT INTO research.tab_row (city_id, import_batch_id, tab, row_key, sheet_row, row_raw)
      SELECT 'nyc', max(batch_id), 'STORIES', 'ST950', 2, '{"story_id":"ST950"}' FROM research.import_batch; COMMIT;`), /writer-owned/);
  await q(db, 'ROLLBACK').catch(() => {});
});

test('test 25: two writer calls racing: event ids follow commit order', async () => {
  const db = await freshDb9({ hook: true });
  const [a, b] = await Promise.all([
    withWriter(db, c => putResult(c, fileArgs(resultObj({ a: 1, n: 3 })))),
    withWriter(db, c => putResult(c, fileArgs(resultObj({ a: 2, n: 3 }))))]);
  assert.equal(a.status, 'PASS'); assert.equal(b.status, 'PASS');
  const ev = (await q(db, `SELECT batch_id FROM research.write_event ORDER BY event_id`)).rows.map(r => Number(r.batch_id));
  const firstB = ev[0];
  assert.ok(ev.slice(0, 6).every(x => x === firstB) && ev.slice(6).every(x => x !== firstB), 'one batch\'s events all before the other\'s');
});
