# Plan 78 Unreal lessons

One line per problem as it happens: what happened, what fixed it. At close each line becomes a rule in PLAYBOOK.md, a script fix, or is dropped with a reason (plan 78 section 8).

- UE 5.9 launcher install was in C:\Users\Administrator\Epic Games\UE_5.9, and its Python is in Engine\Binaries\ThirdParty\Python3\3.13\Win64 (not Python3\Win64). Fix: search for UnrealEditor-Cmd.exe and python.exe; put those folders on PATH.
- Claude Code's PowerShell tool does not keep $env:Path between calls. Fix: prefix each command with the PATH line (or restart Claude Code after setting the user PATH).
- -ExecutePythonScript turned `\n` and `\t` in C:\p78\nyc-explorer-main\tools into newline/tab ("Could not load Python file"). Fix: pass all paths in that argument with forward slashes (C:/p78/...).
- build.py used unreal.GeometryScript_CreateNewAsset, which does not exist in 5.9 (0 of 3 built). Fix: the Python name is unreal.GeometryScript_NewAssetUtils (ScriptName in CreateNewAssetUtilityFunctions.h); build.py now uses it.
- UE 5.9 delete_directory('/Game/Plan78') returns False ("contained assets have been removed") and leaves the saved map registered, so new_level at the same path fails ("An asset already exists at this location"). Fix: build.py reuses an existing level after destroying all its actors, and deletes/re-makes only the Meshes folder.
- Full 610 build takes ~43 min (~4 s per mesh asset). Plan for it.
- UE 5.9 delete_directory of 610 static meshes hung >14 min with no progress. Fix: build.py never bulk-deletes; each build uses a new Meshes_<time> folder (old folders cleaned on disk with the editor closed).
- P2 full build took 24 s vs 43 min for the first full build (cause not found; the slow one wrote into a Meshes folder just emptied by delete_directory).
- Unreal MCP (5.9): start with -ExecCmds="ModelContextProtocol.StartServer", http://localhost:8000/mcp; call toolset tools via call_tool with toolset_name + tool_name (e.g. EditorToolset.LevelToolset / FindActors).
- verify_level.py (frozen) uses unreal.GeometryScript_ListUtilities; the 5.9 Python name is unreal.GeometryScript_List. Fixed by Stephen's approved frozen-file exception at 11:25 ET (one word; needs fresh review and new hash). Lesson: check every unreal.* class name in frozen scripts against the target engine's ScriptName before freezing.

