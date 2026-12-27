# House kit

Builds 3D models of row houses from a table, one row per house, and draws them in Unreal Engine as a batch.

- `houses-first.csv`, `houses-second.csv`, `houses-union.csv`, `houses-more.csv`: one row per house. Each field has a value, its lowest and highest likely value, its source and a grade. `_proof` = y only when the source shows that part in the year itself.
- `build.py`: table to one model file per house, with checks. A house whose shape is impossible is not built, and the reason is written down.
- `plain.py`: gives a plain cornice, marked as a guess, to houses whose photo shows one from after 1854.
- `labels.py`: what each picture may claim. Most parts are read from much later photos and records, so every label lists what is not proven for the year shown.
- `render.py`: free pictures with Blender. `unreal/batch.py`: the same view in Unreal.
- `go.ps1`, `go.py`: one start line for a whole session on a rented Windows computer, with its own shutdown deadline.
- `tests/`: practice runs with a pretend Unreal.

These are estimates of how houses looked, not records of them.

Needs Python 3.13 with `bpy` 5.3.1 and Pillow. Surface pictures in `tex/` are made from CC0 pictures (Poly Haven and our own). House outlines come from the Perris atlas footprints (New York Public Library, CC0).
- Light test: `light-table.py` writes its three houses, session `s4` draws them with the six settings in `unreal/batch.py` (`LIGHT`), `light.py` compares the pictures with the free ones on the fixed spots of `light-patches.json`. `tests/practice_light.py` and `tests/light_check.py` are its practice runs.
- Curved fronts: `bow_start`, `bow_end` and `bow_out` say where along the front the curve starts and ends and how far it stands out. `sill_bands` names the floors with a thin stone course under the windows.
- `habits.py`: shutters of true width, some of them closed (a guess), and a rain pipe down the front. `copies.py`: a house known only from maps borrows the whole front of a measured house with the same floors and nearly the same width; its label says so.
- The 250: `houses-250.csv`, drawn in sessions `s5` and `s6`. `idcheck.py` checks that each picture shows its own house, `freeze.py` keeps one list of fingerprints, `calibrate.py` shows where the limits come from. `tests/practice_long.py` and `tests/practice_check.py` are the practice runs.
- Worn look: `grime.py` makes one worn picture per surface, the muddy road and the rain streaks, once per session; `KIT_WEAR=0` gives the clean look. How worn is a choice, not a record.
- The whole square: session `u1`, `square.py` and `unreal/square_batch.py`. The square itself is packed by `../square-unreal/pack.py`, is private, and comes from Vagon Files; its fingerprint is in `square-pack.txt`. Practice: `tests/practice_square.py`.
