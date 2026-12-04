// Double-click entry (via pull-try.cmd / pull-prod.cmd):  node pull.mjs try|prod
// Plan 60: reads the last good nightly copy as the read-only role nyc_reader and writes one CSV per tab plus
// manifest.json into a NEW folder under config pullsRoot. The password comes only from the Windows user environment
// variable NYC_READER_PW and is never printed. Claude turns the role's login on before and off after (attended).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { connectionFor, outFolder, runPull, ALL_TABS } from './lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const target = process.argv[2];
const config = JSON.parse(fs.readFileSync(path.join(here, 'config.json'), 'utf8'));
// review m9: the commit that ran (HEAD) and whether this folder or the exporter has edits not committed
const git = (...a) => { try { return execFileSync('git', a, { cwd: path.join(here, '..', '..'), encoding: 'utf8' }).trim(); } catch { return null; } };
const head = git('rev-parse', 'HEAD') ?? 'unknown';
const dirty = git('status', '--porcelain', '--', 'tools/db-pull', 'tools/stories-export');
let client;
try {
  const conn = connectionFor(config, target, process.env.NYC_READER_PW ?? '');
  const outDir = outFolder(config.pullsRoot, target);
  client = new pg.Client(conn);
  await client.connect();
  await client.query(`SET statement_timeout = 120000; SET idle_in_transaction_session_timeout = 120000`);
  const m = await runPull({ client, outDir, expectedTabs: ALL_TABS,
    meta: { target, host: conn.host, database: conn.database, node: process.version,
            git: { head, uncommitted_changes: dirty === null ? 'unknown' : dirty !== '' } } });
  console.log('');
  for (const [t, x] of Object.entries(m.tabs)) console.log(`  ${t.padEnd(12)} ${String(x.rows).padStart(5)} rows  ${x.owner === 'writer' ? `writer event ${x.write_event_id}` : `copy ${x.copy_id}`}  combined ${x.combined_sha256.slice(0, 12)}`);
  console.log(`\n  DONE: ${outDir}`);
  process.exitCode = 0;
} catch (e) {
  console.log(`\n  FAILED: ${e.message}`);
  process.exitCode = 1;
} finally {
  if (client) await client.end().catch(() => {});      // always close: Claude then checks pg_stat_activity and turns login off
}
