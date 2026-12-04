// 0009: ChatGPT code review 1 (REJECT, Dec 4 2026): regression tests for its five findings.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { requireIsolated, cleanup, withLoader, putTab, rowsFor, nyDate, ago, tonight, tabStatus, HOST, SUPER } from '../0006/helpers.mjs';
import { freshDb9, setWriterOwned, withWriter, writer, resultObj, fileArgs, putResult, putEdit, q, liveRows, applyFile, M9_DOWN } from './helpers9.mjs';

requireIsolated();
after(cleanup);
const owner = async db => { const c = new pg.Client({ host: HOST, user: SUPER, database: db }); await c.connect(); return c; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

test('F1: undo of a pre-cutover TAB-STORIES batch is refused once STORIES is writer-owned', async () => {
  const db = await freshDb9({ writer: false });
  const g = await nyDate(db);
  const r = await withLoader(db, c => putTab(c, { group: g, tab: 'STORIES', rows: rowsFor('STORIES', 2) }));
  assert.equal(r.status, 'PASS');
  await setWriterOwned(db);
  await assert.rejects(q(db, `SELECT research.undo_import($1)`, [r.counts.batch_id]), /writer-owned/);
  assert.equal((await liveRows(db, 'STORIES')).length, 2);
});

test('F2: same Drive file id with changed content is STOPPED; same content is ALREADY', async () => {
  const db = await freshDb9({ hook: true });
  await withWriter(db, async c => assert.equal((await putResult(c, fileArgs(resultObj({ a: 1 })))).status, 'PASS'));
  const row = (await liveRows(db, 'STORIES'))[0].row_raw;
  const e = ch => ({ format: 'nyc-edit/1', editor: 'claude-2026-12-04', why: 't', changes: [ch] });
  const f1 = fileArgs(e({ op: 'edit', tab: 'STORIES', key: 'ST900', col: 'notes', old: row.notes, new: 'B' }));
  const f2 = fileArgs(e({ op: 'edit', tab: 'STORIES', key: 'ST900', col: 'notes', old: 'B', new: 'C' }), { id: f1.id });
  await withWriter(db, async c => {
    assert.equal((await putEdit(c, f1)).status, 'PASS');
    assert.equal((await putEdit(c, f1)).status, 'ALREADY');
    const r = await putEdit(c, f2);
    assert.equal(r.status, 'STOPPED'); assert.match(r.reason, /changed/);
  });
  assert.equal((await liveRows(db, 'STORIES'))[0].row_raw.notes, 'B');
});

test('F3: a tab switched to writer the same night shows MISSING until its first MIRROR_OK, not the old PASS', async () => {
  const db = await freshDb9({ writer: false });
  const g = await nyDate(db);
  const r = await withLoader(db, c => putTab(c, { group: g, tab: 'STORIES', rows: rowsFor('STORIES', 1), utc: ago(5) }));
  assert.equal(r.status, 'PASS');   // round 2 minor: the copy success must really exist before the switch
  assert.equal(tabStatus(await withLoader(db, c => tonight(c)), 'STORIES'), 'PASS');
  await setWriterOwned(db);
  const t = await withLoader(db, c => tonight(c));
  assert.equal(tabStatus(t, 'STORIES'), 'MISSING');
  assert.equal(t.tabs.find(x => x.tab === 'STORIES').last_good_utc, null);
});

test('F4: put_tab and close_writer_fence refuse REPEATABLE READ (a snapshot older than the lock)', async () => {
  const db = await freshDb9({ writer: false });
  const g = await nyDate(db);
  const { loader } = await import('../0006/helpers.mjs');
  const c = await loader(db);
  try {
    await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
    await c.query('SELECT 1');                    // snapshot taken here, before the owner change
    await setWriterOwned(db);
    const r = (await c.query(`SELECT api.put_tab($1::date, 'rr-copy', $2::timestamptz, 'STORIES', 't', $3::jsonb, $4::jsonb) r`,
      [g, ago(1), JSON.stringify((await import('../0006/helpers.mjs')).headersFor('STORIES')), JSON.stringify(rowsFor('STORIES', 1))])).rows[0].r;
    assert.equal(r.status, 'STOPPED'); assert.match(r.reason, /read committed/);
    await c.query('COMMIT');
  } finally { await c.end(); }
  const o = await owner(db);
  try {
    await o.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
    await assert.rejects(o.query(`SELECT research.close_writer_fence('drill')`), /read committed/);
    await o.query('ROLLBACK');
  } finally { await o.end(); }
});

test('F5: down waits for an owner change in flight, then refuses it; owner changes take the import lock', async () => {
  const db = await freshDb9({ writer: false });
  const a = await owner(db);
  try {
    await a.query('BEGIN');
    await a.query(`UPDATE research.tab_schema SET owner = 'writer' WHERE tab IN ('STORIES','STORY_TEXT')`);
    const held = (await q(db, `SELECT count(*)::int n FROM pg_locks WHERE locktype = 'advisory' AND granted AND pid <> pg_backend_pid()`)).rows[0].n;
    assert.ok(held >= 1, 'the owner change holds the import lock');
    const down = applyFile(db, M9_DOWN).then(() => 'ran', e => e.message);
    await sleep(700);
    await a.query('COMMIT');
    assert.match(await down, /writer-owned/);
  } finally { await a.end(); }
});

test('F5b (round 2): with the import lock already held, an owner change fails at once with RETRY, no deadlock; down goes on', async () => {
  const db = await freshDb9({ writer: false });
  const a = await owner(db);
  try {
    await a.query('BEGIN');
    await a.query(`SELECT pg_advisory_xact_lock(hashtext('research.import'))`);   // as down holds it
    const t0 = Date.now();
    await assert.rejects(q(db, `SET statement_timeout = '3s'; UPDATE research.tab_schema SET owner = 'writer' WHERE tab IN ('STORIES','STORY_TEXT')`), /RETRY: .*import lock/);
    assert.ok(Date.now() - t0 < 2000, 'refused at once, not after a wait');
    await a.query('ROLLBACK');
  } finally { await a.end(); }
  // down holding the lock first while an owner change is tried: down still completes
  const b = await owner(db);
  try {
    const fs = await import('node:fs');
    const down = fs.readFileSync(new URL('../../migrations/0009_writers.down.sql', import.meta.url), 'utf8');
    await b.query(down.replace(/COMMIT;\s*$/, ''));     // down's work done, lock still held, not committed
    const late = q(db, `SET statement_timeout = '10s'; UPDATE research.tab_schema SET owner = 'copy' WHERE tab = 'STORIES'`).then(() => 'ran', e => e.message);
    await sleep(500);
    await b.query('COMMIT');                                 // down never waits for the owner change: no deadlock
    assert.match(await late, /owner.*does not exist/, 'the waiting owner change then finds the column gone');
  } finally { await b.end(); }
  assert.equal((await q(db, `SELECT count(*)::int n FROM core.schema_migrations WHERE version = '0009'`)).rows[0].n, 0);
});
