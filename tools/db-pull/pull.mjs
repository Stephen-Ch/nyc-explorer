// Double-click entry (via pull-try.cmd, pull-try-dry.cmd, pull-selftest.cmd; pull-prod.cmd until Part 3):
//   node pull.mjs try|prod          the real pull
//   node pull.mjs try --dry         plan 60 part 2 rule V: connect with the login still OFF; prints DRY RUN OK (28000) or STOP
//   node pull.mjs --check           prints what arrived (length, npg_ prefix; test hash for TEST_ input) and exits
//   node pull.mjs --selftest        same as --check, never touches the network (rule W)
// Plan 60: reads the last good nightly copy as the read-only role nyc_reader and writes one CSV per tab plus
// manifest.json into a NEW folder under config pullsRoot. The password comes from NYC_READER_PW, which the launcher
// fills from a hidden prompt; it is read once, removed from this process's environment at once (so git and anything
// else started later never inherit it) and never printed. The LAST line printed is always DONE, DRY RUN OK (28000)
// or STOP <SQLSTATE or reason>: that is the line Stephen reads to Claude.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const password = process.env.NYC_READER_PW ?? '';
delete process.env.NYC_READER_PW;                                     // review 2 m1: before anything else runs

const { connectionFor, outFolder, runPull, ALL_TABS, dryRunVerdict, passwordLine, checkIdentity } = await import('./lib.mjs');
const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = f => args.includes(f);
const target = args.find(a => !a.startsWith('--'));
const last = line => { console.log(`\n  ${line}`); };

if (flag('--check') || flag('--selftest')) {
  console.log(`  ${passwordLine(password)}`);
  process.exit(password ? 0 : 1);
}

let client;
try {
  const config = JSON.parse(fs.readFileSync(path.join(here, 'config.json'), 'utf8'));
  const pg = (await import('pg')).default;
  const conn = connectionFor(config, target, password);
  if (flag('--dry')) {
    client = new pg.Client(conn);
    let err = null;
    try { await client.connect(); } catch (e) { err = e; client = null; }
    last(dryRunVerdict(err));
    process.exitCode = err && dryRunVerdict(err).startsWith('DRY RUN OK') ? 0 : 1;
  } else {
    // review m9: the commit that ran (HEAD) and whether this folder or the exporter has edits not committed
    const git = (...a) => { try { return execFileSync('git', a, { cwd: path.join(here, '..', '..'), encoding: 'utf8' }).trim(); } catch { return null; } };
    const head = git('rev-parse', 'HEAD') ?? 'unknown';
    const dirty = git('status', '--porcelain', '--', 'tools/db-pull', 'tools/stories-export');
    const outDir = outFolder(config.pullsRoot, target);
    client = new pg.Client(conn);
    await client.connect();
    // rule U: prove who we are before reading anything
    const identity = checkIdentity((await client.query('SELECT session_user::text AS session_user, current_user::text AS current_user, current_database()::text AS current_database')).rows[0], conn.database);
    await client.query(`SET statement_timeout = 120000; SET idle_in_transaction_session_timeout = 120000`);
    const m = await runPull({ client, outDir, expectedTabs: ALL_TABS,
      meta: { target, host: conn.host, database: conn.database, node: process.version, identity,
              git: { head, uncommitted_changes: dirty === null ? 'unknown' : dirty !== '' } } });
    console.log('');
    for (const [t, x] of Object.entries(m.tabs)) console.log(`  ${t.padEnd(12)} ${String(x.rows).padStart(5)} rows  ${x.owner === 'writer' ? `writer event ${x.write_event_id}` : `copy ${x.copy_id}`}  combined ${x.combined_sha256.slice(0, 12)}`);
    console.log(`\n  Folder: ${outDir}`);
    last('DONE');
    process.exitCode = 0;
  }
} catch (e) {
  console.log(`\n  ${e.message}`);
  last(`STOP ${e.code || (String(e.message).startsWith('refused') ? 'refused' : 'error')}`);
  process.exitCode = 1;
} finally {
  if (client) await client.end().catch(() => {});      // always close: Claude then checks pg_stat_activity and turns login off
}
