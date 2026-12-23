/**
 * Environment pins of the "NYC rehearsal 2" Apps Script project ONLY (plan 47 stage 4, contract C11; rehearsal rebuild,
 * plans/plan-47-stage4-rehearsal-rebuild-draft5.md step 2). Never pasted into the production project, which holds
 * ../constants.gs instead. The tracker's file name must start with SCRATCH-.
 *
 * Pinned Dec 19-20 2026 from rebuild step 1 (status/2026-12-19-rehearsal-rebuild-step1.md, CHECKED with describe_project
 * and the Drive connector):
 *   Neon project nyc-rehearsal crimson-bird-57071127, branch br-restless-queen-boklwh9z, endpoint ep-wild-violet-bo4ha81e
 *   (host ep-wild-violet-bo4ha81e.c-11.us-east-2.aws.neon.tech). The writer checks DB_URL starts with
 *   https://ep-wild-violet-bo4ha81e. ; the exact Data API URL is read from Neon when the Data API is turned on (step 3).
 *   Key: db/jwks/nyc-rehearsal-2.json, kid nyc-rehearsal-2 (export.gs TOKEN.kid is hand-edited to it in this project only).
 */
var WRITER_PINS = {
  env: 'rehearsal',
  endpoint: 'ep-wild-violet-bo4ha81e',
  trackerId: '1dKRuSrMKUzawyly3uK945e82tmGlAyhvaT0pQSH7M2Y',        // SCRATCH-47s4-rehearsal-tracker-2
  statusSheetId: '1mVf_TCqRLMoEwVe6mN7e_iDG3dFNY-RsT0dmbv59aV0',    // SCRATCH-47s4-rehearsal-status-2
  trackerNamePrefix: 'SCRATCH-',
  folders: {                                                         // under NYC-rehearsal-47s4-v2 (1rhRJiHH_gOOim2Rj78pYBP1b0-_nwl7Z)
    'results': '16TGPLuDicCFyTF3JRM11NWv49kCOIKmD',
    'results/done': '1vXts90PJXQyyqi-R3iGfyJFQTCL-vXW_',
    'results/stopped': '1qRWZ8affFwzFWVEJETHjijocbkuEt-CK',
    'edits': '1LyWuojHlDExr9tVqDpHwPNiH1VeE3T5Z',
    'edits/done': '197XmHPM8Q9JRGrzfPP4QVicBVdYsxagX',
    'edits/stopped': '1fuaibGnpV2KtBuH8_aqDz03WmJ9z-VuE',
    'queue-edits': '1cdByEiO8Z9P7zxS5KiSUscgzafOyxsPa',
    'queue-edits/stopped': '1-5neOBiunV36_pUqRSa92bLiDHIWUofY',
    'assignments': '1rq6OwzAWcT1n5Sq1VJndApmEEQWFoAHH',
    'assignments/stopped': '1RPOYfZfwEFyvoS2j7fEDnR7BeUAKu6WQ',
    'reports': '1Aygs3GmfYPxEs0CtpFpPvsZlPxyJNGuc',
    'overnight': '17zFqYXDkdddByHBjKgNdU9yRjC2vINGC',
  },
};
