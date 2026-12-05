"""Generate src/world/ferry-front.ts: the walkable pocket of 濱海一路 in front of 鼓山輪渡站 and the southern seal.

濱海一路 in front of the ferry runs south of PLAY_BOUNDS (z = 744). The seal follows the south edge of every
Hamasen street ribbon (kerb + sidewalk, widened 1.5 m to meet building faces) from the ferry hall east to x 796,
and marks the stretches that face open ground: those carry a visible railing, the rest hide against walls.

Usage: python3 -B tools/hamasen_ferry_seal.py [--check]
"""
import json
import sys
from pathlib import Path
from shapely.geometry import LineString, Polygon, box, Point
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'src/world/ferry-front.ts'
s = json.loads((ROOT / 'public/data/walkthrough/campus-structure.json').read_text())
roads = {r['id']: r for r in s['context']['roads']}
EDGE = 743.82  # current seal line (PLAY_BOUNDS[3] - .18)


def ribbon(r):
    """Kerb + sidewalk footprint from the per-vertex widthProfile (left = +normal side)."""
    pts, prof = r['points'], r['widthProfile']
    left, right = [], []
    for (x, z), w in zip(pts, prof):
        nx, nz = w['normal']
        l = w['kerbM']['left'] + w['sidewalkM']['left']
        rr = w['kerbM']['right'] + w['sidewalkM']['right']
        left.append((x + nx * l, z + nz * l)); right.append((x - nx * rr, z - nz * rr))
    return Polygon(left + right[::-1]).buffer(0)


band = box(340, EDGE, 800, 760)
ribbons = {k: ribbon(r) for k, r in roads.items() if r.get('district') == 'hamasen' and r.get('widthProfile') and not r.get('tunnel')}
crossing = {k: g for k, g in ribbons.items() if g.intersection(band).area > .5}
print('street ribbons reaching south of the seal:', {k: round(g.intersection(band).area, 1) for k, g in crossing.items()})
street = unary_union(list(crossing.values()))
hall_east = 364.95
forecourt = box(hall_east, EDGE, 374.5, 758.0)  # between the ferry hall's east face and 濱海二路
x1 = max(g.bounds[2] for g in crossing.values())
area = box(hall_east, EDGE, x1, 760)
buildings = [Polygon(b['polygon']) for b in s['context']['background'] + s['context']['landmarks'] if len(b['polygon']) >= 3]
# The ferry hall model (tools/hamasen_landmarks.py: west 357.39, east 364.59, north 712.57, south 752.54) is longer than its clipped OSM block.
solid = unary_union([b for b in buildings if b.intersects(box(340, 735, 820, 790))] + [box(357.39, 712.57, 364.59, 752.54)])
# Straight join along the old seal line, so no sliver is left against the clipped district blocks.
join = box(hall_east, EDGE, x1, EDGE + 1.6).difference(solid.buffer(.05))
# Widen by 1.5 m so the seal meets a building face instead of stopping walkers just short of it.
pocket = unary_union([street.intersection(area), forecourt, join]).buffer(1.5).intersection(area).difference(solid.buffer(.05))
pocket = max(getattr(pocket, 'geoms', [pocket]), key=lambda g: g.area)
# Closing removes the spikes left where ribbons end; then drop sub-decimetre vertices.
pocket = pocket.buffer(.6).buffer(-.6).intersection(area).difference(solid.buffer(.05))
pocket = max(getattr(pocket, 'geoms', [pocket]), key=lambda g: g.area).simplify(.12)
print('pocket area', round(pocket.area, 1), 'bounds', [round(v, 2) for v in pocket.bounds])
print('pocket overlaps buildings m2', round(pocket.intersection(solid).area, 2))
ring = list(pocket.exterior.coords)
# Seal = the ring without its northern edge on the old seal line, then the old line on east to x 796.
# Each stretch is cut into ~1 m pieces: within .6 m of a building it hides against the wall, otherwise it needs a visible railing.
start = next(i for i, (a_, b_) in enumerate(zip(ring, ring[1:])) if abs(a_[0] - hall_east) < .02 and abs(a_[1] - EDGE) < .02 and b_[1] > EDGE + .1)
ring = ring[start:-1] + ring[:start + 1]
# The south side runs east from the hall to the eastmost vertex; the rest of the ring is the north edge on the old line.
east = max(range(len(ring)), key=lambda i: (ring[i][0], ring[i][1]))
path = ring[:east + 1]
east_end = path[-1]
path = [(346.0, EDGE)] + path + ([(east_end[0], EDGE)] if east_end[1] > EDGE + .01 else []) + [(796.0, EDGE)]
pieces = []
for a_, b_ in zip(path, path[1:]):
    seg = LineString([a_, b_]); n = max(1, int(seg.length // 1.0))
    for k in range(n):
        p0, p1 = seg.interpolate(k / n, normalized=True), seg.interpolate((k + 1) / n, normalized=True)
        open_ = solid.distance(Point((p0.x + p1.x) / 2, (p0.y + p1.y) / 2)) > .6
        if pieces and pieces[-1][2] == open_ and pieces[-1][1] == (p0.x, p0.y) and k > 0:
            pieces[-1] = (pieces[-1][0], (p1.x, p1.y), open_)
        else:
            pieces.append(((p0.x, p0.y), (p1.x, p1.y), open_))
print('seal path', [[round(x, 2), round(z, 2)] for x, z in path])
print('open railing length', round(sum(LineString([a_, b_]).length for a_, b_, o in pieces if o), 1), 'm of', round(LineString(path).length, 1))
for a_, b_, o in pieces:
    if o: print('rail', [round(v, 2) for v in a_], [round(v, 2) for v in b_])
r2 = lambda p: f'[{p[0]:.2f},{p[1]:.2f}]'
text = (
    '// Generated by tools/hamasen_ferry_seal.py from public/data/walkthrough/campus-structure.json; do not edit.\n'
    '/** 濱海一路 in front of 鼓山輪渡站 lies south of PLAY_BOUNDS (z 744). Collision ground covers this terrain-grid box, from the ferry hall'"'"'s east wall (the hall and quay west of it stay unfloored). */\n'
    'export const FERRY_FRONT_GROUND: [number, number, number, number] = [364, 744, 552, 764];\n'
    '/** The walkable pocket south of z 744 (x, z), for tests and diagnostics. */\n'
    f'export const FERRY_FRONT_POCKET: [number, number][] = [{",".join(r2(p) for p in pocket.exterior.coords)}];\n'
    '/** The southern seal from the ferry quay to x 796: south edge of the street ribbons, then the old z 743.82 line. */\n'
    f'export const SOUTH_SEAL: [number, number][] = [{",".join(r2(p) for p in path)}];\n'
    '/** Stretches of SOUTH_SEAL facing open ground (more than .6 m from any building): these carry a visible railing. */\n'
    f'export const SOUTH_SEAL_RAILS: [[number, number], [number, number]][] = [{",".join(f"[{r2(a_)},{r2(b_)}]" for a_, b_, o in pieces if o)}];\n')
if '--check' in sys.argv:
    if OUT.read_text() != text:
        sys.exit(f'{OUT.relative_to(ROOT)} is stale; run python3 -B tools/hamasen_ferry_seal.py')
    print('ferry-front.ts up to date')
else:
    OUT.write_text(text)
    print('wrote', OUT.relative_to(ROOT))
