/**
 * Queue tick STUB (plan 47 stage 4, contract C6 G1). The PRODUCTION project holds this file (pasted as queue.gs) from
 * install until cutover item 10; queue.gs is the real tick, which goes to the rehearsal project first (part 2 section 12).
 *
 * ctx = { door(fn, args), env, folders, nowUtc, msLeft(), wakeLeft(), awake, copyFresh, copyFreshUtc,
 *         pendingResults, scanComplete }
 * The stub makes no door call and no Drive call.
 */
var QUEUE_VERSION = 'stub';

function queueTick_(ctx) {
  return { nextDueUtc: null, statusText: '', alarmText: '', tickMs: 0, capHit: false };
}
