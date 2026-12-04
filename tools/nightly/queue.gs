/**
 * Queue tick STUB (plan 47 stage 4, contract C6 G1). Part 1 ships this file; part 2 replaces it with the real queue
 * tick, same signature. The production project holds the stub from install until cutover item 10.
 *
 * ctx = { door(fn, args), env, folders, nowUtc, msLeft(), wakeLeft(), awake, copyFresh, copyFreshUtc,
 *         pendingResults, scanComplete }
 * The stub makes no door call and no Drive call.
 */
var QUEUE_VERSION = 'stub';

function queueTick_(ctx) {
  return { nextDueUtc: null, statusText: '', alarmText: '', tickMs: 0, capHit: false };
}
