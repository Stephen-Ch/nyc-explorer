/**
 * Environment pins of the "NYC rehearsal" Apps Script project ONLY (plan 47 stage 4, contract C11). Never pasted into
 * the production project, which holds ../constants.gs instead. Filled at part 1 step 4 with the rehearsal branch's
 * endpoint id, the SCRATCH- tracker copy, the rehearsal status sheet and the rehearsal folder set; null = not set up,
 * and the writer refuses to run. The tracker's file name must start with SCRATCH-.
 */
var WRITER_PINS = {
  env: 'rehearsal',
  endpoint: 'ep-quiet-pond-b4rrajb8',                              // branch rehearsal-47s4, br-sparkling-queen-b4rna053
  trackerId: '1dg-k0Ps6uUMcHec2pFRUjvOa4jKpHd4-N3pQCJ3Z9II',      // SCRATCH-47s4-rehearsal-tracker (copy of production, Dec 5)
  statusSheetId: '1DaQAWx44fo1rVj5hPjb5B_10sbPouxXJJOCSyOw7f-c',  // SCRATCH-47s4-rehearsal-status
  trackerNamePrefix: 'SCRATCH-',
  folders: {                                                       // Drive folder NYC-rehearsal-47s4 (1GTiVcrIE7QPU0LNEtsTnIaV9XQCb7Jgo)
    'results': '1bnBek-m1SiIytDddEJbnEXZpoT8f5ZL4',
    'results/done': '1Q3WtSagkXGDiW2qTmv-QTDm_10A1JyqT',
    'results/stopped': '1wYS37tbdo11-BBJTNcSbaYymRWBnNl7v',
    'edits': '1wEcfLeacwExAyNNOVXKnmUKnD3AaUf8z',
    'edits/done': '1LqLGD3F4yHA-tnl3qOpr6nQX4a-QIph7',
    'edits/stopped': '1-kHrqZSTMHTKRVDGBtkFz8TXY8ogPj5d',
    'queue-edits': '13MYOaRa3BM0FF7h0e7ndc1qhZdWLzLqF',
    'queue-edits/stopped': '1p6MmtsVN-XLjPHPSbFyRuBUFEaTl_8jI',
    'assignments': '1ufOTytBD_4V_v2QVbBhPIPHJwmVxh0Sm',
    'assignments/stopped': '1J1s8Y3K1HL9CjHFNIo6ubYvtTVqF5pBy',
    'reports': '16xjPqJURG0drLbpQMtnI65PreML02_qq',
    'overnight': '1O3MNmx_BWzlU2opO1JjC3kcX9q3Y52UY',
  },
};
