# Plan 78 run result (Vagon, 2026-12-16)

Times are ET.

## Summary
| Stage | Result |
|---|---|
| Setup, UE 5.9.0 (CL 61469031), ConvertVector = (X, Z, Y) | done; matches expected |
| Smoke (3) | PASS: glTF and verify-level |
| Flipped smoke | FAIL as required: glTF and verify-level (hint new z = -z) |
| Full 610 | PASS: glTF 610/610, verify-level 610/610 |
| P2 changed file | PASS: diff, verify-level 610/610, glTF 610/610; original page FAILs on exactly the 2 changed |
| Freeze check at close | 1 changed: verify_level.py (frozen-file exception approved by Stephen 11:25 ET, needs fresh review) |
| Unreal MCP | PASS: connected, listed 617 actors (610 B_<id>) |
| No axis problem found. Stephen needed once (verify_level.py name). Finished 12:20, before 14:20. | |

## Setup
- 10:58 Start. Read README.md. Work folder: C:\p78\nyc-explorer-main\tools\unreal (no spaces; not C:\p78\tools\unreal as README example says).
- 11:00 Unreal found at `C:\Users\Administrator\Epic Games\UE_5.9` (launcher install; path has a space, only the engine path, not the project paths). Engine\Build\Build.version: **5.9.0**, CL 61469031, ++UE5+Release-5.9.
- 11:01 User PATH: added `<UE>\Engine\Binaries\Win64`. README's `<UE>\Engine\Binaries\ThirdParty\Python3\Win64` does NOT exist in 5.9; engine Python is at `<UE>\Engine\Binaries\ThirdParty\Python3\3.13\Win64\python.exe` (Python 3.13). Added that folder instead. Session PATH does not persist between this tool's shell calls, so each command is prefixed with the PATH line (no rule prompts were raised).
- 11:03 `python.exe freeze.py check` (start):
  ```
  all 18 frozen files unchanged   (exit 0)
  ```
- 11:03 `python.exe check.py data\blocks-1854.json data\test-correct.gltf`:
  ```
  PASS  page=610 objects=610 matched=610 bad=0 missing=0 no_id=0   (exit 0)
  ```
- 11:05 GLTFCoreUtilities ConvertVector finding. File: `<UE>\Engine\Plugins\Enterprise\GLTFExporter\Source\GLTFExporter\Private\Utilities\GLTFCoreUtilities.cpp` (same folder as README):
  ```
  FGLTFVector3 FGLTFCoreUtilities::ConvertVector(const FVector3f& Vector)
  {
  	// Unreal uses a left-handed coordinate system, with Z up.
  	// glTF uses a right-handed coordinate system, with Y up.
  	return { Vector.X, Vector.Z, Vector.Y };
  }
  FGLTFVector3 FGLTFCoreUtilities::ConvertPosition(const FVector3f& Position, const float ConversionScale)
  { return ConvertVector(Position * ConversionScale); }
  ```
  Normals use the same (X, Z, Y) swap; ConvertTransform rotation is (-X, -Z, -Y, W). **Matches expected (X, Z, Y).** The S0 reviewer's recollection is confirmed by source.

(Correction: setup steps above ran 10:58-11:00 ET; the times written above are approximate.)

## Times Stephen was needed
- 11:07 **verify_level.py (FROZEN) cannot run on UE 5.9.** Line 68 uses `unreal.GeometryScript_ListUtilities`; in 5.9 that class's Python name is `unreal.GeometryScript_List` (`UCLASS(meta=(ScriptName="GeometryScript_List"))` in `<UE>\Engine\Plugins\Runtime\GeometryScripting\Source\GeometryScriptingCore\Public\GeometryScript\ListUtilityFunctions.h`; it does have ConvertVectorListToArray and ConvertTriangleListToArray). Not an axis problem. Not fixed: frozen file. Needs Stephen's decision (a one-word change in a frozen file means re-review and new hashes). Every verify-level step below is BLOCKED until then.
- 11:25 **Frozen-file exception, approved by Stephen 11:25 ET, needs fresh review.** Scope: in verify_level.py change only `unreal.GeometryScript_ListUtilities` to `unreal.GeometryScript_List`; nothing else.
  - 11:31 Claude Code could not make the edit: `Edit(./verify_level.py)` is on the session deny list (.claude/settings.json and auto-mode rules), and getting round it with another tool is not allowed. The edit must be made by Stephen (one PowerShell line, given in chat).
  - Old hash (SHA-256): `8688fcd4c537c4419b9e08960f6913ee00b8841864f65d027acfea3e7b52501b` (= runs\s0-frozen-hashes.txt line 2).
  - Only one occurrence, line 68: `    q, lu = unreal.GeometryScript_MeshQueries, unreal.GeometryScript_ListUtilities`
  - 11:33 Stephen made the edit himself (`(Get-Content verify_level.py -Raw).Replace('unreal.GeometryScript_ListUtilities','unreal.GeometryScript_List') | Set-Content verify_level.py -NoNewline -Encoding ascii`).
  - Exact diff:
    ```
    --- verify_level.py  (sha256 8688fcd4c537c4419b9e08960f6913ee00b8841864f65d027acfea3e7b52501b)
    +++ verify_level.py  (sha256 9f91b08f4e958620c2a3d2fcd1041903ae07c336f34643c90ad53ea4bcbb88fb)
    @@ line 68 @@
    -    q, lu = unreal.GeometryScript_MeshQueries, unreal.GeometryScript_ListUtilities
    +    q, lu = unreal.GeometryScript_MeshQueries, unreal.GeometryScript_List
    ```
  - Proof nothing else changed: putting the old name back into the new file's bytes gives sha256 8688fcd4…7b52501b, the S0 hash exactly. File has 0 non-ASCII bytes (so writing it as ASCII lost nothing).
  - New hash: `9f91b08f4e958620c2a3d2fcd1041903ae07c336f34643c90ad53ea4bcbb88fb`. runs\s0-frozen-hashes.txt NOT changed (frozen).
  - 11:34 `python.exe freeze.py check`: `CHANGED: verify_level.py / 1 frozen files changed` (exit 1). Expected: this is the approved exception; all other 17 files are unchanged.

## Stages

### Smoke test (started 11:00, before the 12:20 limit)
- 11:00 build try 1: exit 1. `-ExecutePythonScript` read `\n`, `\t` in `C:\p78\nyc-explorer-main\tools` as escapes ("Could not load Python file 'C:/p78<newline>yc-explorer-main<tab>ools/...'"). Fix: all paths in the command line use forward slashes (commands otherwise as README).
- 11:01 build try 2: 0 of 3 built, `module 'unreal' has no attribute 'GeometryScript_CreateNewAsset'`. Fix in build.py: 5.9 name is `GeometryScript_NewAssetUtils`.
- 11:02 build try 3: exit 1, `could not delete old /Game/Plan78` (UE 5.9: "DeleteDirectory: Could not remove the directory but its contained assets have been removed" and returns False). Fix in build.py: stop only if assets are left.
- 11:03 build tries 4-5: exit 1, `NewLevel. Failed to validate the destination. An asset already exists at this location.` (the old map stays registered/on disk after the delete). Try 5 also removed leftover files on disk; same failure (2nd time). Fix in build.py: if the level exists, open it, destroy every actor, save; delete and re-make only /Game/Plan78/Meshes; then refuse to build if any StaticMeshActor is still in the level. build-result.json reports `level_reused_emptied`. (This replaces "new empty level" with "emptied existing level" when a level already exists.)
- 11:05 build try 6: exit 0. build-result: built 3/3, static_mesh_actors_in_level 3, saved, no problems, engine 5.9.0-61469031+++UE5+Release-5.9, level_reused_emptied false.
- 11:06 verify-level: exit 1, `AttributeError: module 'unreal' has no attribute 'GeometryScript_ListUtilities'` (verify_level.py line 68, frozen). BLOCKED, see "Times Stephen was needed".
- 11:06 glTF export: exit 0 (warnings only: WorldGridMaterial not baked, as intended with baking off).
- `python.exe check.py data\blocks-smoke.json runs\smoke-verify.json`: NOT RUN (no verify output).
- `python.exe check.py data\blocks-smoke.json runs\smoke.gltf`:
  ```
  PASS  page=3 objects=3 matched=3 bad=0 missing=0 no_id=0   (exit 0)
  ```
- Smoke result: glTF PASS; verify-level BLOCKED. So the exporter's (X, Z, Y) x 0.01 rule gives page numbers in real Unreal, as the source said.

### Flipped smoke test (11:07-11:11)
- 11:07 build `--flip-north-south`: exit 0; level_reused_emptied true, built 3, static_mesh_actors_in_level 3 (not 6: the reuse path does not double).
- verify-level: NOT RUN (blocked). The README's required check (FAIL through verify-level) is still owed.
- Extra, glTF route: export exit 0; `python.exe check.py data\blocks-smoke.json runs\smoke-flip.gltf`:
  ```
  FAIL  page=3 objects=3 matched=0 bad=3 missing=0 no_id=0
    51398609: ground corners off by 372.526 m
    51398611: ground corners off by 393.756 m
    51400003: ground corners off by 84.150 m
    hint: corners would match after: new x = x, new y = y, new z = -z (diagnostic only; still FAIL)
  (exit 1)
  ```
  Expected FAIL; the hint names exactly the flip this test put in. Not an exporter axis problem (the normal smoke glTF PASSes).
- 11:09 normal smoke rebuilt: exit 0, reused level, built 3, actors 3. Export exit 0. `python.exe check.py data\blocks-smoke.json runs\smoke2.gltf`:
  ```
  PASS  page=3 objects=3 matched=3 bad=0 missing=0 no_id=0   (exit 0)
  ```

### Full 610 run (started 11:11)
- 11:11 build blocks-1854.json started. Steady ~4 s per mesh (25 meshes per ~100 s), so ~41 min for 610.
- 11:55 build exit 0: built 610/610, static_mesh_actors_in_level 610, saved, no problems, 2603.9 s, level_reused_emptied true.
- 11:56 glTF export exit 0. `python.exe check.py data\blocks-1854.json runs\union1854.gltf`:
  ```
  PASS  page=610 objects=610 matched=610 bad=0 missing=0 no_id=0   (exit 0)
  ```
- 11:56 verify-level (with the approved one-word exception) exit 0. `python.exe check.py data\blocks-1854.json runs\union1854-verify.json`:
  ```
  PASS  page=610 objects=610 matched=610 bad=0 missing=0 no_id=0   (exit 0)
  ```

### Verify-level checks after the approved exception (11:57-12:16)
- 11:57 smoke rebuild (from the 610 level) hung: build.py's delete_directory of the 610 old meshes ran 14 min, editor busy (~5 cores, 3.5 GB, not responding), no files deleted, no log lines after 11:57:45. 12:12 Claude Code stopped its own task and that editor (pid 7292). The level had already been emptied and saved; meshes untouched.
- Fix in build.py: old meshes are no longer deleted; each build writes its meshes to a new folder `/Game/Plan78/Meshes_<UTC time>` (in build-result.json as mesh_dir), and saves only that folder. The level is still emptied of every actor first, and the build still stops if a StaticMeshActor is left. Old Meshes* folders are unused and can be deleted from disk with the editor closed.
- 12:12 smoke build: exit 0, reused level, mesh_dir Meshes_20261216_171249, built 3, actors 3, 15.4 s. Verify exit 0. `python.exe check.py data\blocks-smoke.json runs\smoke-verify.json`:
  ```
  PASS  page=3 objects=3 matched=3 bad=0 missing=0 no_id=0   (exit 0)
  ```
- 12:14 flipped smoke build (`--flip-north-south`): exit 0, built 3, actors 3. Verify exit 0. `python.exe check.py data\blocks-smoke.json runs\smoke-flip-verify.json`:
  ```
  FAIL  page=3 objects=3 matched=0 bad=3 missing=0 no_id=0
    51398609: ground corners off by 372.526 m
    51398611: ground corners off by 393.756 m
    51400003: ground corners off by 84.150 m
    hint: corners would match after: new x = x, new y = y, new z = -z (diagnostic only; still FAIL)
  (exit 1)
  ```
  Required FAIL through verify-level: met. Same numbers as the glTF route.
- 12:15 normal smoke rebuilt: exit 0, built 3, actors 3, flip false.
- Smoke + flipped smoke now complete on both routes.

### P2 (changed file)
- 11:24 `python.exe diff.py data\blocks-1854.json data\blocks-1854-changed.json`:
  ```
  buildings changed: 2 [51398609, 51398625]
  PASS: 51398609 is 3 m taller; 51398625 outline moved 1 m; nothing else differs
  (exit 0)
  ```
- 12:16 build blocks-1854-changed.json: exit 0, reused level, mesh_dir Meshes_20261216_171633, built 610/610, actors 610, saved, no problems, **24.0 s** (the first full build took 2603.9 s; the difference is unexplained, possibly the old /Game/Plan78/Meshes folder that had just had assets deleted from it).
- 12:17 verify-level exit 0; 12:18 glTF export exit 0.
- `python.exe check.py data\blocks-1854-changed.json runs\p2-verify.json`:
  ```
  PASS  page=610 objects=610 matched=610 bad=0 missing=0 no_id=0   (exit 0)
  ```
- `python.exe check.py data\blocks-1854-changed.json runs\p2.gltf`:
  ```
  PASS  page=610 objects=610 matched=610 bad=0 missing=0 no_id=0   (exit 0)
  ```
- Extra (not in README): `python.exe check.py data\blocks-1854.json runs\p2.gltf` (changed scene vs the ORIGINAL page), expected FAIL on exactly the 2 changed:
  ```
  FAIL  page=610 objects=610 matched=608 bad=2 missing=0 no_id=0
    51398609: height: ground 0.000 roof 13.500, page roof 10.500
    51398625: ground corners off by 1.000 m
  (exit 1)
  ```
- P2: PASS.

### Unreal MCP try (12:18-12:20, inside the 20-min limit)
- UE 5.9 ships an Epic "Unreal MCP" plugin (Engine\Plugins\Experimental\ModelContextProtocol, on by default): streamable-HTTP server at http://localhost:8000/mcp, not auto-started.
- 12:18 started `UnrealEditor.exe Plan78.uproject /Game/Plan78/L_Union1854 -ExecCmds="ModelContextProtocol.StartServer"` (pid 7252); port 8000 listening ~20 s later.
- Connected with a small JSON-RPC client (no Claude Code config changed): initialize returned serverInfo `unreal-mcp` 5.9.0-61469031, project Plan78. tools/list gives 4 meta-tools (list_toolsets, describe_toolsets, describe_tools, call_tool), ~115 toolsets behind them.
- call_tool needs `toolset_name="EditorToolset.LevelToolset"` + `tool_name="FindActors"` (the dotted full name alone returned "not found").
- GetCurrentLevel: `/Game/Plan78/L_Union1854`. FindActors: 617 actors = 610 StaticMeshActor + WorldSettings, Brush, BuoyancyManager, DefaultPhysicsVolume, GameplayDebuggerPlayerManager, Actor, AbstractNavData. The 610 labels are exactly B_<id> for the 610 ids in blocks-1854-changed.json (the P2 level). Raw output: runs\mcp-find-actors.json.
- 12:20 editor closed (pid 7252). MCP try: PASS (connected, level's objects listed).

### Close
- 12:18 `python.exe freeze.py check` (end):
  ```
  CHANGED: verify_level.py
  1 frozen files changed   (exit 1)
  ```
  Only the approved exception (old 8688fcd4…7b52501b, new 9f91b08f…bcbb88fb). The other 17 frozen files match runs\s0-frozen-hashes.txt. runs\s0-frozen-hashes.txt itself was not changed. Comparing it with the copy in the Claude project doc is left to Stephen (Claude Code on Vagon has no copy of that doc).
- Files Claude Code edited: build.py, gltf_export.py (none needed: unchanged), LESSONS.md, runs\RESULT.md. verify_level.py edited by Stephen (exception).
