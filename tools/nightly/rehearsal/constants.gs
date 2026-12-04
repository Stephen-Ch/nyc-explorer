/**
 * Environment pins of the "NYC rehearsal" Apps Script project ONLY (plan 47 stage 4, contract C11). Never pasted into
 * the production project, which holds ../constants.gs instead. Filled at part 1 step 4 with the rehearsal branch's
 * endpoint id, the SCRATCH- tracker copy, the rehearsal status sheet and the rehearsal folder set; null = not set up,
 * and the writer refuses to run. The tracker's file name must start with SCRATCH-.
 */
var WRITER_PINS = {
  env: 'rehearsal',
  endpoint: null,
  trackerId: null,
  statusSheetId: null,
  trackerNamePrefix: 'SCRATCH-',
  folders: null,
};
