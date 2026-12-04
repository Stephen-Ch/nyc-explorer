/**
 * Environment pins of the PRODUCTION "NYC nightly export" project (plan 47 stage 4, contract C11).
 * The production project holds this file; the "NYC rehearsal" project holds rehearsal/constants.gs instead, never both.
 * writer.gs is the same file in both projects and never switches environment: it refuses to run when the Script
 * Properties or the database name anything other than these pins.
 *
 * Read at part 1 step 0 (status/2026-12-04-plan47s4-step0.md item 1, CHECKED with the Neon connector):
 *   project broad-mode-10866437, branch br-empty-recipe-b4exxhcy, endpoint ep-morning-hill-b4nfx1pk.
 * folders: filled at install (part 1 step 4) with the production inbox folder ids; null = not installed, and the
 * writer refuses to run.
 */
var WRITER_PINS = {
  env: 'production',
  endpoint: 'ep-morning-hill-b4nfx1pk',
  trackerId: '1eeAZ3XHLiTkJL3QhdEVzE4GjIkS83FAx_gd55kgPKdE',
  statusSheetId: '1UMqkRh1KKbgYVaXmiguMNn-fwzZeoRuexm4ZlOkh_Qg',
  trackerNamePrefix: '',
  folders: null,
};
