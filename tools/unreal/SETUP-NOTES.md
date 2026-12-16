# Plan 78: how the Vagon machine was set up (2026-12-16)

Machine: Windows Server 2025 Datacenter, user Administrator. Drives C:, T:, V:.

## 1. Unreal
- Unreal Engine **5.9.0** (CL 61469031, ++UE5+Release-5.9), installed by the Epic launcher in:
  `C:\Users\Administrator\Epic Games\UE_5.9`  (NOT C:\Program Files\Epic Games\UE_5.9; the path has a space)
- Check: `Get-Content "C:\Users\Administrator\Epic Games\UE_5.9\Engine\Build\Build.version"` shows 5 / 9 / 0.
- Editor: `...\UE_5.9\Engine\Binaries\Win64\UnrealEditor-Cmd.exe` and `UnrealEditor.exe`
- Python (3.13, comes with the engine): `...\UE_5.9\Engine\Binaries\ThirdParty\Python3\3.13\Win64\python.exe`
  (the README's `ThirdParty\Python3\Win64` does not exist in 5.9)
- Exporter axis rule checked in `...\UE_5.9\Engine\Plugins\Enterprise\GLTFExporter\Source\GLTFExporter\Private\Utilities\GLTFCoreUtilities.cpp`: ConvertVector returns (X, Z, Y).

## 2. PATH
User PATH, in this order (set with [Environment]::SetEnvironmentVariable('Path', ..., 'User')):
1. `C:\Users\Administrator\Epic Games\UE_5.9\Engine\Binaries\ThirdParty\Python3\3.13\Win64`
2. `C:\Users\Administrator\Epic Games\UE_5.9\Engine\Binaries\Win64`
3. `C:\Users\Administrator\AppData\Local\Microsoft\WindowsApps` (was already there; its python.exe is only a Store stub, so the engine Python must come first)

Check: `[Environment]::GetEnvironmentVariable('Path','User')`
A Claude Code session started BEFORE the PATH change doesn't see it, and its PowerShell tool doesn't keep `$env:Path` between calls. Either restart Claude Code after setting PATH, or start each command with:
`$env:Path = "C:\Users\Administrator\Epic Games\UE_5.9\Engine\Binaries\ThirdParty\Python3\3.13\Win64;C:\Users\Administrator\Epic Games\UE_5.9\Engine\Binaries\Win64;" + $env:Path;`

## 3. Claude Code
- `C:\Users\Administrator\.local\bin\claude.exe` (not on the PATH above; start it by full path or from a shell that has it)
- Started in the project folder below. Rules: `tools\unreal\.claude\settings.json` (may edit only build.py, gltf_export.py, LESSONS.md; frozen files are denied).

## 4. Project folder
- Branch unzipped to `C:\p78\nyc-explorer-main\` and work folder is `C:\p78\nyc-explorer-main\tools\unreal` (no spaces).
- Unreal project: `C:\p78\nyc-explorer-main\tools\unreal\Plan78\Plan78.uproject` (EngineAssociation 5.9).
- In `-ExecutePythonScript` give every path with **forward slashes** (`C:/p78/...`): Unreal reads `\n` and `\t` in `C:\p78\nyc-explorer-main\tools` as newline and tab.
- Example: `UnrealEditor-Cmd.exe C:/p78/nyc-explorer-main/tools/unreal/Plan78/Plan78.uproject -ExecutePythonScript="C:/p78/nyc-explorer-main/tools/unreal/build.py --blocks C:/p78/nyc-explorer-main/tools/unreal/data/blocks-smoke.json" -unattended -nosplash -stdout`

## 5. Frozen files
- Start/end check: `python.exe freeze.py check`. Today it ends with `CHANGED: verify_level.py`: a one-word change (GeometryScript_ListUtilities to GeometryScript_List) approved by Stephen at 11:25 ET; it needs a fresh review.
- Hashes: S0 list in `runs\s0-frozen-hashes.txt`, current list in `runs\frozen-hashes-now.txt`.

## 6. Unreal MCP server (Epic plugin "Unreal MCP", on by default, not auto-started)
1. `Start-Process "C:\Users\Administrator\Epic Games\UE_5.9\Engine\Binaries\Win64\UnrealEditor.exe" -ArgumentList 'C:/p78/nyc-explorer-main/tools/unreal/Plan78/Plan78.uproject','/Game/Plan78/L_Union1854','-ExecCmds="ModelContextProtocol.StartServer"','-nosplash'`
2. Wait until port 8000 is listening: `Get-NetTCPConnection -LocalPort 8000 -State Listen` (~20 s).
3. Endpoint: `http://localhost:8000/mcp` (streamable HTTP, JSON-RPC; keep the `Mcp-Session-Id` header from initialize).
4. tools/list shows 4 meta-tools. To list the level's objects call `call_tool` with `{"toolset_name":"EditorToolset.LevelToolset","tool_name":"FindActors","arguments":{}}`.
5. Close the editor when done (Stop-Process on its pid).
Today this was done with a small Python JSON-RPC client; Claude Code's own MCP config was not changed.
