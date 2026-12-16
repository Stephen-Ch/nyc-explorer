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
| freeze.py | writes / checks the frozen-file hashes | YES |
| tests/ | cloud tests: fake unreal module, reviewer's extra files, run_cloud_tests.sh | no |
| data/blocks-1854.json, data/blocks-1854-changed.json, data/blocks-smoke.json | page export, P2 changed file, 3-building smoke file | YES |
| data/test-correct.gltf, data/test-correct-verify.json, data/wrong/*.gltf | stand-ins made from the page numbers (not Unreal): correct ones must PASS, 9 wrong ones must FAIL | YES |
| Plan78/Plan78.uproject | Unreal project with PythonScriptPlugin, EditorScriptingUtilities, GeometryScripting, GLTFExporter on | no |
| .claude/settings.json | Claude Code: runs UnrealEditor-Cmd.exe, the check, diff and freeze check without asking; may edit only build.py, gltf_export.py and LESSONS.md | no |
Frozen-file hashes: runs/s0-frozen-hashes.txt. Check them with `python freeze.py check` (exit 0 = unchanged).

## Axes
Page: metres, x east, y up, z south. Unreal (build.py): X = page x x100, Y = page z x100, Z = height x100 (cm). This is a turn, not a mirror.
verify_level.py converts back with its own code. Face direction comes from Unreal's own face normals, so no handedness guess is frozen.
check.py converts nothing: glTF and verify output must already be page numbers.
Unreal's glTF exporter: the S0 reviewer recalls (about 75% sure, no source found online) that it writes glTF = (X, Z, Y) x 0.01, which gives page numbers back unchanged. If it is anything else, the glTF can't match while verify-level does.

## Setup on the Vagon machine (S2 steps 1-2)
1. Unzip the branch to a path with NO spaces, e.g. `C:\p78\`. Work in `C:\p78\tools\unreal`.
2. Add to the user PATH: `<UE>\Engine\Binaries\Win64` and `<UE>\Engine\Binaries\ThirdParty\Python3\Win64`, so the settings file's rules match `UnrealEditor-Cmd.exe` and `python.exe check.py`.
3. Start Claude Code in `tools\unreal`. First minute: run `python.exe freeze.py check` (all unchanged) and `python.exe check.py data\blocks-1854.json data\test-correct.gltf` (PASS). If Claude Code asked before running either, fix the rules now, while Stephen is there.
4. Before any build: search the installed engine for the exporter's axis rule: `Select-String -Path "<UE>\Engine\Plugins\Enterprise\GLTFExporter\Source\GLTFExporter\Private\Utilities\GLTFCoreUtilities.cpp" -Pattern "ConvertVector" -Context 0,6` (the folder may differ; search for GLTFCoreUtilities.cpp). Record what it says in the result bundle. Expected (X, Z, Y). If it is different, or if the smoke glTF FAILs with a hint naming an axis swap while smoke verify PASSes: stop and record it; it needs a fresh review, not a quiet fix.

## Commands (run from tools\unreal; P = full path of tools\unreal, no spaces)
```
UnrealEditor-Cmd.exe P\Plan78\Plan78.uproject -ExecutePythonScript="P\build.py --blocks P\data\blocks-smoke.json" -unattended -nosplash -stdout
UnrealEditor-Cmd.exe P\Plan78\Plan78.uproject -ExecutePythonScript="P\verify_level.py --out P\runs\smoke-verify.json" -unattended -nosplash -stdout
UnrealEditor-Cmd.exe P\Plan78\Plan78.uproject -ExecutePythonScript="P\gltf_export.py --out P\runs\smoke.gltf" -unattended -nosplash -stdout
python.exe check.py data\blocks-smoke.json runs\smoke-verify.json
python.exe check.py data\blocks-smoke.json runs\smoke.gltf
```
Flipped smoke build (must FAIL through verify-level): add `--flip-north-south` after the blocks file, then verify and check again. Then rebuild the normal smoke file.
Full run: same with data\blocks-1854.json. P2: `python.exe diff.py data\blocks-1854.json data\blocks-1854-changed.json`, then build, verify, export and check with the changed file as both the build input and the check's page file.
Each run starts a fresh editor and quits. build.py writes build-result.json. If the command line fails, try once with UnrealEditor.exe and the same flags; then stop and save the log (Plan78\Saved\Logs).
Close: `python.exe freeze.py check` must still say all unchanged; compare runs\s0-frozen-hashes.txt with the copy in the Claude project doc too.

## Cloud tests done in S0
`sh tests/run_cloud_tests.sh` (20 checks): correct stand-ins PASS, the 9 wrong files FAIL, diff PASS, the changed page FAILs the unchanged scene, verify_level.py run on a fake `unreal` module (tests/fake_unreal.py, return shapes from Epic's Python API pages) PASSes for both triangle-order conventions and FAILs a north-south flipped smoke build, and the reviewer's 14 extra files (tests/adv) behave. build.py and gltf_export.py are only syntax-checked; nothing ran in real Unreal.
