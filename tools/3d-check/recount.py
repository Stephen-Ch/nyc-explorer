# Independent recount for plan 69 P1. Rule: average of the outer ring's vertices,
# closing vertex excluded, bounds inclusive: S 40.7335 N 40.7375 W -73.9935 E -73.9875.
import json, sys
src = json.load(open(sys.argv[1])); clip = json.load(open(sys.argv[2]))
want = set()
for f in src['features']:
    g = f.get('geometry')
    if not g: continue
    ring = g['coordinates'][0]
    if ring[0] == ring[-1]: ring = ring[:-1]
    x = sum(p[0] for p in ring) / len(ring); y = sum(p[1] for p in ring) / len(ring)
    if 40.7335 <= y <= 40.7375 and -73.9935 <= x <= -73.9875: want.add(f['properties']['id'])
got = [f['properties']['id'] for f in clip['features']]
print(len(want), len(got), len(set(got)) == len(got), set(got) == want)
