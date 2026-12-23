// Panel plan 3 (A34): the export never loses a story text without saying so. All tests run the command itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const CMD = path.join(import.meta.dirname, '..', 'export.mjs');
const q = v => (/[",\n;]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v);
const csv = (h, rows) => [h, ...rows].map(r => r.map(q).join(',')).join('\n') + '\n';
const IDS = ['ST001', 'ST002', 'ST003'];
const ok = (id, run = 'run-1', text = `Text ${id}`, check = 'ok') => [id, run, text, check];

// three 1877 stories at one place; hooks: ids whose hook is not approved; list: the story list
function world({ texts = IDS.map(i => ok(i)), hooksOff = [], list = IDS, era = '1877' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lost-')), f = n => path.join(dir, n), w = { dir, f, out: f('out.json') };
  w.write = ({ texts: t = texts, hooksOff: h = hooksOff, list: l = list } = {}) => {
    fs.writeFileSync(f('list.txt'), `${era} ${l.length} ${l.join(' ')}\n`);
    fs.writeFileSync(f('stories.csv'), csv(['story_id', 'hook (fresh wording)', 'original_source', 'original_link', 'notes'],
      IDS.map(i => [i, `Hook ${i}`, 'Tribune', 'https://www.loc.gov/x', h.includes(i) ? 'hook_ok no' : 'hook_ok yes'])));
    fs.writeFileSync(f('text.csv'), csv(['story_id', 'run_id', 'story_text', 'style_check'], t));
    const pts = [['place', 'academy'], ...IDS.map(i => ['story', i])];
    fs.writeFileSync(f('points.csv'), csv(['kind', 'id', 'place_id', 'name', 'confidence', 'in_box'], pts.map(([k, i]) => [k, i, 'academy', 'Academy', 'high', 'yes'])));
    fs.writeFileSync(f('latlon.csv'), csv(['kind', 'id', 'place_id', 'lat', 'lon', 'confidence'], pts.map(([k, i]) => [k, i, 'academy', '40.734', '-73.9885', 'high'])));
    fs.writeFileSync(f('names.csv'), 'place_id,era,name,evidence\n');
    fs.writeFileSync(f('index.csv'), `candidate_id,place_id,year,disposition,interests\nc1,academy,${era},keep,religion\n`);
    fs.writeFileSync(f('extra.csv'), 'era,place_id,slugs\n');
  };
  w.write();
  const base = ['--story-list', f('list.txt'), '--stories', f('stories.csv'), '--story-text', f('text.csv'), '--points', f('points.csv'),
    '--latlon', f('latlon.csv'), '--era-names', f('names.csv'), '--index', f('index.csv'), '--extra-interests', f('extra.csv')];
  w.raw = (...a) => { const r = spawnSync(process.execPath, [CMD, ...a], { encoding: 'utf8' }); return { code: r.status, log: r.stdout, err: r.stderr }; };
  w.run = (...a) => w.raw(...base, '--out', w.out, ...a);
  w.base = base;
  w.files = () => Object.fromEntries(fs.readdirSync(dir).filter(n => /json$/.test(n)).map(n => [n, fs.readFileSync(f(n), 'utf8')]));
  w.first = () => { const r = w.run('--no-previous'); assert.equal(r.code, 0, r.err); return w; };
  w.texts = () => Object.fromEntries(JSON.parse(fs.readFileSync(w.out, 'utf8')).groups.flatMap(g => g.stories).map(s => [s.id, s.text]));
  return w;
}
// the command must stop with this code and message, and leave every json file as it was
function stops(w, args, code, re) {
  const before = w.files(), r = w.run(...args);
  assert.equal(r.code, code, r.err); assert.match(r.err, re); assert.deepEqual(w.files(), before, 'nothing written');
  return r;
}

test('nothing lost: exports, says so; previous and output may be the same file; the manifest keeps the previous hash', () => {
  const w = world().first(), before = w.files()['out.json'];
  w.write({ texts: [...IDS.map(i => ok(i)), ok('ST002', 'run-2', 'Better text')] });
  const r = w.run('--previous', w.out);
  assert.equal(r.code, 0, r.err); assert.match(r.log, /texts lost since .*: none/); assert.match(r.log, /stories without text: 0/);
  assert.equal(w.texts().ST002, 'Better text');
  const m = JSON.parse(w.files()['out.json.manifest.json']);
  assert.match(m.previous, /^[0-9a-f]{64}$/); assert.notEqual(m.previous, m.outputs['out.json']); assert.notEqual(before, w.files()['out.json']);
});

test('a newer failed rewrite: named with its run and the older ok text; nothing written; the old text is not brought back', () => {
  const w = world().first();
  w.write({ texts: [...IDS.map(i => ok(i)), ok('ST001', 'run-2', 'Bad', 'fail: too long')] });
  const r = stops(w, ['--previous', w.out], 1, /ST001: newest text not ok \(run-2: "fail: too long"\); an older ok text exists \(run-1\)/);
  assert.match(r.err, /--allow-lost-text ST001$/m); assert.ok(!r.err.includes('ST002'));
  const a = w.run('--previous', w.out, '--allow-lost-text', 'ST001');
  assert.equal(a.code, 0, a.err); assert.match(a.log, /ST001 \(allowed\)/); assert.equal(w.texts().ST001, null);
});

test('a missing text row, a blank ok text, and a story dropped or taken off the list all count as lost', () => {
  let w = world().first();
  w.write({ texts: [ok('ST001'), ok('ST002', 'run-1', '  ')] });
  const r = stops(w, ['--previous', w.out], 1, /ST002: newest text ok but blank \(run-1\)/);
  assert.match(r.err, /ST003: no text row/);
  w = world().first(); w.write({ hooksOff: ['ST002'] });
  stops(w, ['--previous', w.out], 1, /ST002: story dropped: hook_ok not yes/);
  w = world().first(); w.write({ list: ['ST001', 'ST002'] });
  stops(w, ['--previous', w.out], 1, /ST003: not on the story list/);
});

test('the allowed list must be exact: too short stops, an id that lost nothing stops, the full list passes', () => {
  const w = world().first();
  w.write({ texts: [ok('ST001')] });
  const short = stops(w, ['--previous', w.out, '--allow-lost-text', 'ST002'], 1, /ST003: no text row/);
  assert.ok(!/^ {2}ST002/m.test(short.err));
  stops(w, ['--previous', w.out, '--allow-lost-text', 'ST001,ST002,ST003'], 1, /lost no text: ST001/);
  assert.equal(w.run('--previous', w.out, '--allow-lost-text', 'ST002, ST003').code, 0);
});

test('every run lists the stories without text, also a first export', () => {
  const w = world({ texts: [ok('ST001'), ok('ST002', 'run-1', 'x', 'fail')] });
  const r = w.run('--no-previous');
  assert.equal(r.code, 0, r.err); assert.match(r.log, /stories without text: 2\n {2}ST002: newest text not ok \(run-1: "fail"\)\n {2}ST003: no text row\n/);
});

test('a previous file that is missing, unreadable, not an export or of another era stops the run', () => {
  const w = world().first();
  fs.writeFileSync(w.f('broken.json'), '{'); fs.writeFileSync(w.f('other.json'), '{"a":1}'); fs.writeFileSync(w.f('null.json'), 'null');
  fs.writeFileSync(w.f('1902.json'), JSON.stringify({ version: 1, era: 1902, groups: [{ stories: [{ id: 'ST9', text: null }] }] }));
  stops(w, ['--previous', w.f('none.json')], 2, /can't be read/);
  stops(w, ['--previous', w.f('broken.json')], 2, /can't be read/);
  stops(w, ['--previous', w.f('other.json')], 2, /not a stories export file/);
  stops(w, ['--previous', w.f('null.json')], 2, /not a stories export file/);
  const good = JSON.parse(fs.readFileSync(w.out, 'utf8')), noText = structuredClone(good);
  delete noText.groups[0].stories[0].text;
  for (const bad of [{ ...good, groups: [] }, { ...good, version: undefined }, { ...good, era: undefined }, { ...good, groups: [{ stories: [] }] }, noText]) {
    fs.writeFileSync(w.f('bad.json'), JSON.stringify(bad));
    stops(w, ['--previous', w.f('bad.json')], 2, /not a stories export file/);
  }
  stops(w, ['--previous', w.f('1902.json')], 2, /era 1902, this export is for 1877/);
});

test('--previous or --no-previous: one is needed, not both; --no-previous stops when the output exists and works in any place', () => {
  const w = world();
  stops(w, [], 2, /give --previous .* or --no-previous/);
  stops(w, ['--no-previous', '--allow-lost-text', 'ST001'], 2, /needs --previous/);
  assert.equal(w.raw(...w.base.slice(0, 4), '--no-previous', ...w.base.slice(4), '--out', w.out).code, 0, 'in the middle');
  stops(w, ['--no-previous'], 2, /already exists/);
  stops(w, ['--previous', w.out, '--no-previous'], 2, /one of the two/);
});

test('an unknown option, a stray word, or an option without a value stops the run', () => {
  const w = world();
  stops(w, ['--no-previous', '--allow-lost', 'ST001'], 2, /unknown option --allow-lost/);
  stops(w, ['--no-previous', 'extra'], 2, /unknown option extra/);
  stops(w, ['--previous'], 2, /--previous needs a value/);
  stops(w, ['--previous', '--allow-lost-text', 'ST001'], 2, /--previous needs a value/);
});
