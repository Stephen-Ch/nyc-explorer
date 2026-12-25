/**
 * Queue tick (plan 47 stage 4 part 2, contract C6 G1; plans/plan-47-stage4-part2-draft11.md section 4, with amendment 1
 * draft 8). Called by writer.gs (wTick_) at the end of a writer run with at least 60 seconds left; same signature as
 * the stub. Install order (part 2 section 12): this file goes to the "NYC rehearsal" project only; the production
 * project keeps queue.stub.gs (pasted as queue.gs) until cutover item 10.
 *
 * ctx = { door(fn, args), env, folders, nowUtc, msLeft(), wakeLeft(), awake, copyFresh, copyFreshUtc,
 *         pendingResults, scanComplete, pendingEdits, editsScanComplete }   (the last two: STORY-PLAN v2.0 part B C1)
 *   door() answers the function's JSON, or { transport: <message> }, or { budget: 'refused' }; it never throws for those.
 * Returns { nextDueUtc, statusText, alarmText, tickMs, capHit, openUntilUtc, tickComplete } (openUntilUtc, tickComplete:
 * part B C2; tickComplete is true only when every step of this tick ran to its end without a stop, an error or the cap).
 *
 * Each run, slot-critical work first, at most 5 seconds (checked before each Drive or door call; a call already in
 * progress is not cut, its answer is still handled):
 *   1. pause files: one search for qpause__ files in queue-edits, one in queue-edits/stopped; then one listing of
 *      queue-edits (at most 200 names read). A file whose name starts with neither qedit__ nor qpause__ is never sent;
 *      it is named in the status and alarm text, so a misnamed file is never silent (code panel, Dec 23).
 *   2. the open assignment's file, rewritten from the cache when missing (no Neon), only while no pause waits.
 *   3. at most one Neon call session, when rule a, b, c or d holds: up to 3 queue edits from the head of the edit
 *      queue (pause files first, each group oldest first), then next_assignment when the handout gate holds.
 *   4. the stop-note scan, only while paused (names and created times only; contents never opened).
 *   5. alarmText from scratch; 6. nextDueUtc.
 * Cache: Script Properties keys starting "q47." (each under 2 KB).
 * The done subfolders of queue-edits and assignments (contract: every inbox folder has done and stopped) are found by
 * name under their pinned parent; when one is missing the file stays where it is and the status text says so.
 *
 * Also here, attended only: writeQueueTab(fileId, sha256) and writeQueueTabNow(), the way back's STORY_QUEUE write
 * (part 2 section 11 step 3, contract C12 step 8), at the end of this file.
 */
var QUEUE_VERSION = 'q47-1';

var QUEUE = {
  CAP_MS: 5000,              // the tick's own time cap
  MIN_RUN_MS: 15000,         // never start a call with less than 15 s of the writer run left
  MAX_EDITS: 3,              // queue edits per Neon call session
  MAX_NAMES: 200,            // names read from the queue-edits listing
  BACKOFF_MS: 1800000,       // a RETRY waits 30 minutes
  EARLY_MS: 40 * 60000,      // a slot is decided between S - 40 minutes and S + 2 minutes
  LATE_MS: 2 * 60000,
  EXPIRY_GRACE_MS: 60000,    // an open assignment counts as gone 1 minute after its expiry
  SLOT_RESERVE: 5,           // wakes kept for slots while paused (rule c)
  EDIT_WAKES: 3,             // own edit wakes a day while not paused (rule c)
  STOP_NOTE_MS: 24 * 3600000,
  TZ: 'America/New_York',
  PAUSE_NAME: /^qpause__/,
  PAUSE_ANY: /qpause__/,       // a copy ("Copy of qpause__...") is not sent, but still blocks hand-outs until fixed
  EDIT_NAME: /^qedit__/,
  ASSIGNMENT_NAME: /^assignment__(A[0-9]+)\.json$/,
};

function queueTick_(ctx) {
  var t0 = Date.now(), props = PropertiesService.getScriptProperties();
  var q = { ctx: ctx, props: props, t0: t0, capHit: false, notes: [], now: Date.parse(ctx.nowUtc) || Date.now(),
            editQueue: [], stoppedPauses: [], newStoppedPauses: [], misnamed: [], movedIds: {}, stopNotes: [] };
  q.cache = qLoad_(props);
  var complete = false;
  try {
    qSweep_(q);                                    // cancelled assignments' files leave first (Drive only)
    qPauseFiles_(q);
    if (!q.pauseWaiting) qRewriteOpen_(q);
    qNeon_(q);
    qSweep_(q);
    complete = true;
  } catch (e) {
    // the cap, a stop, or a Drive or Properties error: the run stops here; what it learned is still saved (review 1 M3)
    if (e.qCap) q.capHit = true;
    else if (!e.qStop) q.notes.push('tick stopped: ' + e.message);
  }
  // a run that stopped with time left still moves cancelled assignments' files out, so no night run reads one (review 3 M1)
  if (!q.capHit && q.cache.cancel.length) {
    try { qSweep_(q); } catch (e) { if (e.qCap) q.capHit = true; else q.notes.push('sweep failed: ' + e.message); }
  }
  // a run that stopped before the pause searches finished keeps the last alarm lines (review 3 m1)
  if (!q.pauseFilesDone) q.alarmPartial = true;
  // the stop-note scan runs even after a stopped run, so an alarm never vanishes with it (review 2 M1)
  if (q.cache.paused) {
    try { qStopNotes_(q, true); } catch (e) { q.alarmPartial = true; q.notes.push('stop-note scan failed: ' + e.message); }
  }
  var alarm = qAlarm_(q);
  // a run that could not look everywhere keeps the last alarm lines too, so writer.gs never stores an empty alarm by mistake
  if (q.alarmPartial) {
    (q.cache.alarm || []).forEach(function (l) { if (alarm.indexOf(l) < 0) alarm.push(l); });
  }
  q.cache.alarm = alarm;
  try { qSave_(props, q.cache); } catch (e) { complete = false; q.notes.push('cache not saved: ' + e.message); }
  // part B (ChatGPT round 1 B2): a tick that stopped part way (a lost hand-out reply, a Drive error, the cap) may not know
  // of an open assignment, so writer.gs holds edit files until a tick finishes
  return { nextDueUtc: qNextDue_(q), statusText: qStatus_(q), alarmText: alarm.join('; '), tickMs: Date.now() - t0, capHit: q.capHit,
           openUntilUtc: qOpenUntil_(q), tickComplete: complete && !q.capHit };
}

// part B C2: the open assignment's end (expiry + grace), while it is not over; writer.gs holds edit files until then
function qOpenUntil_(q) {
  var o = q.cache.open;
  if (!o || !o.expires_utc) return null;
  var end = Date.parse(o.expires_utc) + QUEUE.EXPIRY_GRACE_MS;
  return end > q.now ? new Date(end).toISOString() : null;
}

// ---------------------------------------------------------------- cache

function qLoad_(props) {
  var j = function (k, d) { try { var v = props.getProperty(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } };
  return {
    slots: j('q47.slots', []),                 // next 48 hours of slots (ISO UTC), from the newest answer
    open: j('q47.open', null),                 // the open assignment's file JSON, as written
    paused: j('q47.paused', true),             // unknown = paused: nothing is handed out on a guess
    pausedChangedUtc: props.getProperty('q47.pausedChangedUtc') || null,
    idle: j('q47.idle', false),
    idleReason: props.getProperty('q47.idleReason') || '',
    staleSeenUtc: props.getProperty('q47.staleSeenUtc') || null,
    slotTry: j('q47.slotTry', null),           // { slot, n }: calls for a slot that got no PASS answer (review 3 m2)
    decided: j('q47.decided', []),             // slots this tick saw decided (assigned, a nothing answer, or summary)
    files: qLoadFiles_(j),                     // queue edit files seen: { driveId: { next: ms, t: tries } }
    editWakes: j('q47.editWakes', { day: '', n: 0 }),
    ruleDDay: props.getProperty('q47.ruleDDay') || '',
    lastAnswer: props.getProperty('q47.lastAnswer') || '',
    cancel: j('q47.cancel', []),               // ids of cancelled assignments whose files must still leave assignments
    alarm: j('q47.alarm', []),                 // the last alarm lines (kept when a run could not look everywhere)
  };
}
function qLoadFiles_(j) {
  var out = {};
  for (var k = 0; k < 4; k++) { var p = j('q47.files.' + k, {}); Object.keys(p).forEach(function (id) { out[id] = p[id]; }); }
  return out;
}
function qSave_(props, c) {
  var set = function (k, v) {
    if (v == null || v === '') props.deleteProperty(k); else props.setProperty(k, typeof v === 'string' ? v : JSON.stringify(v));
  };
  var keepFrom = Date.now() - 3 * 3600000;
  set('q47.slots', c.slots);
  set('q47.open', c.open);
  set('q47.paused', c.paused);
  set('q47.pausedChangedUtc', c.pausedChangedUtc);
  set('q47.idle', c.idle);
  set('q47.idleReason', c.idleReason);
  set('q47.staleSeenUtc', c.staleSeenUtc);
  set('q47.decided', c.decided.filter(function (s) { return Date.parse(s) > keepFrom; }));   // the key stays small
  // file records in keys q47.files.0 to .3, 20 records each (each key under 2 KB): up to 80 files. Past 80 the ones
  // whose backoff ends latest are kept; a dropped one ends soonest, so resending it early costs least (reviews 1, 2)
  var ids = Object.keys(c.files).sort(function (a, b) { return (c.files[b].next || 0) - (c.files[a].next || 0); }).slice(0, 80);
  props.deleteProperty('q47.files');
  for (var k = 0; k < 4; k++) {
    var part = {};
    ids.slice(k * 20, k * 20 + 20).forEach(function (id) { part[id] = { next: c.files[id].next || 0, t: c.files[id].t || 0 }; });
    set('q47.files.' + k, Object.keys(part).length ? part : null);
  }
  set('q47.editWakes', c.editWakes);
  set('q47.ruleDDay', c.ruleDDay);
  set('q47.lastAnswer', c.lastAnswer);
  set('q47.slotTry', c.slotTry);
  set('q47.cancel', c.cancel.length ? c.cancel.slice(-20) : null);
  set('q47.alarm', c.alarm.length ? c.alarm.map(function (l) { return l.slice(0, 200); }).slice(0, 8) : null);
}

// ---------------------------------------------------------------- helpers

// before each Drive or door call: the 5 second cap and the writer run's own time
function qCheck_(q) {
  if (Date.now() - q.t0 >= QUEUE.CAP_MS || q.ctx.msLeft() < QUEUE.MIN_RUN_MS) { var e = new Error('tick time cap'); e.qCap = true; throw e; }
}
function qStop_() { var e = new Error('tick stopped'); e.qStop = true; return e; }
function qFolder_(q, key) { return DriveApp.getFolderById(q.ctx.folders[key]); }
// a named subfolder of a pinned folder (done), or null
function qSub_(q, key, name) {
  qCheck_(q);
  var it = qFolder_(q, key).getFolders();
  while (it.hasNext()) { var f = it.next(); if (f.getName() === name) return f; }
  return null;
}
// a file iterator read into at most max entries, oldest first; more = there were more
function qList_(it, max) {
  var out = [], more = false;
  while (it.hasNext()) {
    var f = it.next();
    if (out.length >= max) { more = true; break; }
    out.push({ file: f, id: f.getId(), name: f.getName(), created: f.getDateCreated().getTime() });
  }
  out.sort(function (a, b) { return a.created - b.created || (a.name < b.name ? -1 : 1); });
  return { files: out, more: more };
}
function qDay_(ms) { return Utilities.formatDate(new Date(ms), QUEUE.TZ, 'yyyy-MM-dd'); }
function qLocal_(iso) { return Utilities.formatDate(new Date(Date.parse(iso)), QUEUE.TZ, 'H:mm'); }
function qHex_(bytes) { return bytes.map(function (b) { return ('0' + ((b + 256) % 256).toString(16)).slice(-2); }).join(''); }

// ---------------------------------------------------------------- 1. pause files and the edit queue

function qPauseFiles_(q) {
  var pauses = [];
  q.pauseSearchFailed = false;
  try {
    qCheck_(q);
    pauses = qList_(qFolder_(q, 'queue-edits').searchFiles('title contains "qpause__" and trashed = false'), QUEUE.MAX_NAMES).files
      .filter(function (f) { return QUEUE.PAUSE_NAME.test(f.name); });
  } catch (e) {
    if (e.qCap) throw e;
    q.pauseSearchFailed = true; q.notes.push('pause search failed: ' + e.message);
  }
  try {
    qCheck_(q);
    q.stoppedPauses = qList_(qFolder_(q, 'queue-edits/stopped').searchFiles('title contains "qpause__" and trashed = false'), 50).files
      .filter(function (f) { return QUEUE.PAUSE_NAME.test(f.name); });
  } catch (e) {
    if (e.qCap) throw e;
    q.pauseSearchFailed = true; q.alarmPartial = true; q.notes.push('stopped pause search failed: ' + e.message);
  }
  var edits = [], listed = false, more = false;
  try {
    qCheck_(q);
    var l = qList_(qFolder_(q, 'queue-edits').getFiles(), QUEUE.MAX_NAMES);
    more = l.more;
    if (l.more) { q.capHit = true; q.notes.push('more than ' + QUEUE.MAX_NAMES + ' files in queue-edits: the rest wait'); }
    var seen = {};
    pauses.forEach(function (f) { seen[f.id] = true; });
    l.files.forEach(function (f) {
      if (QUEUE.EDIT_NAME.test(f.name)) edits.push(f);
      // a pause file the search has not indexed yet still counts (Drive search can lag the listing; review 1 M2)
      else if (QUEUE.PAUSE_NAME.test(f.name)) { if (!seen[f.id]) { pauses.push(f); seen[f.id] = true; } }
      else { q.misnamed.push(f.name); if (QUEUE.PAUSE_ANY.test(f.name)) q.badPause = true; }
    });
    pauses.sort(function (a, b) { return a.created - b.created || (a.name < b.name ? -1 : 1); });
    listed = true;
  } catch (e) {
    if (e.qCap) throw e;
    // a listing that could not be read means a pause may be waiting: the gate stays shut (review 3 M2)
    q.pauseSearchFailed = true; q.alarmPartial = true;
    q.notes.push('queue-edits listing failed: ' + e.message);
  }
  q.editQueue = pauses.concat(edits);
  // forget records of files gone, only after a full and successful read (a failed read keeps every backoff; review 1 M4)
  if (listed && !more && !q.pauseSearchFailed) {
    var live = {};
    q.editQueue.forEach(function (f) { live[f.id] = true; });
    Object.keys(q.cache.files).forEach(function (id) { if (!live[id]) delete q.cache.files[id]; });
  }
  qPauseRecount_(q);
  q.pauseFilesDone = true;
}
// a pause file still in queue-edits, a refused one in stopped, or a failed search keeps the handout gate shut
function qPauseRecount_(q) {
  var left = q.editQueue.filter(function (f) { return QUEUE.PAUSE_NAME.test(f.name) && !q.movedIds[f.id]; });
  q.pauseWaiting = left.length > 0 || q.stoppedPauses.length > 0 || q.newStoppedPauses.length > 0 || q.pauseSearchFailed || q.badPause === true;
}

// ---------------------------------------------------------------- 2. the open assignment's file

function qRewriteOpen_(q) {
  var open = q.cache.open;
  if (!open) return;
  if (q.cache.cancel.indexOf(open.assignment_id) >= 0) return;                        // cancelled, file on its way out (review 3 m3)
  if (q.now >= Date.parse(open.expires_utc) + QUEUE.EXPIRY_GRACE_MS) return;          // expired: the next answer settles it
  if (q.cache.paused && Date.parse(open.slot_utc) > q.now) return;                     // a pause cancels it (rule 7)
  qCheck_(q);
  var name = 'assignment__' + open.assignment_id + '.json';
  var names = qList_(qFolder_(q, 'assignments').getFiles(), 200).files.map(function (f) { return f.name; });
  if (names.indexOf(name) >= 0) return;
  qCheck_(q);
  qFolder_(q, 'assignments').createFile(name, JSON.stringify(open), 'application/json');
  q.notes.push(name + ' rewritten from the cache');
}

// ---------------------------------------------------------------- 3. the Neon call session

function qNeon_(q) {
  var c = q.cache, ctx = q.ctx, now = q.now, day = qDay_(now);
  if (c.editWakes.day !== day) c.editWakes = { day: day, n: 0 };
  var gate = qGate_(q);
  var slot = qWindowSlot_(q);
  var openGone = !c.open || now >= Date.parse(c.open.expires_utc) + QUEUE.EXPIRY_GRACE_MS;
  var fresh = ctx.copyFresh === true && (!c.staleSeenUtc || (!!ctx.copyFreshUtc && Date.parse(ctx.copyFreshUtc) > Date.parse(c.staleSeenUtc)));
  var rule = '';
  if (ctx.awake) rule = 'a';
  var tried = !!slot && !!c.slotTry && c.slotTry.slot === slot && c.slotTry.n >= 2;   // at most 2 wakes a slot on non-PASS answers
  if (!rule && slot && !c.paused && !c.idle && fresh && openGone && !gate && !tried) rule = 'b';
  if (slot && !c.paused && !c.idle && rule !== 'b') {
    q.slotHeld = tried ? 'two calls for this slot got no answer' : !fresh ? 'copy not fresh' : !openGone ? 'assignment ' + c.open.assignment_id + ' still open' : gate;
  }
  // rule c: an edit file due for its own wake (first run that sees it, or its retry time has come)
  var due = q.editQueue.filter(function (f) { var r = c.files[f.id]; return !r || (r.next && r.next <= now); });
  if (!rule && due.length) {
    if (c.paused) {
      var left = ctx.wakeLeft();
      // a pause file's content is read only when it decides something (under 5 wakes left; review 2 m3)
      var unpause = left < QUEUE.SLOT_RESERVE && left > 0 && due.some(function (f) {
        if (!QUEUE.PAUSE_NAME.test(f.name)) return false;
        qCheck_(q);
        return qPausedValue_(f) === 'false';
      });
      if (left >= QUEUE.SLOT_RESERVE || (unpause && left > 0)) rule = 'c';
      else { q.editHold = 'tomorrow'; q.ruleWhy = left === 0 && due.some(function (f) { return QUEUE.PAUSE_NAME.test(f.name); }) ? 'unpause waits for tomorrow (no queue wake left today)'
                                                          : 'queue edits wait: the last ' + QUEUE.SLOT_RESERVE + ' wakes are kept for slots'; }
    } else if (c.editWakes.n < QUEUE.EDIT_WAKES) rule = 'c';
    else if (c.idle || !qFutureSlot_(q)) { q.editHold = 'tomorrow'; q.ruleWhy = 'queue edits wait for tomorrow: ' + QUEUE.EDIT_WAKES + ' edit wakes used today and no slot call coming'; }
    else { q.editHold = 'slot'; q.ruleWhy = 'queue edits wait for the next slot call: ' + QUEUE.EDIT_WAKES + ' edit wakes used today'; }
  }
  // rule d only when its next_assignment call can be made: a gate that holds (part B C1: an edit file waiting) must not
  // use up the day's only rule d with no call (review of C1/C2, M1)
  if (!rule && !c.paused && !c.idle && !qFutureSlot_(q) && c.ruleDDay !== day && !gate) rule = 'd';
  if (!rule) return;
  q.rule = rule;
  if (rule === 'c' && !c.paused) c.editWakes.n++;
  if (rule === 'd') c.ruleDDay = day;

  // edits first: up to 3 from the head of the queue, skipping files in backoff (the rest wait, in the same order)
  var sent = 0;
  for (var i = 0; i < q.editQueue.length && sent < QUEUE.MAX_EDITS; i++) {
    var f = q.editQueue[i], r = c.files[f.id];
    if (r && r.next > now) continue;
    qEdit_(q, f);
    sent++;
  }
  // then next_assignment, only if the handout gate holds once those answers are in
  qPauseRecount_(q);
  gate = qGate_(q);
  if (gate) { q.notes.push('no hand-out call: ' + gate); return; }
  qCheck_(q);
  qAnswer_(q, ctx.door('next_assignment', {}));
}

// the handout gate (section 4 step 3): no pause waiting, a complete results scan, no pending result
function qGate_(q) {
  if (q.pauseWaiting) return 'a pause file waits';
  if (!q.ctx.scanComplete) return 'results folder not fully listed';
  if ((q.ctx.pendingResults || []).length) return 'result waiting: ' + q.ctx.pendingResults.join(', ');
  // STORY-PLAN v2.0 part B C1: no hand-out while an edit file waits in edits, or when the edits folder was not listed
  if (q.ctx.editsScanComplete !== true) return 'handout waits: edits folder not listed';
  if (q.ctx.pendingEdits > 0) return 'handout waits: ' + q.ctx.pendingEdits + ' edit files in edits';
  return '';
}
// the cached slot whose decision window holds now and which this tick has not seen decided
function qWindowSlot_(q) {
  var c = q.cache;
  for (var i = 0; i < c.slots.length; i++) {
    var s = Date.parse(c.slots[i]);
    if (q.now >= s - QUEUE.EARLY_MS && q.now <= s + QUEUE.LATE_MS && c.decided.indexOf(c.slots[i]) < 0) return c.slots[i];
  }
  return null;
}
function qFutureSlot_(q) { return q.cache.slots.some(function (s) { return Date.parse(s) > q.now; }); }
// the paused value a qpause__ file asks for ('true', 'false', or '' when unreadable); read only while paused
function qPausedValue_(f) {
  try {
    var ch = (JSON.parse(f.file.getBlob().getDataAsString()).changes || [])[0] || {};
    return ch.op === 'setting' && ch.key === 'paused' ? String(ch['new']) : '';
  } catch (e) { return ''; }
}

// one queue edit file through put_queue_edit. PASS or ALREADY: to queue-edits/done. STOPPED: to queue-edits/stopped
// (STOPPED fenced: left where it is). RETRY or anything else: 30 minutes backoff. A transport error or a refused
// budget stops the tick for this run.
function qEdit_(q, f) {
  var c = q.cache, now = q.now;
  qCheck_(q);
  var size0 = f.file.getSize(), mtime0 = f.file.getLastUpdated().getTime();
  var blob = f.file.getBlob(), bytes = blob.getBytes(), content = blob.getDataAsString();
  var md5 = qHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, bytes));
  var sha = qHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes));
  qCheck_(q);
  var r = q.ctx.door('put_queue_edit', { drive_file_id: f.id, file_name: f.name,
    drive_modified_utc: new Date(mtime0).toISOString(), md5: md5, sha256: sha, content: content });
  if (r && r.transport) { q.notes.push('queue edit ' + f.name + ': transport error: ' + r.transport); throw qStop_(); }
  if (r && r.budget) { q.notes.push('queue wake budget used up: ' + f.name + ' waits'); throw qStop_(); }
  var status = r && r.status, rec = c.files[f.id] || { t: 0 };
  // the record is dropped only once the file has moved; a file that could not move waits 30 minutes (review 1 m7)
  var hold = function () { rec.next = now + QUEUE.BACKOFF_MS; c.files[f.id] = rec; };
  hold();
  if (r && typeof r.paused === 'boolean') qPausedFrom_(q, r.paused);
  // a file changed while its answer was on the way stays where it is: the next run sends the new bytes (Copilot on PR 53)
  var same = false;
  try { same = f.file.getSize() === size0 && f.file.getLastUpdated().getTime() === mtime0; } catch (e) { same = false; }
  if (!same && (status === 'PASS' || status === 'ALREADY' || status === 'STOPPED')) {
    rec.next = now; c.files[f.id] = rec;
    q.notes.push(f.name + ' changed while sent: stays for the next run');
    return;
  }
  if (status === 'PASS' || status === 'ALREADY') {
    q.notes.push(f.name + ' ' + status + (r.applied != null ? ' (' + r.applied + ' changes)' : ''));
    hold();
    if (qMove_(q, f, 'queue-edits', 'done')) delete c.files[f.id];
  } else if (status === 'STOPPED' && r.reason !== 'fenced') {
    q.notes.push(f.name + ' STOPPED: ' + (r.reason || ''));
    hold();
    if (qMove_(q, f, 'queue-edits/stopped', null)) {
      delete c.files[f.id];
      if (QUEUE.PAUSE_NAME.test(f.name)) q.newStoppedPauses.push(f);
    }
  } else {
    rec.t = (rec.t || 0) + 1; hold();
    q.notes.push(f.name + ' ' + (status || 'no answer') + ': ' + ((r && r.reason) || '') + '; next try in 30 minutes');
  }
}
// a file to a pinned folder (sub null) or to a subfolder of one found by name
function qMove_(q, f, key, sub) {
  try {
    var dest;
    if (sub) dest = qSub_(q, key, sub);
    else { qCheck_(q); dest = qFolder_(q, key); }
    if (!dest) { q.notes.push(key + '/' + sub + ' folder missing: ' + f.name + ' stays'); return false; }
    qCheck_(q);
    f.file.moveTo(dest);
    q.movedIds[f.id] = true;
    return true;
  } catch (e) {
    if (e.qCap) throw e;
    q.notes.push('move of ' + f.name + ' failed: ' + e.message);
    return false;
  }
}
// an edit answer's paused value. Turning paused: the database cancelled an open assignment whose slot has not started
// (rule 7), so its file leaves assignments at once, before any other Drive write, gate or no gate (review 1 B1)
function qPausedFrom_(q, paused) {
  var c = q.cache;
  if (c.paused !== paused) c.pausedChangedUtc = new Date(q.now).toISOString();
  c.paused = paused;
  if (paused && c.open && Date.parse(c.open.slot_utc) > q.now) {
    if (c.cancel.indexOf(c.open.assignment_id) < 0) c.cancel.push(c.open.assignment_id);
    c.open = null;
  }
}
// files of cancelled assignments leave assignments; an id stays in q47.cancel until its file has moved (review 2 B1).
// Drive only, no Neon; the first thing every run does, and again after the call session
function qSweep_(q) {
  var c = q.cache;
  if (!c.cancel.length) return;
  qCheck_(q);
  var files = qList_(qFolder_(q, 'assignments').getFiles(), 200).files, left = [];
  c.cancel.forEach(function (id) {
    var f = files.filter(function (x) { return x.name === 'assignment__' + id + '.json'; })[0];
    if (f && !qMove_(q, f, 'assignments', 'done')) left.push(id);
  });
  c.cancel = left;
}

// next_assignment's answer: cache refreshed; the assignments folder kept to the one open assignment's file
function qAnswer_(q, a) {
  var c = q.cache;
  if (!a || a.transport) { q.notes.push('next_assignment: transport error: ' + (a && a.transport)); throw qStop_(); }
  if (a.budget) { q.notes.push('queue wake budget used up: no hand-out call'); throw qStop_(); }
  var win = qWindowSlot_(q);
  if (a.status !== 'PASS') {
    c.lastAnswer = a.status + ': ' + (a.reason || ''); q.notes.push('next_assignment ' + c.lastAnswer);
    if (win) c.slotTry = { slot: win, n: (c.slotTry && c.slotTry.slot === win ? c.slotTry.n : 0) + 1 };
    return;
  }
  c.lastAnswer = a.answer;
  c.slots = a.slots || [];
  c.paused = a.paused === true;
  c.pausedChangedUtc = a.paused_changed_utc || c.pausedChangedUtc;
  c.idle = a.idle === true;
  c.idleReason = a.idle_reason || '';
  q.statusDb = a.status_text || '';
  if (a.answer === 'wait: copy not fresh') c.staleSeenUtc = new Date(q.now).toISOString();
  if (a.assignment && a.answer === 'assigned') c.decided.push(a.assignment.slot_utc);
  else if (win && (/^nothing/.test(a.answer) || a.answer === 'summary')) c.decided.push(win);
  var open = a.assignment ? qFileJson_(a.assignment) : null;
  c.open = open;
  var name = open ? 'assignment__' + open.assignment_id + '.json' : null;
  qCheck_(q);
  var files = qList_(qFolder_(q, 'assignments').getFiles(), 200).files;
  // files of assignments no longer open go first (a cancelled one never sits beside a new one)
  files.forEach(function (f) { if (f.name !== name && QUEUE.ASSIGNMENT_NAME.test(f.name)) qMove_(q, f, 'assignments', 'done'); });
  if (open && !files.some(function (f) { return f.name === name; })) {
    qCheck_(q);
    qFolder_(q, 'assignments').createFile(name, JSON.stringify(open), 'application/json');
    q.notes.push(name + ' written');
  }
}
// the assignment file (part 2 section 3): the database's object as handed, in the file's key order
function qFileJson_(h) {
  var o = { format: 'nyc-assignment/1', assignment_id: h.assignment_id, kind: h.kind, slot_utc: h.slot_utc,
            expires_utc: h.expires_utc, made_utc: h.made_utc };
  if (h.kind === 'story') o.unit = h.unit; else o.prescreen_ids = h.prescreen_ids;
  return o;
}

// ---------------------------------------------------------------- 4. stop notes while paused

function qStopNotes_(q, late) {
  var since = Math.max(q.now - QUEUE.STOP_NOTE_MS, Date.parse(q.cache.pausedChangedUtc || '') || 0);
  try {
    if (!late) qCheck_(q);                         // after a stopped run it still runs: one search, names only
    var d = new Date(q.now - QUEUE.STOP_NOTE_MS).toISOString();
    qList_(qFolder_(q, 'overnight').searchFiles('title contains "stop__" and modifiedDate > "' + d + '" and trashed = false'), 50).files
      .forEach(function (f) { if (/^stop__/.test(f.name) && f.created > since) q.stopNotes.push(f); });
  } catch (e) {
    if (e.qCap) throw e;
    q.alarmPartial = true;
    q.notes.push('stop-note scan failed: ' + e.message);
  }
}

// ---------------------------------------------------------------- 5, 6: alarm, status, next due

function qAlarm_(q) {
  var out = [];
  if (q.cache.paused) q.stopNotes.forEach(function (f) { out.push('paused but a night run fired at ' + new Date(f.created).toISOString()); });
  q.stoppedPauses.concat(q.newStoppedPauses).forEach(function (f) { out.push('pause request refused: ' + f.name); });
  q.misnamed.forEach(function (n) {
    out.push('queue-edits file not read (name must start qedit__ or qpause__)' + (QUEUE.PAUSE_ANY.test(n) ? ', hand-outs blocked' : '') + ': ' + n);
  });
  return out;
}
function qStatus_(q) {
  var c = q.cache, parts = [c.paused ? 'paused' : c.idle ? 'idle: ' + c.idleReason : 'running'];
  if (c.open) parts.push('open ' + c.open.assignment_id + ' slot ' + qLocal_(c.open.slot_utc));
  if (q.rule) parts.push('call (rule ' + q.rule + ')' + (c.lastAnswer ? ': ' + c.lastAnswer : ''));
  if (q.slotHeld) parts.push('slot held back: ' + q.slotHeld);
  if (q.ruleWhy) parts.push(q.ruleWhy);
  if (q.pauseWaiting) parts.push('pause file waiting');
  var waiting = q.editQueue.filter(function (f) { return !q.movedIds[f.id]; }).length;
  if (waiting) parts.push(waiting + ' queue edit file(s) waiting');
  if (q.misnamed.length) parts.push('misnamed in queue-edits: ' + q.misnamed.join(', '));
  if (q.capHit) parts.push('time cap hit: work left for the next run');
  if (q.statusDb) parts.push(q.statusDb);
  return parts.concat(q.notes).join(' | ').slice(0, 2000);
}
function qNextDue_(q) {
  var c = q.cache, best = null;
  var take = function (ms) { if (ms != null && !isNaN(ms) && (best == null || ms < best)) best = ms; };
  if (!c.paused && !c.idle) {
    c.slots.forEach(function (s) {
      var t = Date.parse(s);
      if (t + QUEUE.LATE_MS >= q.now && c.decided.indexOf(s) < 0) take(Math.max(q.now, t - QUEUE.EARLY_MS));
    });
  }
  if (q.editHold === 'tomorrow') take(qTomorrowFirstRun_(q.now));       // wakes come back with the new day
  else if (q.editHold !== 'slot') {
    q.editQueue.forEach(function (f) { if (q.movedIds[f.id]) return; var r = c.files[f.id]; take(r && r.next ? r.next : q.now); });
  }
  return best == null ? null : new Date(best).toISOString();
}
// the next day's first writer run: 6:45am New York (writer.gs quiet hours end)
function qTomorrowFirstRun_(now) {
  var offAt = function (t) { return Date.parse(Utilities.formatDate(new Date(t), QUEUE.TZ, "yyyy-MM-dd'T'HH:mm:ss") + 'Z') - t; };
  var day = Utilities.formatDate(new Date(now + 24 * 3600000), QUEUE.TZ, 'yyyy-MM-dd');
  var guess = Date.parse(day + 'T06:45:00Z') - offAt(now);
  return Date.parse(day + 'T06:45:00Z') - offAt(guess);          // the offset of that morning (clock changes)
}

// ---------------------------------------------------------------- way back: STORY_QUEUE from the fenced snapshot

/** Part 2 section 11 step 3 (contract C12 step 8), attended only, from the editor: writes STORY_QUEUE A1:P from the
 *  file tools/queue/wayback_queue.py made ("rows" command), uploaded to the reports folder as
 *  queue-tab__<sha256>.json. The editor's Run button passes no arguments, so this entry finds that one file by name;
 *  the sha256 in the name is the one wayback_queue.py printed. Zero files or more than one: refused, nothing written. */
function writeQueueTabNow() {
  var it = DriveApp.getFolderById(WRITER_PINS.folders.reports).searchFiles('title contains "queue-tab__" and trashed = false'), found = [];
  while (it.hasNext()) {
    var f = it.next(), m = QTAB.FILE_NAME.exec(f.getName());
    if (m && !(f.isTrashed && f.isTrashed())) found.push({ id: f.getId(), sha: m[1] });
  }
  if (found.length !== 1) throw new Error('writeQueueTabNow: ' + found.length + ' queue-tab__<sha256>.json files in reports, need exactly 1: nothing written');
  return writeQueueTab(found[0].id, found[0].sha);
}

var QTAB = {
  TAB: 'STORY_QUEUE',
  RANGE: 'STORY_QUEUE!A1:P',
  WIDTH: 16,
  COLS: ['unit_id', 'zone', 'year', 'status', 'runs', 'zero_runs', 'attempts', 'run_id', 'claimed_at_utc',
         'finished_at_utc', 'delights', 'records', 'notes', 'focus', 'before_focus'],   // wayback_queue.py SQ_COLS
  FILE_NAME: /^queue-tab__([0-9a-f]{64})\.json$/,
  MAX_ROWS: 500,
};

/** Writes the rows file under the script lock, only when every check passes; otherwise throws and writes nothing:
 *   - writer_paused is set (C12: the writer is stopped) and the pins hold (wConfig_);
 *   - the file says range STORY_QUEUE!A1:P, env = this project's pinned environment, sha256 = the given sha256, and
 *     the sha256 of its values (JSON as Python's json.dumps(ensure_ascii=False, separators=(',', ':'))) is that too;
 *   - the shape: header row = the 15 queue columns plus P1, every other row 15 cells, every cell text;
 *   - whoami() answers the pinned environment (wCall_), and writer_health() shows the fence closed with the same
 *     final_queue_event as the file (so the file is from this fence and nothing in the queue changed after it).
 *  - nothing right of column P (wayback_queue.py check counts it; read TAB.json back as STORY_QUEUE!A1:P).
 *  Then: the tab as it was (display values) is saved to a report first, A1:P is cleared and written as text, and read
 *  back cell for cell (rows below the file must read empty). The sha256 covers the values only; env and
 *  final_queue_event are checked against the live database instead. Returns a summary with the full sha256: compare it
 *  with the one noted in the C12 checklist (C12 step 8). The rows file is the one wayback_queue.py "rows" makes from the
 *  saved queue snapshot. */
function writeQueueTab(fileId, sha256) {
  if (typeof fileId !== 'string' || !fileId) throw new Error('writeQueueTab: give the file id');
  if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) throw new Error('writeQueueTab: give the 64-character sha256');
  var props = PropertiesService.getScriptProperties();
  var lock = LockService.getScriptLock();
  lock.waitLock(60000);
  var run, out;
  try {
    run = wNewRun_('attended', props);
    if (!props.getProperty('writer_paused')) throw new Error('writeQueueTab: writer_paused is not set (C12: stop the writer first): nothing written');
    var cfg = wConfig_(run);
    var file = qTabFile_(fileId, sha256);
    var who = wCall_(run, cfg, 'writer_health', {}, null);           // whoami() first, inside wCall_
    var fence = who && who.fence;
    if (!who || who.status !== 'PASS' || !fence) throw new Error('writeQueueTab: writer_health did not answer: nothing written');
    if (who.env !== WRITER_PINS.env) throw new Error('writeQueueTab: writer_health answered env ' + JSON.stringify(who.env) + ', not ' + WRITER_PINS.env + ': nothing written');
    if (fence.closed !== true) throw new Error('writeQueueTab: the writer fence is open (section 11 step 2): nothing written');
    if (String(fence.final_queue_event) !== String(file.final_queue_event)) {
      throw new Error('writeQueueTab: the file is for final_queue_event ' + file.final_queue_event + ', the fence holds ' +
                      fence.final_queue_event + ': nothing written');
    }
    var sheet = SpreadsheetApp.openById(cfg.trackerId).getSheetByName(QTAB.TAB);
    if (!sheet) throw new Error('writeQueueTab: the tracker has no ' + QTAB.TAB + ' tab: nothing written');
    if (sheet.getMaxColumns() < QTAB.WIDTH) throw new Error('writeQueueTab: ' + QTAB.TAB + ' has fewer than 16 columns: nothing written');
    var rows = file.values, n = rows.length, last = Math.max(sheet.getLastRow(), 1);
    if (sheet.getMaxColumns() > QTAB.WIDTH) {                         // wayback_queue.py check counts anything right of P
      var right = sheet.getRange(1, QTAB.WIDTH + 1, last, sheet.getMaxColumns() - QTAB.WIDTH).getDisplayValues(), at = null;
      right.forEach(function (r, i) { r.forEach(function (c, k) { if (at === null && String(c) !== '') at = 'R' + (i + 1) + 'C' + (QTAB.WIDTH + 1 + k); }); });
      if (at) throw new Error('writeQueueTab: ' + QTAB.TAB + ' has text right of column P (first at ' + at + '); the way-back check counts it: clear it by hand first: nothing written');
    }
    var before = sheet.getRange(1, 1, last, QTAB.WIDTH).getDisplayValues();
    var report = wReport_(cfg, 'queue-tab-before', { tab: QTAB.TAB, range: 'A1:P' + last, file_id: fileId, sha256: sha256, values: before });
    try {
      if (n > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), n - sheet.getMaxRows());
      sheet.getRange(1, 1, Math.max(last, n), QTAB.WIDTH).clearContent();
      // rich text values are always text (no dates or numbers made); a script write drops one leading apostrophe
      sheet.getRange(1, 1, n, QTAB.WIDTH).setRichTextValues(rows.map(function (r) {
        var full = r.length < QTAB.WIDTH ? r.concat(Array(QTAB.WIDTH - r.length).fill('')) : r;
        return full.map(function (t) { return SpreadsheetApp.newRichTextValue().setText(t.charAt(0) === "'" ? "'" + t : t).build(); });
      }));
      SpreadsheetApp.flush();
    } catch (e) {
      throw new Error('writeQueueTab: the write failed (' + e.message + '); run it again with the same file. The tab as it was is in reports/' + report);
    }
    var height = Math.max(sheet.getLastRow(), n, last);
    var back = sheet.getRange(1, 1, height, QTAB.WIDTH).getDisplayValues(), bad = [];
    for (var i = 0; i < height; i++) {
      for (var k = 0; k < QTAB.WIDTH; k++) {
        var want = i < n && k < rows[i].length ? rows[i][k] : '';
        if (String(back[i][k]) !== want) bad.push('R' + (i + 1) + 'C' + (k + 1));
      }
    }
    if (bad.length) throw new Error('writeQueueTab: read-back differs at ' + bad.length + ' cells, first ' + bad.slice(0, 10).join(', ') +
                                    ' (the tab as it was is in reports/' + report + ')');
    out = { tab: QTAB.TAB, units: n - 1, round_cap: rows[0][15], sha256: sha256, final_queue_event: file.final_queue_event,
            env: file.env, before_report: report };
  } finally {
    SpreadsheetApp.flush();
    lock.releaseLock();
  }
  console.log('writeQueueTab: ' + JSON.stringify(out));
  return out;
}

// the rows file, read and checked before anything is called or written
function qTabFile_(fileId, sha256) {
  var text = DriveApp.getFileById(fileId).getBlob().getDataAsString('UTF-8'), obj;
  try { obj = JSON.parse(text); } catch (e) { throw new Error('writeQueueTab: the file is not JSON: nothing written'); }
  if (!obj || typeof obj !== 'object' || obj.range !== QTAB.RANGE) throw new Error('writeQueueTab: the file is not for ' + QTAB.RANGE + ': nothing written');
  if (obj.env !== WRITER_PINS.env) throw new Error('writeQueueTab: the file is for ' + JSON.stringify(obj.env) + ', this project is ' + WRITER_PINS.env + ': nothing written');
  if (obj.sha256 !== sha256) throw new Error('writeQueueTab: the file says sha256 ' + String(obj.sha256).slice(0, 12) + ', not the given ' + sha256.slice(0, 12) + ': nothing written');
  if (obj.final_queue_event == null || !/^[0-9]+$/.test(String(obj.final_queue_event))) throw new Error('writeQueueTab: the file has no final_queue_event: nothing written');
  var v = obj.values;
  if (!Array.isArray(v) || v.length < 2 || v.length > QTAB.MAX_ROWS) throw new Error('writeQueueTab: the file must hold a header and 1-' + (QTAB.MAX_ROWS - 1) + ' unit rows: nothing written');
  var got = qHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify(v), Utilities.Charset.UTF_8));
  if (got !== sha256) throw new Error('writeQueueTab: the values hash to ' + got.slice(0, 12) + ', not ' + sha256.slice(0, 12) + ': nothing written');
  if (v[0].length !== QTAB.WIDTH || QTAB.COLS.some(function (c, k) { return v[0][k] !== c; }) || !/^[0-9]+$/.test(String(v[0][15]))) {
    throw new Error('writeQueueTab: the header row is not the 15 queue columns plus the round cap in P1: nothing written');
  }
  for (var i = 0; i < v.length; i++) {
    if (!Array.isArray(v[i]) || (i > 0 && v[i].length !== QTAB.COLS.length)) throw new Error('writeQueueTab: row ' + (i + 1) + ' does not have 15 cells: nothing written');
    for (var k = 0; k < v[i].length; k++) {
      if (typeof v[i][k] !== 'string') throw new Error('writeQueueTab: row ' + (i + 1) + ' cell ' + (k + 1) + ' is not text: nothing written');
      if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(v[i][k])) throw new Error('writeQueueTab: row ' + (i + 1) + ' cell ' + (k + 1) + ' holds a control character Sheets cannot keep: nothing written');
    }
  }
  return obj;
}
