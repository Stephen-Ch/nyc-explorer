/**
 * NYC story writer (plan 47 stage 4 part 1, "story rows go through the database"; plans/plan-47-stage4-part1-draft8.md,
 * contract draft 8 + amendments 1-2). Lives in the same Apps Script project as export.gs and uses its config_(),
 * TOKEN, b64url_(), readTab_(), cellUrls_(), canonicalHash_(), LINK_COLUMNS, KEY_COLUMNS, GOOD and CLIENT_VERSION.
 * Environment pins come from constants.gs (production) or rehearsal/constants.gs (the "NYC rehearsal" project only).
 *
 * What it does, every 10 minutes outside 0:45-6:45am New York (trigger writer):
 *   1. result__A<n>.json and edit__...json files from the Drive inbox go to the database (api.put_result / put_edit),
 *      at most 4 a run: result files first, then edit files, each oldest first (contract C7 step 2); result logs are appended to RUNLOG, SUMMARY and FILES by their keys, read back,
 *      confirmed (api.logs_done), and only then the file moves to done (contract C7).
 *   2. the tracker tabs STORIES and STORY_TEXT get every database change (api.events_since), written as one rich-text
 *      row each, read back, and only then the copy cursor moves (api.copy_done).
 *   3. the queue tick (queue.gs, part 2; a stub until cutover item 10).
 *   4. one row in the status sheet's "writer" tab.
 * mirrorCheck (trigger 6:30am, installed at cutover): brings the copy up to date, compares every tracker row with the
 * database (api.mirror_result), and writes the morning status row the 7:00am alarm reads.
 * Attended only, from the editor: stopCheck() (contract C12 step 3), recoverLogs() (C12 step 6), rebuildStories() and
 * rebuildStoryText() (C12 step 7 and section 4 "Rebuild").
 *
 * Script Properties (besides export.gs's): writer_paused (any value stops every writer and mirrorCheck run at its
 * next check), and the writer's own keys, all starting "w." (file and tab backoff, wake counters, cached copy state,
 * heartbeat, the tick's alarmText). Keys starting "q47." belong to part 2.
 */

var WRITER = {
  TABS: ['STORIES', 'STORY_TEXT'],
  KEYS: { STORIES: ['story_id'], STORY_TEXT: ['story_id', 'run_id'] },   // the database's row keys (0009: <id>@<run>)
  LOGS: { runlog: 'RUNLOG', summary: 'SUMMARY', files: 'FILES' },
  RUN_MS: 360000,           // Apps Script's 6-minute limit
  MARGIN_MS: 90000,         // no new work with 90 seconds left (part 1 section 4)
  TICK_NEED_MS: 60000,      // the tick runs only with at least 60 seconds left (contract G1)
  ATTENDED_MS: 300000,      // recovery functions finish under 5 minutes (contract C12 step 5)
  MAX_FILES: 4,
  BACKOFF_MS: 1800000,      // flat 30 minutes (contract C7)
  MAX_TRIES: 6,
  AWAKE_MS: 240000,         // a Neon answer within 4 minutes: Neon is awake, the call costs no wake (contract G1)
  CAPS: { part1: 18, queue: 8 },
  QUIET_FROM: 45, QUIET_TO: 405,   // minutes after midnight New York: no writer run 0:45 to 6:45am
  HEARTBEAT_HOURS: 8,
  STRAY_MS: 3600000,        // mirrorCheck names an inbox file with an unknown name after 60 minutes
  TIMEOUT_S: 30,
  CHUNK_ROWS: 200,          // rows per write in rebuildTab
  FOLDERS: ['results', 'results/done', 'results/stopped', 'edits', 'edits/done', 'edits/stopped',
            'queue-edits', 'queue-edits/stopped', 'assignments', 'assignments/stopped', 'reports', 'overnight'],
  STOPPED: ['results/stopped', 'edits/stopped', 'queue-edits/stopped', 'assignments/stopped'],
  RESULT_NAME: /^result__(A[0-9]+)\.json$/,
  EDIT_NAME: /^edit__[0-9]{8}-[0-9]{4}__[A-Za-z0-9._-]{1,100}\.json$/,
};
var WRITER_TOKEN = { role: 'nyc_writer', sub: 'nyc-writer' };   // aud, kid and lifetime as export.gs TOKEN

// ---------------------------------------------------------------- entry points

/** Trigger every 10 minutes. */
function writer() {
  var props = PropertiesService.getScriptProperties();
  if (wQuiet_(new Date())) return;                                   // writer hours, before any lock or call
  if (props.getProperty('writer_paused')) return;
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;                                   // another writer, mirrorCheck or attended run
  var run = wNewRun_('writer', props), cfg = null;
  try {
    wCheck_(run);
    cfg = wConfig_(run);
    props.setProperty('w.heartbeat', new Date().toISOString());
    wWriterRun_(run, cfg);
  } catch (e) {
    if (e.wStop === 'env' || !cfg) throw e;                          // a pin or whoami refusal fails the execution, visibly
    if (!e.wStop) run.notes.push('error: ' + e.message);
  } finally {
    try { if (cfg && !run.stopped) wStatusRow_(run, cfg); } catch (e2) { console.log('writer status row not written: ' + e2.message); }
    SpreadsheetApp.flush();                                          // nothing buffered lands after the release (C12 step 3)
    lock.releaseLock();
  }
}

/** Trigger 6:30am (installed at cutover item 13). Copy up to date, mirror check, the morning status row. */
function mirrorCheck() {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('writer_paused')) return;                    // contract C9 test 19: nothing at all while paused
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(60000)) throw new Error('mirrorCheck: the script lock stayed busy for 60 seconds');
  var run = wNewRun_('mirror', props), cfg;
  try {
    wCheck_(run);
    cfg = wConfig_(run);
    wMirrorRun_(run, cfg);
  } catch (e) {
    if (e.wStop !== 'paused') throw e;
  } finally {
    SpreadsheetApp.flush();
    lock.releaseLock();
  }
}

/** Contract C12 step 3: a 30-second probe of the script lock. "drained" = no writer or mirrorCheck run holds it. */
function stopCheck() {
  var props = PropertiesService.getScriptProperties();
  var lock = LockService.getScriptLock();
  if (lock.tryLock(30000)) {
    props.setProperty('w.drainedUtc', new Date().toISOString());
    SpreadsheetApp.flush();
    lock.releaseLock();
    console.log('stopCheck: drained');
    return 'drained';
  }
  console.log('stopCheck: busy');
  return 'busy';
}

/** Contract C12 step 6 (attended, also while writer_paused): every batch whose logs are not confirmed, a page of 20 at
 *  a time from the first page, appended by key and confirmed. Safe to run again from the start. */
function recoverLogs() {
  var props = PropertiesService.getScriptProperties();
  var lock = LockService.getScriptLock();
  lock.waitLock(60000);
  var run = wNewRun_('attended', props), out = { confirmed: [], stopped: [], pages: 0, done: false };
  try {
    var cfg = wConfig_(run), after = 0;
    for (;;) {
      if (wTimeLeft_(run) < 60000) { out.note = 'time: run recoverLogs again'; break; }
      var page = wCall_(run, cfg, 'unfinished_logs', { after_batch_id: after, max_batches: 20 }, null);
      out.pages++;
      if (page.status !== 'PASS') throw new Error('unfinished_logs: ' + JSON.stringify(page).slice(0, 300));
      if (!page.batches.length) { out.done = true; break; }
      for (var bi = 0; bi < page.batches.length; bi++) {
        var b = page.batches[bi];
        if (wTimeLeft_(run) < 60000) { out.note = 'time: run recoverLogs again'; break; }      // review 8
        var r = wReconcile_(run, cfg, b.batch_id, b.logs);
        if (r.short) { out.stopped.push(b.batch_id); continue; }
        if (r.diff) { wReport_(cfg, 'log-diff__' + b.assignment_id, { batch_id: b.batch_id, diff: r.diff }); out.stopped.push(b.batch_id); continue; }
        var ld = wCall_(run, cfg, 'logs_done', { batch_id: b.batch_id, keys: r.keys }, null);
        if (ld.status === 'PASS') out.confirmed.push(b.batch_id); else out.stopped.push(b.batch_id);
      }
      if (out.note) break;
      after = page.last_batch_id;
    }
  } finally {
    SpreadsheetApp.flush();
    lock.releaseLock();
  }
  console.log('recoverLogs: ' + JSON.stringify(out));
  return out;
}

/** Attended rebuilds (the editor's Run button passes no arguments). */
function rebuildStories() { return rebuildTab('STORIES'); }
function rebuildStoryText() { return rebuildTab('STORY_TEXT'); }

/** Contract C12 step 7 and part 1 section 4: rewrite a writer tab whole from api.tab_snapshot, after saving every
 *  differing tracker row to a report; read back. Moves no cursor and calls no events_since. */
function rebuildTab(tab) {
  if (WRITER.TABS.indexOf(tab) < 0) throw new Error('rebuildTab: ' + tab + ' is not a writer tab');
  var props = PropertiesService.getScriptProperties();
  var lock = LockService.getScriptLock();
  lock.waitLock(60000);
  var run = wNewRun_('attended', props), out;
  try {
    var cfg = wConfig_(run);
    var snap = wCall_(run, cfg, 'tab_snapshot', { tab: tab }, null);
    if (snap.status !== 'PASS') throw new Error('tab_snapshot ' + tab + ': ' + JSON.stringify(snap).slice(0, 300));
    var sheet = SpreadsheetApp.openById(cfg.trackerId).getSheetByName(tab);
    var model = wReadTab_(sheet, tab);
    var want = {}, diffs = [];
    snap.rows.forEach(function (r) { want[r.row_key] = r.row; });
    Object.keys(model.index).forEach(function (k) {
      var rows = model.index[k];
      if (!want[k] || rows.length > 1 || !wSame_(model.states[rows[0]], wStateOf_(model, want[k]))) {
        diffs.push({ key: k, tracker: rows.map(function (n) { return model.states[n]; }), database: want[k] || null });
      }
    });
    snap.rows.forEach(function (r) { if (!model.index[r.row_key]) diffs.push({ key: r.row_key, tracker: [], database: r.row }); });
    model.unkeyed.forEach(function (n) { diffs.push({ key: '(no key)', sheet_row: n, tracker: [model.states[n]], database: null }); });
    if (diffs.length) wReport_(cfg, 'rebuild__' + tab, { tab: tab, event_id: snap.event_id, differences: diffs });
    snap.rows.forEach(function (r) { wHeadersFit_(model, r.row); });
    // clear, then write in chunks; numbers kept as text
    var need = snap.rows.length + 1;
    if (need > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), need - sheet.getMaxRows());
    if (model.lastRow > 1) sheet.getRange(2, 1, model.lastRow - 1, model.ncols).clearContent();
    for (var i = 0; i < snap.rows.length; i += WRITER.CHUNK_ROWS) {
      var chunk = snap.rows.slice(i, i + WRITER.CHUNK_ROWS);
      var range = sheet.getRange(2 + i, 1, chunk.length, model.ncols);
      range.setNumberFormat('@');
      range.setRichTextValues(chunk.map(function (r) { return wRich_(model, wStateOf_(model, r.row)); }));
    }
    SpreadsheetApp.flush();
    var back = wReadTab_(sheet, tab), bad = [];
    snap.rows.forEach(function (r) {
      var rows = back.index[r.row_key] || [];
      if (rows.length !== 1 || !wSame_(back.states[rows[0]], wStateOf_(back, r.row))) bad.push(r.row_key);
    });
    if (Object.keys(back.index).length !== snap.rows.length) bad.push('row count ' + Object.keys(back.index).length + ' of ' + snap.rows.length);
    if (bad.length) throw new Error('rebuildTab ' + tab + ': read-back differs for ' + bad.slice(0, 20).join(', '));
    out = { tab: tab, rows: snap.rows.length, event_id: snap.event_id, differences: diffs.length };
  } finally {
    SpreadsheetApp.flush();
    lock.releaseLock();
  }
  console.log('rebuildTab: ' + JSON.stringify(out));
  return out;
}

// ---------------------------------------------------------------- one writer run (contract C7)

function wWriterRun_(run, cfg) {
  var props = run.props;
  var waitUntil = Number(props.getProperty('w.backoff') || 0);
  if (Date.now() < waitUntil) { run.notes.push('whole-writer wait until ' + new Date(waitUntil).toISOString()); return; }
  var inbox = wListInbox_(run);                          // Drive only: no Neon
  var due = wDueFiles_(run, inbox);
  try {
    for (var i = 0; i < due.length; i++) {
      if (wTimeLeft_(run) < WRITER.MARGIN_MS) { run.leftover.push((due.length - i) + ' files'); break; }
      if (due[i].kind === 'edit' && wResultsPending_(run, inbox)) {          // part B C2: results first, also across runs
        run.notes.push('edits wait: result pending (' + (due.length - i) + ' edit files)');
        break;
      }
      try { wFile_(run, cfg, due[i], inbox); }
      catch (e) {
        if (e.wStop || e.wTransport || e.wBudget) throw e;
        // a Drive or Sheets error on one file: it stays where it is and is tried again next run (its logs by key)
        run.notes.push(due[i].name + ': ' + e.message);
      }
    }
    WRITER.TABS.forEach(function (tab) {
      if (!wTabDue_(run, tab)) return;
      if (wTimeLeft_(run) < WRITER.MARGIN_MS) { run.leftover.push(tab + ' copy'); return; }
      wCopyTab_(run, cfg, tab, 'part1');
    });
  } catch (e) {
    if (e.wStop) throw e;
    if (e.wBudget) run.notes.push('part 1 wake budget used up: Neon work waits for tomorrow');
    else if (e.wTransport) {                              // contract C7: the whole writer, tick included, waits 30 minutes
      run.transport = e.message;
      props.setProperty('w.backoff', String(Date.now() + WRITER.BACKOFF_MS));
      return;
    } else throw e;
  }
  if (wTimeLeft_(run) >= WRITER.TICK_NEED_MS) wTick_(run, cfg, inbox);
  else run.notes.push('no time left for the queue tick');
}

// the queue tick (contract G1); a transport error inside it never starts the whole-writer wait
function wTick_(run, cfg, inbox) {
  var props = run.props;
  var ctx = {
    door: function (fn, args) {
      try { return wCall_(run, cfg, fn, args || {}, 'queue'); }
      catch (e) {
        if (e.wStop) throw e;
        if (e.wBudget) return { budget: 'refused' };
        return { transport: e.message };
      }
    },
    env: WRITER_PINS.env,
    folders: JSON.parse(JSON.stringify(WRITER_PINS.folders)),
    nowUtc: new Date().toISOString(),
    msLeft: function () { return wTimeLeft_(run); },
    wakeLeft: function () { var w = wWake_(props); return Math.max(0, WRITER.CAPS.queue - w.queue); },
    awake: wAwake_(run),
    copyFresh: props.getProperty('w.copyFresh') === 'true',
    copyFreshUtc: props.getProperty('w.copyFreshUtc') || null,
    pendingResults: wPendingIds_(inbox),
    scanComplete: inbox.scanComplete,
    // STORY-PLAN v2.0 part B C1: edit files still in edits after this run's file stage (a file moved this run, to done
    // or stopped, no longer counts), and whether the edits folder was listed at all
    pendingEdits: inbox.edits.filter(function (f) { return !f.moved; }).length,
    editsScanComplete: inbox.editsScanComplete,
  };
  var out;
  // ChatGPT round 2 B2: "unsure" is saved BEFORE the tick starts, so a run killed part way (after a hand-out, before its
  // answer is saved) leaves edits held; "ok" is saved only after the new open-until time
  props.setProperty('w.tickOk', 'false');
  try { out = queueTick_(ctx); }
  catch (e) {
    if (e.wStop) throw e;
    props.setProperty('w.tickOk', 'false');               // part B B2: edit files wait until a tick finishes
    run.notes.push('queue tick error: ' + e.message); return;
  }
  run.tick = out || {};
  props.setProperty('w.alarmText', String(run.tick.alarmText || ''));
  if (run.tick.nextDueUtc) props.setProperty('w.nextDueUtc', run.tick.nextDueUtc); else props.deleteProperty('w.nextDueUtc');
  // part B C2: until when an assignment is open (the tick's answer; the writer reads no q47. key, contract G1)
  if (run.tick.openUntilUtc) props.setProperty('w.openUntilUtc', run.tick.openUntilUtc); else props.deleteProperty('w.openUntilUtc');
  if (run.tick.tickComplete === true) props.setProperty('w.tickOk', 'true');
}

// ---------------------------------------------------------------- inbox

/** Lists results and edits (names only). pending = assignment ids of result files the database has not accepted at
 *  their current bytes; scanComplete = the whole results folder was listed (contract G1). */
function wListInbox_(run) {
  // pendingFiles by Drive file id (ChatGPT 5: two files may share a name); the tick gets their assignment ids
  var out = { results: [], edits: [], pendingFiles: [], scanComplete: false, editsScanComplete: false };
  var list = function (key, re) {
    var it = DriveApp.getFolderById(WRITER_PINS.folders[key]).getFiles(), found = [];
    while (it.hasNext()) {
      var f = it.next(), name = f.getName();
      if (!re.test(name)) continue;
      found.push({ file: f, id: f.getId(), name: name, created: f.getDateCreated().getTime(), size: f.getSize(),
                   mtime: f.getLastUpdated().getTime(), kind: key === 'results' ? 'result' : 'edit' });
    }
    return found.sort(function (a, b) { return a.created - b.created || (a.name < b.name ? -1 : 1); });
  };
  try { out.results = list('results', WRITER.RESULT_NAME); out.scanComplete = true; }
  catch (e) { run.notes.push('results listing failed: ' + e.message); }
  try { out.edits = list('edits', WRITER.EDIT_NAME); out.editsScanComplete = true; }
  catch (e) { run.notes.push('edits listing failed: ' + e.message); }
  out.results.forEach(function (f) {
    var c = wFileCache_(run.props, f.id);
    var accepted = c.acc && c.size === f.size && c.mtime === f.mtime;     // changed bytes: pending again (ChatGPT round 4)
    if (!accepted) out.pendingFiles.push({ id: f.id, aid: WRITER.RESULT_NAME.exec(f.name)[1] });
  });
  return out;
}

// contract C7 step 2 on purpose: ALL due result files first, then edit files, each group oldest first (not one merged order)
function wDueFiles_(run, inbox) {
  var now = Date.now();
  var ok = function (f) { var c = wFileCache_(run.props, f.id); return !(c.next > now); };
  // STORY-PLAN v2.0 part B C2: no edit file is sent while a result file is pending (results first, also across runs)
  // or while an assignment is open (its result could still come); the edits stay in the folder and are named
  // (a result pending at the listing is checked again right before the first edit, after this run's results: wFile_)
  // ChatGPT round 1 (B1, B2): held through the assignment's end (expiry + grace), and also while the results folder was
  // not listed this run or the last queue tick did not finish (it may not know of an open assignment). Fail closed: a
  // writer that has never finished a tick holds edits too. The database edit fence (0011) is the safety; these holds
  // only keep a night's result from being refused.
  var hold = '', until = Date.parse(run.props.getProperty('w.openUntilUtc') || '');
  if (!inbox.scanComplete) hold = 'edits wait: results folder not listed';
  else if (run.props.getProperty('w.tickOk') !== 'true') hold = 'edits wait: last queue tick did not finish';
  else if (until > now) hold = 'edits wait: assignment open until ' + new Date(until).toISOString();
  var edits = hold ? [] : inbox.edits;
  if (hold && inbox.edits.length) run.notes.push(hold + ' (' + inbox.edits.length + ' edit files)');
  var due = inbox.results.filter(ok).concat(edits.filter(ok));
  var waiting = inbox.results.length + edits.length - due.length;
  if (waiting) run.notes.push(waiting + ' file(s) in backoff');
  if (due.length > WRITER.MAX_FILES) run.leftover.push((due.length - WRITER.MAX_FILES) + ' files over the cap of ' + WRITER.MAX_FILES);
  return due.slice(0, WRITER.MAX_FILES);
}

function wFileCache_(props, id) {
  try { return JSON.parse(props.getProperty('w.f.' + id) || '{}'); } catch (e) { return {}; }
}
function wFileSave_(props, id, c) { props.setProperty('w.f.' + id, JSON.stringify(c)); }

/** One inbox file: database answer, logs (results), then the move. */
function wFile_(run, cfg, f, inbox) {
  var props = run.props, c = wFileCache_(props, f.id);
  var blob = f.file.getBlob(), bytes = blob.getBytes(), text = blob.getDataAsString('UTF-8');
  var sha = wHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes));
  var md5 = wHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, bytes));
  if (c.acc && c.acc !== sha) delete c.acc;
  c.size = f.size; c.mtime = f.mtime; c.name = f.name;
  var ans = wCall_(run, cfg, f.kind === 'result' ? 'put_result' : 'put_edit', {
    drive_file_id: f.id, file_name: f.name, drive_modified_utc: new Date(f.mtime).toISOString(), md5: md5, sha256: sha, content: text,
  }, 'part1');
  run.counts.files++;
  var status = ans && ans.status;
  // ChatGPT round 3: the answer belongs to the bytes sent; a file replaced meanwhile is never moved on it. It stays in
  // its inbox folder, pending (its size or time differs from the cache), and the next run sends the new bytes.
  var replaced = function () {
    if (wSameVersion_(f)) return false;
    run.notes.push(f.name + ' was replaced while it was being handled: left in place for the next run');
    return true;
  };
  if (status === 'PASS' || status === 'ALREADY') {
    delete c.next;                                          // tries kept: a logs_done refusal keeps counting (review 6)
    // PASS or ALREADY: the batch's events may not be copied yet (a lost reply), so both tabs are work (review 1)
    WRITER.TABS.forEach(function (t) { wTabSet_(props, t, { behind: true }); });
    if (f.kind === 'edit') { if (!replaced()) wMove_(f, 'edits/done'); props.deleteProperty('w.f.' + f.id); return; }
    c.acc = sha; c.batch = ans.batch_id;                    // the accepted version: size and time as listed
    wFileSave_(props, f.id, c);
    var changed = !wSameVersion_(f);
    if (!changed) wDropPending_(inbox, f);
    if (!ans.logs_done) {
      var r = wReconcile_(run, cfg, ans.batch_id, ans.logs);
      if (r.short) { run.notes.push(f.name + ': ' + r.short + '; next run repeats'); return; }   // review 5: stays in results
      if (r.diff) {
        wReport_(cfg, 'log-diff__' + WRITER.RESULT_NAME.exec(f.name)[1], { file: f.name, batch_id: ans.batch_id, diff: r.diff });
        wStopFile_(f, 'results/stopped', 'log rows differ: see the log-diff report');
        props.deleteProperty('w.f.' + f.id);
        return;
      }
      var ld = wCall_(run, cfg, 'logs_done', { batch_id: ans.batch_id, keys: r.keys }, 'part1');
      if (!ld || ld.status !== 'PASS') { wRetryFile_(run, f, c, inbox, 'logs_done ' + ((ld && ld.reason) || JSON.stringify(ld))); return; }
    }
    if (replaced()) return;                                  // logs of the accepted batch are done; the new bytes wait
    wMove_(f, 'results/done');
    props.deleteProperty('w.f.' + f.id);
  } else if (replaced()) {
    return;
  } else if (status === 'STOPPED') {
    wStopFile_(f, f.kind === 'result' ? 'results/stopped' : 'edits/stopped', 'STOPPED: ' + (ans.reason || ''));
    props.deleteProperty('w.f.' + f.id);
    if (f.kind === 'result') wDropPending_(inbox, f);
  } else {                                                  // RETRY, or anything unexpected
    wRetryFile_(run, f, c, inbox, status === 'RETRY' ? String(ans.reason || '') : (status || 'no status') + ' ' + JSON.stringify(ans));
  }
}

// a RETRY-like answer: 30 minutes; the 6th moves the file to stopped (review 6: logs_done STOPPED counts too)
function wRetryFile_(run, f, c, inbox, why) {
  var props = run.props;
  c.tries = (c.tries || 0) + 1;
  run.notes.push(f.name + ' try ' + c.tries + ': ' + String(why).slice(0, 200));
  if (c.tries >= WRITER.MAX_TRIES) {
    wStopFile_(f, f.kind === 'result' ? 'results/stopped' : 'edits/stopped', 'RETRY ' + c.tries + ' times: ' + why);
    props.deleteProperty('w.f.' + f.id);
    if (f.kind === 'result') wDropPending_(inbox, f);
  } else {
    c.next = Date.now() + WRITER.BACKOFF_MS;
    wFileSave_(props, f.id, c);
  }
}

// the file still has the size and modified time it was listed with
function wSameVersion_(f) {
  try { return f.file.getSize() === f.size && f.file.getLastUpdated().getTime() === f.mtime; } catch (e) { return false; }
}
function wDropPending_(inbox, f) {
  inbox.pendingFiles = inbox.pendingFiles.filter(function (x) { return x.id !== f.id; });
}
// part B C2: a result file still in results that the database has not accepted at its current bytes
function wResultsPending_(run, inbox) {
  return inbox.results.some(function (f) {
    if (f.moved) return false;
    var c = wFileCache_(run.props, f.id);
    return !(c.acc && c.size === f.size && c.mtime === f.mtime);
  });
}

function wPendingIds_(inbox) {
  var ids = [];
  inbox.pendingFiles.forEach(function (x) { if (ids.indexOf(x.aid) < 0) ids.push(x.aid); });
  return ids;
}

// move, then read the parents back (a file leaves the pending set only after a move the writer read back)
function wMove_(f, key) {
  var dest = DriveApp.getFolderById(WRITER_PINS.folders[key]);
  f.file.moveTo(dest);
  var it = f.file.getParents(), there = false;
  while (it.hasNext()) if (it.next().getId() === dest.getId()) there = true;
  if (!there) throw new Error('move of ' + f.name + ' to ' + key + ' not read back');
  f.moved = true;                                       // read back: no longer in the inbox (part B C1 counts on it)
}
function wStopFile_(f, key, why) {
  try { f.file.setDescription(String(why).slice(0, 4000)); } catch (e) { /* the reason is in writer_log too */ }
  wMove_(f, key);
}

// ---------------------------------------------------------------- result logs (contract C7, amendment 1)

/** Each stored log row by its key: none in the tab: append; exactly one equal row: skip; else stop (diff). After the
 *  appends the tabs are read back and every key must be there exactly once with equal cells. Returns {keys} or {diff}. */
function wReconcile_(run, cfg, batchId, logs) {
  var ss = SpreadsheetApp.openById(cfg.trackerId), keys = [], plan = [];
  var dests = ['runlog', 'summary', 'files'];
  for (var d = 0; d < dests.length; d++) {
    var dest = dests[d], rows = (logs && logs[dest]) || [];
    if (!rows.length) continue;
    var sheet = ss.getSheetByName(WRITER.LOGS[dest]);
    if (!sheet) return { diff: { dest: dest, reason: 'tab ' + WRITER.LOGS[dest] + ' missing' } };
    var tab = wReadLog_(sheet, dest);
    if (tab.error) return { diff: { dest: dest, reason: tab.error } };
    for (var i = 0; i < rows.length; i++) {
      var key = wStoredKey_(dest, rows[i]);
      if (!key) return { diff: { dest: dest, row: rows[i], reason: 'stored row has no key' } };
      var cells = wLogCells_(tab.headers, rows[i]);
      if (cells.error) return { diff: { dest: dest, key: key, reason: cells.error } };
      var found = tab.byKey[key] || [];
      if (found.length === 0) plan.push({ sheet: sheet, cells: cells.cells });
      else if (found.length > 1 || !wSameCells_(found[0], cells.cells)) {
        return { diff: { dest: dest, key: key, stored: cells.cells, tracker: found } };
      }
      keys.push({ dest: dest, key: key, cells: cells.cells });
    }
  }
  plan.forEach(function (p) {
    wCheck_(run);
    p.sheet.appendRow(p.cells.map(function (v) { return "'" + v; }));   // ' keeps text as text (and one leading ' as is)
  });
  if (plan.length) SpreadsheetApp.flush();
  var again = {};
  for (var k = 0; k < keys.length; k++) {
    var x = keys[k];
    if (!again[x.dest]) again[x.dest] = wReadLog_(ss.getSheetByName(WRITER.LOGS[x.dest]), x.dest);
    var back = again[x.dest].byKey[x.key] || [];
    if (!back.length) return { short: x.key + ' not yet visible after the append' };
    if (back.length !== 1 || !wSameCells_(back[0], x.cells)) return { diff: { dest: x.dest, key: x.key, stored: x.cells, tracker: back, after: 'append' } };
  }
  return { keys: keys.map(function (x) { return x.key; }) };
}

// a log tab: headers (trailing blanks dropped) and its rows by key
function wReadLog_(sheet, dest) {
  var v = sheet.getDataRange().getDisplayValues(), headers = (v[0] || []).slice();
  while (headers.length && headers[headers.length - 1] === '') headers.pop();
  var col = dest === 'runlog' ? headers.indexOf('note') : headers.indexOf('log_key');
  if (col < 0) return { error: WRITER.LOGS[dest] + ' has no ' + (dest === 'runlog' ? 'note' : 'log_key') + ' column' };
  var byKey = {};
  for (var i = 1; i < v.length; i++) {
    var row = headers.map(function (h, k) { return v[i][k] == null ? '' : String(v[i][k]); });
    var key = dest === 'runlog' ? wNoteKey_(row[col]) : row[col];
    if (key) (byKey[key] = byKey[key] || []).push(row);
  }
  return { headers: headers, byKey: byKey };
}
function wNoteKey_(note) { var m = / \| key:(A[0-9]+\.runlog\.[0-9]+)$/.exec(String(note || '')); return m ? m[1] : ''; }
function wStoredKey_(dest, row) { return dest === 'runlog' ? wNoteKey_(row.note) : (row.log_key || ''); }
function wLogCells_(headers, row) {
  var extra = Object.keys(row).filter(function (k) { return headers.indexOf(k) < 0; });
  if (extra.length) return { error: 'stored row has fields the tab lacks: ' + extra.join(', ') };
  return { cells: headers.map(function (h) { return row[h] == null ? '' : String(row[h]); }) };
}
function wSameCells_(a, b) {
  if (a.length !== b.length) return false;
  for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// ---------------------------------------------------------------- tracker copy (part 1 section 4)

function wTabCache_(props, tab) {
  try { return JSON.parse(props.getProperty('w.tab.' + tab) || '{}'); } catch (e) { return {}; }
}
function wTabSet_(props, tab, patch) {
  var c = wTabCache_(props, tab);
  Object.keys(patch).forEach(function (k) { if (patch[k] === undefined) delete c[k]; else c[k] = patch[k]; });
  props.setProperty('w.tab.' + tab, JSON.stringify(c));
  return c;
}
// a tab is work when not stopped, not in its backoff, and its copy is behind (or not yet known)
function wTabDue_(run, tab) {
  var c = wTabCache_(run.props, tab);
  if (c.stopped) return false;
  if (c.next && c.next > Date.now()) return false;
  return c.behind !== false;
}

/** One page of events: every row key's chain up to hw, written and read back, then copy_done. */
// returns 'done' (up to date), 'more' (another page waits), 'fail', 'stopped', 'time' or 'notmine'
function wCopyTab_(run, cfg, tab, budget) {
  var props = run.props;
  // an HTTP error answer on the copy is a short tab failure; no reply at all stays a transport error (review 3)
  var call = function (fn, args) {
    try { return wCall_(run, cfg, fn, args, budget); }
    catch (e) { if (e.wHttp) return { httpError: e.message }; throw e; }
  };
  var ans = call('events_since', { tab: tab });
  if (!ans || ans.status !== 'PASS') {
    if (ans && /not writer-owned/.test(String(ans.reason))) { wTabSet_(props, tab, { behind: false }); run.notes.push(tab + ' is not writer-owned'); return 'notmine'; }
    return wTabFail_(run, cfg, tab, 'events_since: ' + (ans && ans.httpError ? ans.httpError : JSON.stringify(ans).slice(0, 300)));
  }
  if (!ans.events.length) {
    wTabSet_(props, tab, { behind: false, fails: 0, next: undefined });
    return 'done';
  }
  var sheet, model;
  try {
    sheet = SpreadsheetApp.openById(cfg.trackerId).getSheetByName(tab);
    if (!sheet) throw new Error('tab ' + tab + ' missing');
    model = wReadTab_(sheet, tab);
  } catch (e) { if (e.wStop) throw e; return wTabFail_(run, cfg, tab, 'read: ' + e.message); }
  var order = [], chains = {};
  ans.events.forEach(function (ev) {
    if (!chains[ev.row_key]) { chains[ev.row_key] = []; order.push(ev.row_key); }
    chains[ev.row_key].push(ev);
  });
  for (var i = 0; i < order.length; i++) {
    var key = order[i], chain = chains[key];
    var allowed = [chain[0].kind === 'add' ? null : chain[0].old_row].concat(chain.map(function (e) { return e.kind === 'retire' ? null : e.new_row; }));
    var target = allowed[allowed.length - 1];
    var rows = model.index[key] || [];
    var why = '';
    for (var a = 0; a < allowed.length && !why; a++) if (allowed[a]) why = wHeadersFit_(model, allowed[a], true);
    if (!why && rows.length > 1) why = 'key ' + key + ' is in ' + rows.length + ' tracker rows';
    var state = rows.length ? model.states[rows[0]] : null;
    var targetState = target ? wStateOf_(model, target) : null;
    if (!why && wSame_(state, targetState)) continue;
    if (!why && !allowed.some(function (s) { return wSame_(state, s ? wStateOf_(model, s) : null); })) {
      why = 'tracker value of ' + key + ' is not in its chain';
    }
    if (!why) {
      if (wTimeLeft_(run) < WRITER.MARGIN_MS) { run.leftover.push(tab + ' copy'); return 'time'; }    // cursor stays
      try {
        wCheck_(run);
        model.run = run; model.observed = null;
        why = wWriteRow_(sheet, model, key, rows[0], targetState);
      } catch (e) { if (e.wStop) throw e; return wTabFail_(run, cfg, tab, 'write ' + key + ': ' + e.message); }
      run.counts.events++;
    }
    if (why) {
      var seen = model.observed || {};            // ChatGPT round 2: the row as found at the re-read, not the cached one
      wTabStop_(run, cfg, tab, why, { key: key, sheet_row: seen.sheet_row || rows[0] || null,
        observed: seen.observed || null, tracker_at_read: rows.map(function (n) { return model.states[n]; }), chain: chain });
      return 'stopped';
    }
  }
  var done = call('copy_done', { tab: tab, event_id: ans.page_last });
  if (!done || done.status !== 'PASS') return wTabFail_(run, cfg, tab, 'copy_done: ' + (done && done.httpError ? done.httpError : JSON.stringify(done).slice(0, 300)));
  wTabSet_(props, tab, { behind: ans.page_last < ans.hw, fails: 0, next: undefined });
  props.setProperty('w.copyFresh', String(!!done.copy_fresh));
  props.setProperty('w.copyFreshUtc', new Date().toISOString());
  return ans.page_last < ans.hw ? 'more' : 'done';
}

// a short failure (HTTP error, Sheets exception): no flag, cursor stays, 30 minutes; the 6th in a row stops the tab with a
// report. Reaching the planned 90-second cutoff is NOT a failure: no backoff, no count, the next run continues (test 30;
// ChatGPT rounds 1-2)
function wTabFail_(run, cfg, tab, why) {
  var c = wTabCache_(run.props, tab), fails = (c.fails || 0) + 1;
  run.notes.push(tab + ' copy failure ' + fails + ': ' + why);
  run.props.setProperty('w.copyFresh', 'false');
  run.props.setProperty('w.copyFreshUtc', new Date().toISOString());
  if (fails >= WRITER.MAX_TRIES) { wTabStop_(run, cfg, tab, fails + ' copy failures in a row: ' + why, { last: why }); return 'stopped'; }
  wTabSet_(run.props, tab, { fails: fails, next: Date.now() + WRITER.BACKOFF_MS });
  return 'fail';
}

// a value outside the chain (or 6 failures): report, then mirror_stop
function wTabStop_(run, cfg, tab, why, detail) {
  wReport_(cfg, 'mirror-diff__' + tab, { tab: tab, reason: why, detail: detail });
  var r = wCall_(run, cfg, 'mirror_stop', { tab: tab, reason: String(why).slice(0, 1900) }, null);
  run.notes.push(tab + ' copy STOPPED: ' + why);
  wTabSet_(run.props, tab, { stopped: true, fails: 0, next: undefined });
  run.props.setProperty('w.copyFresh', 'false');
  run.props.setProperty('w.copyFreshUtc', new Date().toISOString());
  if (!r || r.status !== 'PASS') run.notes.push(tab + ' mirror_stop: ' + JSON.stringify(r).slice(0, 200));
}

/** The tab: headers (trailing blanks dropped), a state per sheet row, and row numbers by key (blank keys left out). */
function wReadTab_(sheet, tab) {
  var range = sheet.getDataRange();
  var shown = range.getDisplayValues(), formulas = range.getFormulas(), rich = range.getRichTextValues();
  var headers = (shown[0] || []).slice();
  while (headers.length && headers[headers.length - 1] === '') headers.pop();
  var keyAt = WRITER.KEYS[tab].map(function (k) { return headers.indexOf(k); });
  if (keyAt.some(function (i) { return i < 0; })) throw new Error(tab + ' has no ' + WRITER.KEYS[tab].join(' or ') + ' column');
  var links = (LINK_COLUMNS[tab] || []).filter(function (h) { return headers.indexOf(h) >= 0; });
  var model = { tab: tab, headers: headers, ncols: headers.length, links: links, states: {}, index: {}, unkeyed: [], lastRow: shown.length };
  for (var i = 1; i < shown.length; i++) {
    var st = wSheetState_(model, shown[i], formulas[i], rich[i]);
    model.states[i + 1] = st;
    var key = keyAt.map(function (k) { return st.text[k]; });
    if (key.every(function (x) { return x === ''; })) {
      if (st.text.some(function (t) { return t !== ''; })) model.unkeyed.push(i + 1);     // ChatGPT 4
      continue;
    }
    key = key.join('@');
    (model.index[key] = model.index[key] || []).push(i + 1);
  }
  return model;
}
function wSheetState_(model, shown, formulas, rich) {
  var st = { text: [], urls: {} };
  model.headers.forEach(function (h, k) {
    st.text.push(shown && shown[k] != null ? String(shown[k]) : '');
    if (model.links.indexOf(h) >= 0) st.urls[h] = cellUrls_(formulas && formulas[k], rich && rich[k]);
  });
  return st;
}
// a database row in the same shape; __urls cells are JSON lists
function wStateOf_(model, row) {
  var st = { text: [], urls: {} };
  model.headers.forEach(function (h) {
    st.text.push(row[h] == null ? '' : String(row[h]));
    if (model.links.indexOf(h) >= 0) {
      var u = [];
      try { u = JSON.parse(row[h + '__urls'] || '[]'); } catch (e) { u = ['(unreadable ' + row[h + '__urls'] + ')']; }
      st.urls[h] = u;
    }
  });
  return st;
}
// '' when the database row fits the sheet's columns exactly (every header present, nothing else but <link>__urls)
function wHeadersFit_(model, row, quiet) {
  var keys = Object.keys(row), why = '';
  var missing = model.headers.filter(function (h) { return !(h in row); });
  var extra = keys.filter(function (k) {
    return model.headers.indexOf(k) < 0 && !(/__urls$/.test(k) && model.links.indexOf(k.slice(0, -6)) >= 0);
  });
  if (missing.length || extra.length) why = model.tab + ' columns differ from the database row (missing ' + missing.join(', ') + '; extra ' + extra.join(', ') + ')';
  if (why && !quiet) throw new Error(why);
  return why;
}
function wSame_(a, b) {
  if (a === null || b === null) return a === b;
  if (!wSameCells_(a.text, b.text)) return false;
  var ka = Object.keys(a.urls).sort(), kb = Object.keys(b.urls).sort();
  if (ka.join('|') !== kb.join('|')) return false;
  return ka.every(function (k) { return JSON.stringify(a.urls[k]) === JSON.stringify(b.urls[k]); });
}

/** ONE setRichTextValues for the row (or clear it for a retire), then read it back. Returns '' or why it differs. */
function wWriteRow_(sheet, model, key, rowNum, target) {
  // ChatGPT 3: the row is read again right before the write; a change since the tab read (a hand edit, a moved row) stops.
  // ChatGPT round 2: the pause is checked again right before EVERY sheet change, and a stop reports the row as found.
  var check = function () { if (model.run) wCheck_(model.run); };
  var expect = rowNum ? model.states[rowNum] : null, at = rowNum || model.lastRow + 1;
  if (at <= sheet.getMaxRows()) {
    var now = wRowBack_(sheet, model, at);
    var blank = !now.text.some(function (t) { return t !== ''; }) && !Object.keys(now.urls).some(function (h) { return now.urls[h].length; });
    if (expect ? !wSame_(now, expect) : !blank) {
      model.observed = { sheet_row: at, observed: now };
      return 'tracker row ' + at + ' (' + key + ') changed during the copy';
    }
  }
  if (target === null) {
    if (!rowNum) return '';
    check();
    sheet.getRange(rowNum, 1, 1, model.ncols).clearContent();
    var gone = wRowBack_(sheet, model, rowNum);
    if (gone.text.some(function (t) { return t !== ''; })) { model.observed = { sheet_row: rowNum, observed: gone }; return 'retired row ' + key + ' did not clear'; }
    delete model.index[key];
    model.states[rowNum] = gone;
    return '';
  }
  var rich = wRich_(model, target);
  if (typeof rich === 'string') return rich;
  if (!rowNum) {
    rowNum = model.lastRow + 1;
    if (rowNum > sheet.getMaxRows()) { check(); sheet.insertRowsAfter(sheet.getMaxRows(), rowNum - sheet.getMaxRows()); }
  }
  var range = sheet.getRange(rowNum, 1, 1, model.ncols);
  check();
  range.setNumberFormat('@');
  check();
  range.setRichTextValues([rich]);
  var back = wRowBack_(sheet, model, rowNum);
  if (!wSame_(back, target)) { model.observed = { sheet_row: rowNum, observed: back }; return 'read-back of ' + key + ' differs from what was written'; }
  model.states[rowNum] = back;
  model.index[key] = [rowNum];
  if (rowNum > model.lastRow) model.lastRow = rowNum;
  return '';
}
function wRowBack_(sheet, model, rowNum) {
  var r = sheet.getRange(rowNum, 1, 1, model.ncols);
  return wSheetState_(model, r.getDisplayValues()[0], r.getFormulas()[0], r.getRichTextValues()[0]);
}
// rich text cells; a text starting with ' gets ONE more, because Sheets drops one on any script write (step 0 item 4)
function wRich_(model, st) {
  var out = [];
  for (var k = 0; k < model.headers.length; k++) {
    var h = model.headers[k], t = st.text[k], u = st.urls[h] || [];
    if (u.length > 1) return model.tab + ' ' + h + ' holds ' + u.length + ' links: one link per cell only';
    if (u.length === 1 && t === '') return model.tab + ' ' + h + ' has a link but no text';
    var b = SpreadsheetApp.newRichTextValue().setText(t.charAt(0) === "'" ? "'" + t : t);
    if (u.length === 1) b = b.setLinkUrl(u[0]);
    out.push(b.build());
  }
  return out;
}

// ---------------------------------------------------------------- mirrorCheck (part 1 section 4)

function wMirrorRun_(run, cfg) {
  var props = run.props, results = {}, short = [];
  // every page first; a tab whose copy is not up to date is not mirror-checked (a short failure must not become a
  // MIRROR_DIFF stop; review 2). A stopped tab is still checked: that is the by-hand check after a rebuild.
  WRITER.TABS.forEach(function (tab) {
    if (wTabCache_(props, tab).stopped) return;
    wTabSet_(props, tab, { next: undefined });
    var r;
    try {
      do { r = wCopyTab_(run, cfg, tab, null); } while (r === 'more' && wTimeLeft_(run) >= WRITER.MARGIN_MS);
    } catch (e) { if (e.wStop) throw e; r = 'error: ' + e.message; }
    if (r !== 'done' && r !== 'stopped' && r !== 'notmine') { short.push(tab); results[tab] = 'not mirror-checked: copy not up to date (' + r + ')'; }
  });
  WRITER.TABS.forEach(function (tab) {
    if (short.indexOf(tab) >= 0) return;
    try {
      for (var attempt = 1; attempt <= 2; attempt++) {
        var snap = wCall_(run, cfg, 'tab_snapshot', { tab: tab }, null);
        if (snap.status !== 'PASS') { results[tab] = snap.status + ': ' + snap.reason; return; }
        wCheck_(run);
        var hashes = wTrackerHashes_(cfg, tab);
        var r = wCall_(run, cfg, 'mirror_result', { tab: tab, hashes: hashes, snapshot_event_id: snap.event_id }, null);
        results[tab] = r.status + (r.differences && r.differences.length ? ' ' + r.differences.slice(0, 10).join(', ') : '');
        if (r.status !== 'RETRY') return;
      }
    } catch (e) { if (e.wStop) throw e; results[tab] = 'error: ' + e.message; }
  });
  var tonight = null, health = null, unverified = '';
  // ChatGPT 2: writer_health first (its whoami check verifies the environment); tonight() only after that worked
  try { health = wCall_(run, cfg, 'writer_health', {}, null); } catch (e) { if (e.wStop) throw e; run.notes.push('writer_health: ' + e.message); }
  if (!run.whoami) unverified = 'environment not verified (whoami did not answer): tonight() not read';
  else {
    wCheck_(run);                                            // review 4: the pause check before this door call too
    try { tonight = callDb_(cfg, 'tonight', {}); } catch (e) { run.notes.push('database unreachable (tonight): ' + e.message); }
  }
  if (health && health.status === 'PASS') {
    props.setProperty('w.copyFresh', String(!!health.copy_fresh));
    props.setProperty('w.copyFreshUtc', new Date().toISOString());
    (health.tabs || []).forEach(function (t) {
      if (WRITER.TABS.indexOf(t.tab) >= 0) wTabSet_(props, t.tab, { stopped: !!t.stopped, behind: Number(t.behind) > 0 });
    });
  }
  var problems = (unverified ? [unverified] : []).concat(short.map(function (t) { return t + ' ' + results[t]; }), wHealthProblems_(run, cfg, health));
  run.notes.unshift('mirrorCheck ' + WRITER.TABS.map(function (t) { return t + ' ' + (results[t] || 'not checked'); }).join('; '));
  wCheck_(run);
  wMirrorStatusRow_(run, cfg, tonight, problems);
}

// tracker row hashes by key with the export's canonical-row code (links read from the cells)
function wTrackerHashes_(cfg, tab) {
  var p = readTab_(SpreadsheetApp.openById(cfg.trackerId), tab);
  var at = KEY_COLUMNS[tab].map(function (k) { return p.headers.indexOf(k); });
  var out = {};
  p.rows.forEach(function (row) {
    var key = at.map(function (i) { return row.c[i]; }).join('@');
    out[key] = key in out ? 'duplicate key in the tracker' : canonicalHash_(row.c);
  });
  return out;
}

/** The problems mirrorCheck puts in the stuck-claim column (contract C7): health, inbox stopped folders, files still waiting, backoff, logs,
 *  wake budgets, fence, queue_alarm(), and the tick's stored alarmText (no Neon for that). */
function wHealthProblems_(run, cfg, health) {
  var props = run.props, out = [], now = Date.now();
  if (!health || health.status !== 'PASS') out.push('writer_health unreadable');
  else {
    (health.tabs || []).forEach(function (t) {
      if (t.owner !== 'writer') return;
      if (t.stopped) out.push(t.tab + ' copy stopped: ' + (t.stop_reason || ''));
      else if (Number(t.behind) > 0) out.push(t.tab + ' copy behind by ' + t.behind + ' events');
    });
    if ((health.logs_pending_30m || []).length) out.push('logs not done for batch ' + health.logs_pending_30m.join(', '));
    if (health.fence && health.fence.closed) out.push('the writer fence is closed');
    if (health.queue_alarm) out.push(String(health.queue_alarm));
  }
  var hb = Date.parse(props.getProperty('w.heartbeat') || '');
  if (isNaN(hb) || now - hb > WRITER.HEARTBEAT_HOURS * 3600000) {
    out.push('writer heartbeat ' + (isNaN(hb) ? 'missing' : Math.round((now - hb) / 360000) / 10 + ' hours old'));
  }
  WRITER.STOPPED.forEach(function (key) {
    try {
      var it = DriveApp.getFolderById(WRITER_PINS.folders[key]).getFiles(), names = [];
      while (it.hasNext()) names.push(it.next().getName());     // files only: stopped/seen is a subfolder
      if (names.length) out.push(key + ': ' + names.slice(0, 10).join(', ') + (names.length > 10 ? ' and ' + (names.length - 10) + ' more' : ''));
    } catch (e) { out.push(key + ' not listed: ' + e.message); }
  });
  // files still waiting in the inbox. A good name: made before 12:25am today, so a writer run (until 0:45am) had its chance.
  // Any other name the writer never takes: over 60 minutes old (a stage file is renamed within its run).
  // Made time only: a failed move rewrites the description first, which may refresh the modified time.
  var cutoff = Utilities.formatDate(new Date(now), TZ, 'yyyy-MM-dd') + ' 00:25';
  [['results', WRITER.RESULT_NAME], ['edits', WRITER.EDIT_NAME]].forEach(function (f) {
    try {
      var it = DriveApp.getFolderById(WRITER_PINS.folders[f[0]]).getFiles(), names = [];
      while (it.hasNext()) {
        var file = it.next(), name = file.getName(), made = file.getDateCreated(), known = f[1].test(name);
        if (known ? Utilities.formatDate(made, TZ, 'yyyy-MM-dd HH:mm') >= cutoff : now - made.getTime() <= WRITER.STRAY_MS) continue;
        names.push(name.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').slice(0, 100) + (known ? '' : ' (name not recognized)'));
      }
      if (names.length) {
        out.push(f[0] + ': ' + names.length + ' file' + (names.length > 1 ? 's' : '') + ' still waiting: ' + names.slice(0, 10).join(', ') +
          (names.length > 10 ? ' and ' + (names.length - 10) + ' more' : ''));
      }
    } catch (e) { out.push(f[0] + ' not listed: ' + e.message); }
  });
  var all = props.getProperties(), backoff = [];
  Object.keys(all).forEach(function (k) {
    if (k.indexOf('w.f.') !== 0) return;
    try { var c = JSON.parse(all[k]); if (c.next && c.next > now) backoff.push(c.name || k.slice(4)); } catch (e) { /* ignore */ }
  });
  if (backoff.length) out.push('file in backoff: ' + backoff.join(', '));
  if (Number(props.getProperty('w.backoff') || 0) > now) out.push('whole-writer wait (transport error)');
  var yesterday = Utilities.formatDate(new Date(now - 86400000), TZ, 'yyyy-MM-dd');
  ['w.wake', 'w.wake.prev'].forEach(function (k) {
    try {
      var w = JSON.parse(props.getProperty(k) || '{}');
      if (w.day === yesterday && w.cap) Object.keys(w.cap).forEach(function (side) { if (w.cap[side]) out.push('wake budget used up ' + w.day + ' (' + side + ')'); });
    } catch (e) { /* ignore */ }
  });
  var alarmText = props.getProperty('w.alarmText');
  if (alarmText) out.push(alarmText);
  return out;
}

// the export-format status row the alarm reads (contract C7): tabs from tonight(), writer tabs marked o:'w'
function wMirrorStatusRow_(run, cfg, answer, problems) {
  var tabs = {}, open = [], limit = '', group = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'), allGood = false;
  var sheet = SpreadsheetApp.openById(cfg.statusId).getSheetByName('status');
  var nightStuck = wNightStuck_(sheet, group);
  if (answer) {
    group = answer.export_group;
    answer.tabs.forEach(function (t) {
      tabs[t.tab] = { s: t.status, h: t.hours_since_good == null ? null : Number(t.hours_since_good) };
      if (t.owner === 'writer') tabs[t.tab].o = 'w';
    });
    open = answer.open_batches || [];
    limit = answer.statement_timeout || '';
  }
  var stuck = (nightStuck ? [nightStuck] : []).concat(problems);
  if (answer) {
    allGood = answer.tabs.length > 0 && !open.length && !stuck.length && answer.tabs.every(function (t) {
      return t.owner === 'writer' ? t.status === 'MIRROR_OK' : GOOD.indexOf(t.status) >= 0;
    });
  }
  var row = [new Date().toISOString(), group, allGood ? 'yes' : 'no', JSON.stringify(tabs), stuck.join('; ').slice(0, 45000),
             JSON.stringify(open), limit, run.notes.join(' | ').slice(0, 45000), CLIENT_VERSION];
  sheet.appendRow(row.map(function (v) { return "'" + v; }));
}

// the stuck-claim text of tonight's last export row (not a mirrorCheck row)
function wNightStuck_(sheet, group) {
  var v = sheet.getDataRange().getDisplayValues();
  for (var i = v.length - 1; i >= 1; i--) {
    if (v[i][1] === group && String(v[i][7] || '').indexOf('mirrorCheck') !== 0) return v[i][4] || '';
  }
  return '';
}

// ---------------------------------------------------------------- the door (writer role)

/** One writer call. Checks the pause first; on the first call of a run checks whoami() against the pins; charges a
 *  wake to `budget` (part1 / queue; null = outside the budgets) before any call that could wake Neon. Throws with
 *  wTransport on anything but HTTP 200 with JSON, wBudget when the budget is used up. */
function wCall_(run, cfg, fn, args, budget) {
  wCheck_(run);
  var props = run.props;
  if (!wAwake_(run) && budget && !wCharge_(run, budget)) {
    var b = new Error('wake budget used up (' + budget + ')'); b.wBudget = budget; throw b;
  }
  if (!run.whoami && fn !== 'whoami') {
    var who = wFetch_(run, cfg, 'whoami', {});
    if (who !== WRITER_PINS.env) {
      var s = new Error('whoami() answered ' + JSON.stringify(who) + ', not ' + WRITER_PINS.env + ': refused'); s.wStop = 'env'; run.stopped = true;
      throw s;
    }
    run.whoami = true;
  }
  return wFetch_(run, cfg, fn, args);
}
function wFetch_(run, cfg, fn, args) {
  wCheck_(run);                    // ChatGPT 1: right before EVERY fetch, also the call that follows whoami
  var resp;
  try {
    resp = UrlFetchApp.fetch(cfg.url + '/rpc/' + fn, {
      method: 'post', contentType: 'application/json', payload: JSON.stringify(args || {}),
      headers: { Authorization: 'Bearer ' + wToken_(cfg), 'Content-Profile': 'api', 'Accept-Profile': 'api' },
      muteHttpExceptions: true, followRedirects: false, timeoutSeconds: WRITER.TIMEOUT_S,
    });
  } catch (e) { var t = new Error(fn + ': ' + e.message); t.wTransport = true; throw t; }
  var code = resp.getResponseCode(), text = resp.getContentText();
  if (code !== 200) { var h = new Error(fn + ' HTTP ' + code + ': ' + String(text).slice(0, 300)); h.wTransport = true; h.wHttp = code; throw h; }
  var out;
  try { out = JSON.parse(text); } catch (e) { var u = new Error(fn + ': unreadable reply'); u.wTransport = true; throw u; }
  run.props.setProperty('w.lastNeon', String(Date.now()));
  return out;
}
function wToken_(cfg) {
  var now = Math.floor(Date.now() / 1000);
  var head = { alg: 'RS256', typ: 'JWT', kid: TOKEN.kid };
  var claims = { role: WRITER_TOKEN.role, sub: WRITER_TOKEN.sub, aud: TOKEN.aud, iat: now, exp: now + TOKEN.lifetime };
  var input = b64url_(JSON.stringify(head)) + '.' + b64url_(JSON.stringify(claims));
  return input + '.' + b64url_(Utilities.computeRsaSha256Signature(input, cfg.key));
}

// wake counters per New York day; a new day keeps yesterday's in w.wake.prev (mirrorCheck reports a used-up budget)
function wWake_(props) {
  var day = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'), w;
  try { w = JSON.parse(props.getProperty('w.wake') || '{}'); } catch (e) { w = {}; }
  if (w.day !== day) {
    if (w.day) props.setProperty('w.wake.prev', JSON.stringify(w));
    w = { day: day, part1: 0, queue: 0, cap: {} };
    props.setProperty('w.wake', JSON.stringify(w));
  }
  return w;
}
// the counter moves BEFORE the call that could wake Neon (contract C7 ledger)
function wCharge_(run, side) {
  var props = run.props, w = wWake_(props);
  if (w[side] >= WRITER.CAPS[side]) { w.cap[side] = true; props.setProperty('w.wake', JSON.stringify(w)); return false; }
  w[side]++;
  props.setProperty('w.wake', JSON.stringify(w));
  run.wakes[side] = (run.wakes[side] || 0) + 1;
  return true;
}

// ---------------------------------------------------------------- run helpers

function wNewRun_(kind, props) {
  return { kind: kind, start: Date.now(), props: props, notes: [], leftover: [], counts: { files: 0, events: 0 },
           wakes: { part1: 0, queue: 0 }, whoami: false, transport: '', tick: null, stopped: false };
}
// a Neon answer within the last 4 minutes OF THIS RUN (contract G1; review 7: an earlier run's answer does not count)
function wAwake_(run) {
  var last = Number(run.props.getProperty('w.lastNeon') || 0);
  return last >= run.start && Date.now() - last < WRITER.AWAKE_MS;
}
function wTimeLeft_(run) { return (run.kind === 'attended' ? WRITER.ATTENDED_MS : WRITER.RUN_MS) - (Date.now() - run.start); }
// the pause check before every Sheets write and every door call (attended recovery runs while paused on purpose)
function wCheck_(run) {
  if (run.kind === 'attended') return;
  if (run.props.getProperty('writer_paused')) {
    run.stopped = true;
    var e = new Error('writer_paused is set: stopped'); e.wStop = 'paused'; throw e;
  }
}
function wQuiet_(d) {
  var m = Number(Utilities.formatDate(d, TZ, 'H')) * 60 + Number(Utilities.formatDate(d, TZ, 'mm'));
  return m >= WRITER.QUIET_FROM && m < WRITER.QUIET_TO;
}

/** Pins first, before any call (contract C11): DB_URL's endpoint, tracker, status sheet, folders, SCRATCH- name. */
function wConfig_(run) {
  var p = WRITER_PINS;
  if (!p || !p.env || !p.endpoint || !p.trackerId || !p.statusSheetId) throw new Error('writer pins are not set (constants.gs)');
  if (!p.folders) throw new Error('writer folders are not installed (constants.gs folders is null)');
  WRITER.FOLDERS.forEach(function (k) { if (!p.folders[k]) throw new Error('writer folder ' + k + ' is not pinned'); });
  var cfg = config_(run.props);
  if (cfg.url.indexOf('https://' + p.endpoint + '.') !== 0) throw new Error('DB_URL names another endpoint than ' + p.endpoint + ': refused');
  if (cfg.trackerId !== p.trackerId) throw new Error('TRACKER_ID is not the pinned ' + p.env + ' tracker: refused');
  if (cfg.statusId !== p.statusSheetId) throw new Error('STATUS_SHEET_ID is not the pinned ' + p.env + ' status sheet: refused');
  if (p.trackerNamePrefix && DriveApp.getFileById(p.trackerId).getName().indexOf(p.trackerNamePrefix) !== 0) {
    throw new Error('the tracker name does not start with ' + p.trackerNamePrefix + ': refused');
  }
  return cfg;
}

// a JSON report in the reports folder
function wReport_(cfg, prefix, body) {
  var name = prefix + '__' + Utilities.formatDate(new Date(), 'UTC', "yyyyMMdd'T'HHmmss'Z'") + '.json';
  DriveApp.getFolderById(WRITER_PINS.folders.reports).createFile(name, JSON.stringify(body, null, 1), 'application/json');
  return name;
}

// one row per writer run in the status sheet's "writer" tab
function wStatusRow_(run, cfg) {
  wCheck_(run);
  var ss = SpreadsheetApp.openById(cfg.statusId), sh = ss.getSheetByName('writer');
  if (!sh) {
    sh = ss.insertSheet('writer');
    wCheck_(run);
    sh.appendRow(['run_utc', 'files', 'events_copied', 'wakes_part1_today', 'wakes_queue_today', 'wakes_this_run', 'transport',
                  'leftover', 'tick_status', 'tick_ms', 'cap_hit', 'note', 'client_version', 'queue_version']);
  }
  var w = wWake_(run.props), t = run.tick || {};
  var row = [new Date().toISOString(), run.counts.files, run.counts.events, w.part1, w.queue, JSON.stringify(run.wakes),
             run.transport, run.leftover.join('; '), t.statusText || '', t.tickMs == null ? '' : t.tickMs, t.capHit ? 'yes' : '',
             run.notes.join(' | ').slice(0, 45000), CLIENT_VERSION, typeof QUEUE_VERSION === 'undefined' ? '' : QUEUE_VERSION];
  wCheck_(run);
  sh.appendRow(row.map(function (v) { return "'" + v; }));
}

function wHex_(bytes) { return bytes.map(function (b) { return ('0' + ((b + 256) % 256).toString(16)).slice(-2); }).join(''); }
