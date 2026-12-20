# Render proof (plan 80 amendment A1)

Question: does Unreal 5.9 on the Vagon computer still render a GPU picture after Stephen closes the Vagon browser tab?

Plan (approved Dec 20 2026, draft 8): project files plans/plan80-a1/draft8.md.

- bootline.txt: the one line Stephen pastes (Claude fills in the commit and the action). It downloads start.ps1 from that commit into a new folder and runs it only if the download worked.
- start.ps1: downloads the other files from the same commit into a new C:\p80a\get-* folder, stops on any download problem, then runs run1, run2 or summary. run1 also sets a 75-minute Windows shutdown backstop.
- render.ps1: one run. run1 = no delay (retries once without -RenderOffscreen if the first try fails). run2 = 8-minute wait (WAITING: close the tab), no retry, uses run 1's mode. The visible window only shows render.log; the work runs in a minimized window.
- render.py: runs inside UnrealEditor-Cmd. Opens /Game/Plan78/L_Union1854, adds sun, sky, atmosphere and ground in memory, saves three SceneCapture2D pictures (exposure -2, 0, +2), writes py.log itself, never saves the level.
- check.ps1 + pixelcheck.cs: the R2 and R3 rules, shared by render.ps1 and summary.ps1.
- summary.ps1: line 3. Checks today's newest run 1 and run 2 and shows both pictures side by side.
- tests/: R0 tests (GitHub Actions windows-2025, Windows PowerShell 5.1, a fake editor).
