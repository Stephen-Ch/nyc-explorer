-- Plan 60 (All-eras data feed): one combined hash per enabled door tab, the same rule as export.gs combinedHash_ and
-- the pull (tools/db-pull): sha256 hex of the lines "<row_key>:<row hash>\n" (every line ends with a newline), ordered
-- by the whole line, byte-wise (COLLATE "C"; keys are ASCII). The row hash is verify.sql's (cells in tab_schema header
-- order, __urls included, each as <UTF-8 byte length>:<text>). Read-only; run attended as the owner, one number per tab.
WITH r AS (
  SELECT t.tab, t.row_key,
         encode(sha256(convert_to(string_agg(octet_length(convert_to(coalesce(t.row_raw->>h.name, ''), 'UTF8'))::text || ':'
                                             || coalesce(t.row_raw->>h.name, ''), '' ORDER BY h.ord), 'UTF8')), 'hex') AS sha256
  FROM research.tab_row t
  JOIN research.import_batch b ON b.batch_id = t.import_batch_id AND b.state = 'applied'
  JOIN research.tab_schema s ON s.tab = t.tab AND s.enabled
  CROSS JOIN LATERAL unnest(s.headers) WITH ORDINALITY AS h(name, ord)
  WHERE t.live
  GROUP BY t.tab, t.row_key)
SELECT s.tab,
       encode(sha256(convert_to(coalesce(string_agg(r.row_key || ':' || r.sha256 || E'\n', '' ORDER BY (r.row_key || ':' || r.sha256) COLLATE "C"), ''),
                                'UTF8')), 'hex') AS combined_sha256,
       count(r.row_key)::int AS rows
FROM research.tab_schema s
LEFT JOIN r ON r.tab = s.tab
WHERE s.enabled
GROUP BY s.tab
ORDER BY s.tab COLLATE "C";
