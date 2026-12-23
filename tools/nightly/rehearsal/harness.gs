/**
 * REHEARSAL ONLY: test harness of the "NYC rehearsal 2" Apps Script project (rehearsal rebuild,
 * plans/plan-47-stage4-rehearsal-rebuild-draft5.md, step 0 harness list, proofs P3c, P3d and P3e). Never pasted into the
 * production project. Pasted together with export.gs, writer.gs, queue.gs and rehearsal/constants.gs; uses their
 * config_, b64url_, TOKEN, GOOD, OLD_TABS, runExport_, WRITER_PINS and wConfig_.
 *
 * Every entry point checks first, before any call: WRITER_PINS.env is 'rehearsal', TOKEN.kid is 'nyc-rehearsal-2' (the
 * one hand edit in this project), and wConfig_'s pin checks (DB_URL on the pinned endpoint, TRACKER_ID and
 * STATUS_SHEET_ID equal to the pins, every folder pinned, tracker name starting SCRATCH-).
 * Every Data API call goes to cfg.url (Script Property DB_URL, checked against the pin) with followRedirects: false.
 *
 * From the editor, in this order (step 5):
 *   rehearsalWhoami()  P3c: POST rpc/whoami with a writer token; pass = HTTP 200 and "rehearsal". Writes nothing.
 *   rehearsalS7b()     P3d: one writer token; GET write_event with Accept-Profile research: pass = HTTP 406, code
 *                      PGRST106, and the reply's list of allowed schemas does not include research; then the SAME
 *                      token on rpc/whoami: HTTP 200 "rehearsal" (control). Writes nothing.
 *   exportRehearsal()  P3e: the normal export (runExport_) from the SCRATCH tracker, at any hour, ignoring the busy rule
 *                      (the SCRATCH copy is frozen, so a claim in it never clears). Like the nightly run it copies the
 *                      SCRATCH tracker in Drive, sends every tab that is not good, trashes the copy and appends a row to
 *                      the status sheet's "status" tab; it refuses before any call if that tab is missing.
 *                      Pass = exactly the 8 door tabs sent (AREAS and AREA_HOOKS stay disabled), each good.
 *   whereDoIWrite()    Plan 60 part 2 rule B4, run before verifyNow: reads the SAME Script Properties verifyNow uses
 *                      (export.gs config_), logs the DB_URL host and the kid this project puts in its token header, and
 *                      asks that database rpc/whoami with a token signed by PRIVATE_KEY. Pass = host on the pinned
 *                      rehearsal endpoint, kid nyc-rehearsal-2, HTTP 200 "rehearsal" (so the key is trusted by, and the
 *                      URL reaches, the rehearsal database). Never logs the key or a token. Writes nothing.
 *                      Same DB_URL and PRIVATE_KEY as verifyNow (config_), but the whoami token is signed as nyc_writer
 *                      (rhToken_), not nyc_loader (token_): whoami is granted to nyc_writer only. Same key, same kid.
 * Each logs one line per check: '<proof> PASS|FAIL <http> <code> <detail>'. Never record a token.
 */
var RH = { KID: 'nyc-rehearsal-2', ENV: 'rehearsal', TIMEOUT_S: 30, WRITER: { role: 'nyc_writer', sub: 'nyc-writer' } };

// pins first, before any call
function rhConfig_() {
  if (!WRITER_PINS || WRITER_PINS.env !== RH.ENV) throw new Error('harness: WRITER_PINS.env is not rehearsal: refused');
  if (TOKEN.kid !== RH.KID) throw new Error('harness: TOKEN.kid is ' + TOKEN.kid + ', not ' + RH.KID + ' (edit export.gs TOKEN.kid): refused');
  return wConfig_({ props: PropertiesService.getScriptProperties() });
}

function rhToken_(cfg, claims) {
  var now = Math.floor(Date.now() / 1000);
  var head = { alg: 'RS256', typ: 'JWT', kid: TOKEN.kid };
  var c = { role: claims.role, sub: claims.sub, aud: TOKEN.aud, iat: now, exp: now + TOKEN.lifetime };
  var input = b64url_(JSON.stringify(head)) + '.' + b64url_(JSON.stringify(c));
  return input + '.' + b64url_(Utilities.computeRsaSha256Signature(input, cfg.key));
}

// one Data API call to cfg.url; returns { http, code, msg, hint, body }
function rhCall_(cfg, method, path, token, profile) {
  var headers = { Authorization: 'Bearer ' + token, 'Accept-Profile': profile };
  var opt = { method: method, headers: headers, muteHttpExceptions: true, followRedirects: false, timeoutSeconds: RH.TIMEOUT_S };
  if (method === 'post') { headers['Content-Profile'] = profile; opt.contentType = 'application/json'; opt.payload = '{}'; }
  var resp;
  try { resp = UrlFetchApp.fetch(cfg.url + '/' + path, opt); }
  catch (e) { return { http: 0, code: '', msg: 'transport: ' + e.message, hint: '', body: null }; }
  var text = resp.getContentText(), body = text;
  try { body = JSON.parse(text); } catch (e) { /* not JSON: kept as text */ }
  var o = body && typeof body === 'object' ? body : {};
  return { http: resp.getResponseCode(), code: o.code ? String(o.code) : '', msg: o.message ? String(o.message) : String(text).slice(0, 200),
           hint: o.hint ? String(o.hint) : '', body: body };
}

function rhLine_(out, name, ok, r, detail) {
  var line = name + ' ' + (ok ? 'PASS' : 'FAIL') + ' ' + r.http + ' ' + (r.code || '-') + ' ' + String(detail).slice(0, 300);
  out.push(line); console.log(line);
  return ok;
}

// the allowed schemas a PGRST106 reply lists ("...one of the following: api" or "...exposed: api"); null if none found
function rhSchemas_(r) {
  var m = /(?:following|exposed)\s*:\s*([A-Za-z0-9_,\s]+)$/.exec(String(r.hint || '').trim()) ||
          /(?:following|exposed)\s*:\s*([A-Za-z0-9_,\s]+)$/.exec(String(r.msg || '').trim());
  return m ? m[1].split(',').map(function (s) { return s.trim(); }).filter(String) : null;
}

/** P3c: whoami through the Data API with this project's signer. */
function rehearsalWhoami() {
  var cfg = rhConfig_(), out = [];
  var r = rhCall_(cfg, 'post', 'rpc/whoami', rhToken_(cfg, RH.WRITER), 'api');
  rhLine_(out, 'P3c', r.http === 200 && r.body === RH.ENV, r, JSON.stringify(r.body));
  return out;
}

/** P3d: S7b (research not reachable through the Data API) plus the whoami control, one token for both. */
function rehearsalS7b() {
  var cfg = rhConfig_(), out = [];
  var token = rhToken_(cfg, RH.WRITER);
  var s = rhCall_(cfg, 'get', 'write_event?limit=1', token, 'research');
  var list = rhSchemas_(s);
  rhLine_(out, 'P3d S7b', s.http === 406 && s.code === 'PGRST106' && !!list && list.indexOf('research') < 0, s,
    'allowed schemas ' + JSON.stringify(list) + '; message ' + s.msg + (s.hint ? '; hint ' + s.hint : ''));
  var c = rhCall_(cfg, 'post', 'rpc/whoami', token, 'api');
  rhLine_(out, 'P3d control', c.http === 200 && c.body === RH.ENV, c, JSON.stringify(c.body));
  return out;
}

/** P3e: the normal export from the SCRATCH tracker into the rehearsal database. */
function exportRehearsal() {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('paused')) throw new Error('paused: remove the Script Property paused first');
  var cfg = rhConfig_();
  if (!SpreadsheetApp.openById(cfg.statusId).getSheetByName('status')) {
    throw new Error('exportRehearsal: the status sheet has no "status" tab: add it first; nothing run');
  }
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw new Error('another run holds the script lock; try again in a few minutes');
  var st;
  try { st = runExport_({ ignoreBusy: true }); } finally { lock.releaseLock(); }
  var out = [], r = { http: '-', code: '' };
  if (!st) { rhLine_(out, 'P3e', false, r, 'stopped before sending (paused, database unreachable or nothing to do): see the status row'); return out; }
  var bad = st.todo.slice().sort().join(',') !== OLD_TABS.slice().sort().join(',') || st.fail || st.wait.length || st.skipped.length || Object.keys(st.stopped).length ||
            st.todo.some(function (t) { return GOOD.indexOf(st.done[t]) < 0; });
  rhLine_(out, 'P3e', !bad, r, 'copy ' + (st.copyName || '-') + '; sent ' + JSON.stringify(st.done) + '; stopped ' + JSON.stringify(st.stopped) +
    '; fail ' + JSON.stringify(st.fail) + '; wait ' + st.wait.join(',') + '; notes ' + st.notes.join(' | '));
  return out;
}

/** Plan 60 part 2 B4: where verifyNow would write, and with which signer, before it runs. */
function whereDoIWrite() {
  if (!WRITER_PINS || WRITER_PINS.env !== RH.ENV) throw new Error('whereDoIWrite: WRITER_PINS.env is not rehearsal: refused');
  var cfg = config_(PropertiesService.getScriptProperties()), out = [];       // verifyNow's own config path
  var host = String(cfg.url).replace(/^https:\/\//, '').split('/')[0];
  var hostOk = host.indexOf(WRITER_PINS.endpoint + '.') === 0;
  var kidOk = TOKEN.kid === RH.KID;
  rhLine_(out, 'B4 host', hostOk, { http: '-', code: '' }, host);
  rhLine_(out, 'B4 kid', kidOk, { http: '-', code: '' }, TOKEN.kid);
  if (!hostOk || !kidOk) { rhLine_(out, 'B4 whoami', false, { http: '-', code: '' }, 'not called: host or kid wrong'); return out; }
  var r = rhCall_(cfg, 'post', 'rpc/whoami', rhToken_(cfg, RH.WRITER), 'api');
  rhLine_(out, 'B4 whoami', r.http === 200 && r.body === RH.ENV, r, JSON.stringify(r.body));
  return out;
}
