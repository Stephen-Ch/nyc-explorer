# NYC nightly incidents

One entry per alarm email or session-check problem. Newest at the bottom.

## 2026-11-28 . DRILL 5 (planned, not a real failure)
- Alarm: "no status row today (newest is 2026-11-27T10:21:27.282Z)", alarm row 2026-11-28T12:16:52Z, email received.
- Cause: Stephen removed 'NYC nightly export' access at myaccount.google.com/connections Nov 27 7:29pm ET (plan 47 finish S3 drill 5).
- Result: alarm caught it. dailyCheck (re-created Nov 27 after drill 4) also wrote its first 'checked' row since Nov 25.
- Fix: Stephen re-authorizes the export (every scope), reads triggers back; next night must be all good.
- Nov 28 7:52am ET: Stephen re-authorized (ran monitorCheck, all scopes). monitorCheck reached the database: 8 tabs MISSING (expected, no run last night). Export triggers read back: 5 x nightly (last runs Nov 27 1:47, 2:20, 3:02, 4:22, 5:21am). Open: Nov 29 morning, status rows all good.

- Nov 29 (6:40am ET): drill 5 CLOSED. 5 of 5 Nov 29 status rows all good. Note: Apps Script 'Summary of failures' emails for the 11/28 runs arrived 1:47-5:21am Nov 29, a day late; check the date inside the email before treating it as new.
