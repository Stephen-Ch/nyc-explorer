# Plan 78: Unreal agent proof (tools/unreal)

Plan: Claude project doc plans/plan-78-unreal-agent-proof-draft5.md (approved Dec 16 2026).
Goal: Claude Code, on a rented Vagon machine, builds the 1854 page's 610 buildings as blocks in Unreal, changes two, exports, and the check compares everything with the page.

## Files
| File | What | Frozen after S0 review |
|---|---|---|
| export.mjs | cloud only: reads the page (?plain=1) into data/blocks-1854.json | no (not used on Vagon) |
| make_test_files.py | cloud only: makes the changed, smoke, stand-in and wrong files | no (not used on Vagon) |
| build.py | Unreal Python: builds the blocks in a new empty level; holds the only page-to-Unreal axis change | no, Claude Code may fix it |
| gltf_export.py | Unreal Python: exports the saved level to glTF, material baking and lights off | no, Claude Code may fix it |
| verify_level.py | Unreal Python: reopens the saved level, writes ids, meshes, transforms, corners in page axes (own conversion) | YES |
| check.py | standard-library Python: compares glTF or verify output with the page; no axis change | YES |
| diff.py | confirms exactly 2 buildings differ in the changed file | YES |
| data/blocks-1854.json, data/blocks-1854-changed.json, data/blocks-smoke.json | page export, P2 changed file, 3-building smoke file | YES |
| data/test-correct.gltf, data/test-correct-verify.json, data/wrong/*.gltf | stand-ins made from the page numbers (not Unreal): correct ones must PASS, 9 wrong ones must FAIL | YES |
| Plan78/Plan78.uproject | Unreal project with PythonScriptPlugin, EditorScriptingUtilities, GeometryScripting, GLTFExporter on | no |
| .claude/settings.json | Claude Code: runs UnrealEditor-Cmd.exe and the check without asking | no |
Frozen-file hashes: runs/s0-frozen-hashes.txt. Check them with `python freeze.py check` (exit 0 = unchanged).

## Axes
Page: metres, x east, y up, z south. Unreal (build.py): X = page x x100, Y = page z x100, Z = height x100 (cm).
verify_level.py converts back with its own code. check.py converts nothing: glTF and verify output must already be page numbers.
Not known (searched, not found): the exact axis rule of Unreal's glTF exporter. If the smoke glTF fails with a hint like "new x = z, new z = x", the exporter and verify-level disagree on a mirror: stop and record it; it needs a fresh review, not a quiet fix.

## Setup on the Vagon machine (S2 steps 1-2)
1. Add to the user PATH: `<UE>\Engine\Binaries\Win64` and `<UE>\Engine\Binaries\ThirdParty\Python3\Win64` (so the settings file's two rules match `UnrealEditor-Cmd.exe` and `python.exe check.py`).
2. Unzip the branch; open a terminal in `tools\unreal`; start Claude Code there.
3. `python.exe freeze.py check` must say all unchanged.

## Commands (run from tools\unreal; P = full path of tools\unreal)
```
UnrealEditor-Cmd.exe "P\Plan78\Plan78.uproject" -ExecutePythonScript="P\build.py --blocks P\data\blocks-smoke.json" -unattended -nosplash -stdout
UnrealEditor-Cmd.exe "P\Plan78\Plan78.uproject" -ExecutePythonScript="P\verify_level.py --out P\runs\smoke-verify.json" -unattended -nosplash -stdout
UnrealEditor-Cmd.exe "P\Plan78\Plan78.uproject" -ExecutePythonScript="P\gltf_export.py --out P\runs\smoke.gltf" -unattended -nosplash -stdout
python.exe check.py data\blocks-smoke.json runs\smoke-verify.json
python.exe check.py data\blocks-smoke.json runs\smoke.gltf
```
Flipped smoke build (must FAIL through verify-level): add `--flip-north-south` after the blocks file, then verify and check again.
Full run: same with data\blocks-1854.json. P2: `python.exe diff.py data\blocks-1854.json data\blocks-1854-changed.json`, then build, verify, export and check with the changed file as both the build input and the check's page file.
Each run starts a fresh editor and quits. build.py writes build-result.json. If the command line fails, try once with UnrealEditor.exe and the same flags; then stop and save the log (Saved\Logs in the project).

## Cloud tests done in S0
`python3 check.py data/blocks-1854.json data/test-correct.gltf` PASS, `... data/test-correct-verify.json` PASS, each `data/wrong/*.gltf` FAIL. Unreal scripts only syntax-checked (no Unreal in the cloud).
