// Plan 60 (All-eras data feed), Part C: the pull. Reads the last good nightly copy from the database through the four
// read-only views of migration 0008 (as role nyc_reader), checks it is exactly what that copy left, and writes one
// sheet-shaped CSV per tab plus manifest.json. The exporter (tools/stories-export) then reads those CSVs.
// Every selection rule stays in JavaScript; the pull only copies rows and proves they are the copy's rows.
// Plan 47 stage 4 PR 3: a writer-owned tab (STORIES, STORY_TEXT after cutover) has no copy to match. Its rows are read
// as the database holds them, checked against research.writer_tab_pull (0009) in the same snapshot, and the manifest
// records the newest write_event id read. No mirror requirement: for these tabs the database is the truth.
// The row count and key-set check against the view guards the pull's own handling of the rows (both come from raw_row
// in the same snapshot); one state is guaranteed by the transaction, not by that check (review 1).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const GOOD = ['PASS', 'ALREADY', 'NOTHING_NEW'];
export const ALL_TABS = ['STORIES', 'DELIGHTS', 'INDEX', 'STORY_TEXT', 'PLACE_HOOKS', 'PEOPLE', 'NAME_LINKS', 'NUMBER_MAP', 'AREAS', 'AREA_HOOKS'];

const sha = s => crypto.createHash('sha256').update(s, 'utf8').digest('hex');
const bytes = (a, b) => Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));

/** Sheet columns: the stored header list with each X__urls dropped only where it follows X straight away. */
export function csvColumns(headers) {
  return headers.filter((h, i) => !(h.endsWith('__urls') && i > 0 && headers[i - 1] === h.slice(0, -'__urls'.length)));
}

/** Rows by key, byte-wise: id first, then run_id for id@run keys (run ids are run-YYYYMMDDTHHMMSSZ or planNN-...-date). */
export function sortRows(rows) {
  return [...rows].sort((x, y) => {
    const a = x.row_key.split('@'), b = y.row_key.split('@');
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      if (a[i] === undefined) return -1;
      if (b[i] === undefined) return 1;
      const c = bytes(a[i], b[i]);
      if (c) return c;
    }
    return 0;
  });
}

/** export.gs canonicalHash_ and verify.sql: sha256 hex of the cells in order, each as <UTF-8 byte length>:<text>. */
export const rowHash = cells => sha(cells.map(c => Buffer.byteLength(c, 'utf8') + ':' + c).join(''));
/** export.gs combinedHash_ and verify-combined.sql: lines "<key>:<hash>\n", ordered by the whole line, byte-wise. */
export const combinedHash = pairs => sha(pairs.map(([k, h]) => `${k}:${h}`).sort(bytes).map(l => l + '\n').join(''));
/** 0006 put_tab keyset_sha256: the keys sorted byte-wise (COLLATE "C"), joined by newline. */
export const keysetHash = keys => sha([...keys].sort(bytes).join('\n'));

/** RFC 4180 text: every cell quoted, quotes doubled, newlines kept, values exactly as stored. */
export function toCsv(columns, rows) {
  const qv = v => '"' + String(v).replace(/"/g, '""') + '"';
  return [columns, ...rows].map(r => r.map(qv).join(',')).join('\n') + '\n';
}

const asId = v => (v === null || v === undefined ? 'none' : String(v));

/**
 * Pure: what the views returned -> the CSVs and the facts for the manifest, or a thrown refusal.
 * snapshot = { lastCopy: raw_last_copy rows, tabBatch: raw_tab_batch rows, header: raw_header rows, rows: raw_row rows,
 *              writer: writer_tab_pull rows (empty or missing on a database without 0009) }
 */
export function buildPull(snapshot, { expectedTabs = ALL_TABS, keepRowHashes = false } = {}) {
  const lc = new Map(snapshot.lastCopy.map(r => [r.tab, r]));
  const tb = new Map(snapshot.tabBatch.map(r => [r.tab, r.newest_applied_batch_id]));
  const hd = new Map(snapshot.header.map(r => [r.tab, r.headers]));
  const wr = new Map((snapshot.writer ?? []).map(r => [r.tab, r]));
  for (const t of lc.keys()) if (!expectedTabs.includes(t)) throw new Error(`refused: ${t} is enabled tonight but not expected (${expectedTabs.join(',')})`);
  for (const t of expectedTabs) {
    const c = lc.get(t);
    if (!c) throw new Error(`refused: ${t} is not in tonight's list (not enabled?)`);
    if (wr.has(t)) {
      if (wr.get(t).write_event_id === null || wr.get(t).write_event_id === undefined) throw new Error(`refused: ${t}: no write_event id (writer tab)`);
      if (!hd.get(t)) throw new Error(`refused: ${t}: no header list`);
      continue;                                    // writer tab: no copy status, no copy batch (checked by rows below)
    }
    if (!GOOD.includes(c.status)) throw new Error(`refused: ${t} is not good tonight (${c.status})`);
    // the rows pulled are the rows that copy left: no later import (plan 60 B1)
    if (asId(tb.get(t)) !== asId(c.base_batch_id)) {
      throw new Error(`refused: ${t}: newest applied batch ${asId(tb.get(t))} is not the copy's batch ${asId(c.base_batch_id)} (an import after the copy)`);
    }
    if (!hd.get(t)) throw new Error(`refused: ${t}: no header list`);
  }
  // review m6: tabs may come from different hourly copies of the same night (accepted by the plan); the manifest says so
  const copies = [...new Set(expectedTabs.filter(t => !wr.has(t)).map(t => lc.get(t).copy_id ?? 'none'))].sort();
  const out = { schema_version: snapshot.header[0]?.schema_version ?? null, copies, mixed_copies: copies.length > 1, tabs: {},
    rowHashes: keepRowHashes ? {} : undefined };
  for (const t of expectedTabs) {
    const c = lc.get(t), headers = hd.get(t), cols = csvColumns(headers);
    const rows = sortRows(snapshot.rows.filter(r => r.tab === t));
    const w = wr.get(t);
    if (w) {
      if (rows.length !== Number(w.row_count)) throw new Error(`refused: ${t}: ${rows.length} rows but the database had ${w.row_count} (writer tab)`);
      if (keysetHash(rows.map(r => r.row_key)) !== w.keyset_sha256) throw new Error(`refused: ${t}: key set differs from the database (writer tab)`);
    } else {
      if (rows.length !== Number(c.row_count)) throw new Error(`refused: ${t}: ${rows.length} rows but the copy had ${c.row_count}`);
      if (keysetHash(rows.map(r => r.row_key)) !== c.keyset_sha256) throw new Error(`refused: ${t}: key set differs from the copy`);
    }
    const pairs = [], csvRows = [];
    for (const r of rows) {
      const raw = r.row_raw;
      for (const h of headers) if (!Object.prototype.hasOwnProperty.call(raw, h)) throw new Error(`refused: ${t} ${r.row_key}: no column ${h}`);
      pairs.push([r.row_key, rowHash(headers.map(h => raw[h]))]);        // ALL columns, __urls included, before dropping
      csvRows.push(cols.map(h => raw[h]));
    }
    const csv = toCsv(cols, csvRows);
    if (w) {
      out.tabs[t] = { csv, rows: rows.length, owner: 'writer', write_event_id: String(w.write_event_id), copy_id: null, copy_utc: null,
        export_group: c.export_group instanceof Date ? c.export_group.toISOString().slice(0, 10) : c.export_group,
        status: null, tonight_status: c.status,             // review 2: tonight's copy status is not the pull's verdict here
        base_batch_id: 'none', keyset_sha256: w.keyset_sha256, header_sha256: sha(headers.join('\n')),
        combined_sha256: combinedHash(pairs), csv_sha256: sha(csv) };
      if (keepRowHashes) out.rowHashes[t] = pairs;
      continue;
    }
    out.tabs[t] = { csv, rows: rows.length, owner: 'copy', copy_id: c.copy_id, copy_utc: c.copy_utc instanceof Date ? c.copy_utc.toISOString() : c.copy_utc,
      export_group: c.export_group instanceof Date ? c.export_group.toISOString().slice(0, 10) : c.export_group, status: c.status,
      base_batch_id: asId(c.base_batch_id), keyset_sha256: c.keyset_sha256, header_sha256: sha(headers.join('\n')),
      combined_sha256: combinedHash(pairs), csv_sha256: sha(csv) };
    if (keepRowHashes) out.rowHashes[t] = pairs;
  }
  return out;
}

/** Read the views in ONE read-only REPEATABLE READ transaction (one consistent picture): the four of 0008 and, where
 *  0009 is in, research.writer_tab_pull (absent before 0009: plan 60 step 2 and step 5 run before it). */
export async function readSnapshot(client, tabs) {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    const lastCopy = (await client.query('SELECT tab, status, export_group::text AS export_group, copy_id, copy_utc, row_count, keyset_sha256, base_batch_id::text AS base_batch_id FROM research.raw_last_copy')).rows;
    const tabBatch = (await client.query('SELECT tab, newest_applied_batch_id::text AS newest_applied_batch_id FROM research.raw_tab_batch')).rows;
    const header = (await client.query('SELECT tab, headers, schema_version FROM research.raw_header')).rows;
    const rows = (await client.query('SELECT tab, row_key, sheet_row, row_raw FROM research.raw_row WHERE tab = ANY($1)', [tabs])).rows;
    const hasWriter = (await client.query(`SELECT to_regclass('research.writer_tab_pull') IS NOT NULL AS x`)).rows[0].x;
    const writer = hasWriter ? (await client.query('SELECT tab, write_event_id::text AS write_event_id, row_count::text AS row_count, keyset_sha256 FROM research.writer_tab_pull')).rows : [];
    await client.query('COMMIT');
    return { lastCopy, tabBatch, header, rows, writer };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  }
}

/** The whole pull. Writes nothing unless every check passed; refuses an output folder that is not empty. */
export async function runPull({ client, outDir, expectedTabs = ALL_TABS, meta = {}, keepRowHashes = false, now = new Date() }) {
  if (fs.existsSync(outDir) && fs.readdirSync(outDir).length) throw new Error(`refused: output folder ${outDir} is not empty`);
  const snap = await readSnapshot(client, expectedTabs);
  const b = buildPull(snap, { expectedTabs, keepRowHashes });
  fs.mkdirSync(outDir, { recursive: true });
  const manifest = { kind: 'nyc-db-pull', plan: 60, pulled_utc: now.toISOString(), ...meta, schema_version: b.schema_version,
    copies: b.copies, mixed_copies: b.mixed_copies,
    hash_rules: { row: 'sha256 of cells in header order (all columns, __urls included), each <utf8 bytes>:<text>',
      combined: 'sha256 of lines "<row_key>:<row hash>\\n" ordered by whole line, byte-wise', keyset: 'sha256 of keys byte-wise, joined by \\n' },
    tabs: {} };
  for (const [t, x] of Object.entries(b.tabs)) {
    fs.writeFileSync(path.join(outDir, `${t}.csv`), x.csv);
    const { csv, ...facts } = x;
    manifest.tabs[t] = facts;
  }
  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return { ...manifest, rowHashes: b.rowHashes };
}

// ---------------------------------------------------------------- the PC entry (pull.mjs): connection and output folder

export const PROD_ENDPOINT = 'ep-morning-hill-b4nfx1pk';      // same pin as tools/importer
const NEON_HOST_RE = /^(ep-[a-z0-9-]+)(\.[a-z0-9-]+)*\.neon\.tech$/;
const endpoint = h => h.toLowerCase().split('.')[0].replace(/-pooler$/, '');
const isLocal = h => h.startsWith('/') || ['localhost', '127.0.0.1'].includes(h);

/** Connection settings for target try|prod from config.json; the password only from env NYC_READER_PW (never printed). */
export function connectionFor(config, target, password) {
  const stop = m => { throw new Error(`refused: ${m}`); };
  if (!['try', 'prod'].includes(target)) stop('target must be try or prod');
  if (config.user !== 'nyc_reader') stop('config user must be nyc_reader (the read-only role)');
  const t = config.targets?.[target];
  if (!t?.host || !t?.database) stop(`config has no ${target} host and database`);
  const hTry = config.targets.try?.host ?? '', hProd = config.targets.prod?.host ?? '';
  if (!(isLocal(hTry) && isLocal(hProd))) {
    if (![hTry, hProd].every(h => NEON_HOST_RE.test(h.toLowerCase()))) stop('config hosts must both be Neon endpoints (ep-....neon.tech)');
    if (endpoint(hProd) !== PROD_ENDPOINT) stop(`config prod host is not the production endpoint ${PROD_ENDPOINT}`);
    if (endpoint(hTry) === PROD_ENDPOINT) stop('config try host is the production endpoint');
  }
  if (!password) stop('no password received (the launcher asks for it; paste it at the prompt)');
  if (t.ssl === false && !isLocal(t.host)) stop('ssl may be off only for a local test database');
  return { host: t.host, port: t.port ?? 5432, database: t.database, user: config.user, password,
           ssl: t.ssl === false ? false : { rejectUnauthorized: true }, application_name: 'nyc-db-pull', connectionTimeoutMillis: 30000 };
}

/** A new folder per pull, never reused: <pullsRoot>\<target>-<UTC stamp>. */
export const outFolder = (root, target, now = new Date()) =>
  path.join(root, `${target}-${now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}`);

// ---------------------------------------------------------------- plan 60 part 2: dry run, self-test, identity

export const NOT_PERMITTED = 'role "nyc_reader" is not permitted to log in';
/** Rule V: the dry run (login still off) passes ONLY on SQLSTATE 28000 with exactly the server's NOLOGIN message, which
 *  Postgres sends after the password was accepted. Anything else, a successful connection included, is STOP. */
export function dryRunVerdict(err) {
  if (!err) return 'STOP connected (login is on: it must be off for the dry run)';
  if (err.code === '28000' && err.message === NOT_PERMITTED) return 'DRY RUN OK (28000)';
  return `STOP ${err.code || 'no-sqlstate'}`;
}
/** Rule W / round 3 m3: what the launcher prints about the pasted text. Length only for a real password; for TEST_ input
 *  also the first 8 hex of its sha256 so Claude can compare (proves every character arrived). Never the text itself. */
export function passwordLine(pw) {
  const head = `password received: ${pw.length} chars, ${pw.startsWith('npg_') ? 'starts with npg_' : 'does NOT start with npg_'}`;
  return pw.startsWith('TEST_') ? `${head}, test sha256 ${sha(pw).slice(0, 8)}` : head;
}
/** Rule U: the connection really is the reader on the expected database (session_user, current_user, current_database). */
export function checkIdentity(row, database) {
  const got = [row?.session_user, row?.current_user, row?.current_database];
  if (got[0] !== 'nyc_reader' || got[1] !== 'nyc_reader' || got[2] !== database) throw new Error(`refused: connected as ${got.join(' / ')}, not nyc_reader / nyc_reader / ${database}`);
  return { session_user: got[0], current_user: got[1], current_database: got[2] };
}
