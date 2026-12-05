"""Build the Shaochuantou footpaths, terrain cell runs and boundary rails from OSM and the MOI DTM."""
import argparse
import json
import math
from pathlib import Path

import numpy as np
import shapely
from shapely.affinity import rotate, translate
from shapely.geometry import LineString, Point, Polygon, box
from shapely.ops import linemerge, unary_union

from build_campus_structure import project

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'src/world/shaochuan.ts'
GROUND = [-100, 700, 292, 1004]
# Centreline widths in metres. Shoulders on both sides of the pavement remain walkable.
WIDTH = {'residential': 6, 'service': 4, 'track': 3, 'footway': 2, 'steps': 2,
         'pedestrian': 2.2}
WAYS = {
    34048658, 35164847, 263949130, 81160515, 81160497, 1070300185,
    1332606340, 1423516561, 232769138, 384146421, 384146423, 239205293,
    775991463, 312174532, 61229239, 93584691, 81160507, 81160509,
    1175357668, 1074155610, 775991460, 775991466, 775991477, 775991478,
    775991479, 775991480, 775991487, 775991488, 775991489, 775991490,
    775991491, *range(1070300180, 1070300190)
}
# Short connections inside the garden, between model and mapped pavement, or at
# an unmapped footpath junction. These are schematic and never treated as OSM steps.
GARDEN = [(36.54, 857.46), (39.1, 860.3), (46.22, 863.36)]
LINKS = {
    'garden': GARDEN,
    'historic-trail': [GARDEN[-1], (45.1, 866.9), (50.5, 874.0), (52.69, 883.2)],
    'east-footpath': [(118.586, 795.624), (118.2, 799.0), (110, 808.2), (104.201, 817.418)],
    'office-gate': [(105.12, 982.37), (106.8, 989.1)],
}
# The OSM pedestrian feature near the residence is an AREA, whose centreline we
# derive from the midpoint of its opposite edges. The north approach joins the track.
def rounded(coords):
    return [[round(x, 3), round(z, 3)] for x, z in coords]


def read(path):
    return json.loads((ROOT / path).read_text())


def parts(g, kind):
    if g.is_empty:
        return []
    if g.geom_type == kind:
        return [g]
    return [part for group in getattr(g, 'geoms', []) for part in parts(group, kind)]


def load_roads():
    ways = {}
    for w in read('data/sources/osm/osm-nsysu.json')['elements']:
        if w['id'] in WAYS or w['id'] == 81160521:
            ways[w['id']] = (w['tags'], rounded(project(p['lat'], p['lon']) for p in w['geometry']))
    assert WAYS <= ways.keys()
    bridge = ways.pop(81160521)[1][1:3]
    for w in read('data/sources/osm/shaochuan-ways.json')['ways']:
        ways[w['id']] = (w['tags'], rounded(project(*p) for p in w['latLon']))
    return ways, bridge


def plaza_path(points):
    # Walk along the west wing, inside the mapped pedestrian plaza.
    midpoint = [(points[5][axis]+points[6][axis])/2 for axis in (0, 1)]
    return [points[2], points[4], midpoint, points[6]]


def campus_approach(ways=None):
    """POI graph branch from the existing Lianhai Road node to the model stair foot."""
    if ways is None:
        ways, _ = load_roads()
    road = ways[312174532][1]
    end = next(i+1 for i,p in enumerate(road) if p[1] < 695)
    track = ways[61229239][1]
    plaza = plaza_path(ways[205060858][1])
    return rounded([*reversed(road[:end]), *track[1:], *plaza[1:-1], *GARDEN])


def make_terrain_masks():
    meta = read('public/data/terrain/terrain.json')
    x0, z0 = meta['origin']
    c = int(meta['cell'])
    heights = np.fromfile(ROOT / 'public/data/terrain/terrain.bin', '<f4').reshape(meta['rows'], meta['cols'])
    assert x0 <= GROUND[0]-c and GROUND[2]+c <= x0+(meta['cols']-1)*c
    assert z0 <= GROUND[1]-c and GROUND[3]+c <= z0+(meta['rows']-1)*c, 'extend the DTM with tools/build_terrain.py first'
    wet, steep = [], []
    limit = math.tan(math.radians(35)) * c
    # One extra cell distinguishes a real coast or cliff at the frame from
    # a cut across flat dry land, where a low stone boundary is sufficient.
    for z in range(GROUND[1]-c, GROUND[3]+c, c):
        j = (z-z0)//c
        for x in range(GROUND[0]-c, GROUND[2]+c, c):
            i = (x-x0)//c
            a, b = heights[j, i:i+2]
            d, e = heights[j+1, i:i+2]
            # Same diagonal and planar slope as Terrain.surfaceAt. Treat a coastal
            # triangle touching a seabed vertex conservatively as water.
            for h, dx, dz, points in [
                ((a,b,d), b-a, d-a, [(x,z),(x+c,z),(x,z+c)]),
                ((b,d,e), e-d, e-b, [(x+c,z),(x,z+c),(x+c,z+c)])]:
                if min(h) <= meta['seaLevel']:
                    wet.append(Polygon(points))
                elif math.hypot(dx, dz) > limit:
                    steep.append(Polygon(points))
    return unary_union(wet), unary_union(steep), c


def consulate_solids():
    """Closed interiors and arcade piers. Walkable decks and steps stay in the pocket."""
    directory = 'public/models/landmarks'
    placements = read(f'{directory}/placements.json')
    footprints = []
    for model in ('hamasen-consulate-residence', 'hamasen-consulate-office'):
        placement = placements[model]
        pieces = []
        for b in read(f'{directory}/{model}.collision.json')['boxes']:
            if b['walkable']:
                continue
            x, _, z = b['center']
            w, _, d = b['size']
            footprint = box(-w/2, -d/2, w/2, d/2)
            # Positive Three.js Ry is clockwise on an X/Z plan.
            local = rotate(footprint, -b['yaw'], origin=(0, 0), use_radians=True)
            pieces.append(translate(local, x, z))
        model_solid = shapely.union_all(pieces, grid_size=1e-6)
        rotated = rotate(model_solid, -placement['yaw'], origin=(0, 0), use_radians=True)
        footprints.append(translate(rotated, *placement['centroid']))
    return unary_union(footprints)


def lines(g):
    lines = parts(g, 'LineString')
    if not lines:
        return []
    return parts(linemerge(lines), 'LineString')


def cell_runs(region, cell):
    xs = np.arange(GROUND[0], GROUND[2], cell)
    zs = np.arange(GROUND[1], GROUND[3], cell)
    x,z = np.meshgrid(xs,zs)
    cells = shapely.box(x,z,x+cell,z+cell)
    hit = shapely.intersects(region,cells)
    # A touched point/edge alone does not require an entire extra 4 m cell.
    hit[hit] = shapely.area(shapely.intersection(region,cells[hit])) > 1e-8
    runs = []
    for row, z in zip(hit,zs):
        starts, ends = np.flatnonzero(np.diff(np.r_[False,row,False])).reshape(-1,2).T
        runs.extend([int(z), int(xs[0]+start*cell), int(xs[0]+end*cell)] for start,end in zip(starts, ends))
    return runs


def build():
    ways, bridge = load_roads()
    ctx = read('public/data/walkthrough/campus-structure.json')['context']
    clip = box(*GROUND)
    wet, steep, cell = make_terrain_masks()
    harbor = Polygon(ctx['hamasen']['ferryHarbor'])
    footprints = [Polygon(b['polygon']).buffer(0) for b in ctx['landmarks']+ctx['background']
                  if len(b['polygon']) >= 3]
    solid = unary_union([consulate_solids(), *(g for g in footprints if g.intersects(clip))])
    stair_areas, roads = [], []
    for way, (tags, points) in [*sorted(ways.items()), *((key, ({'highway':'footway'}, p)) for key,p in LINKS.items())]:
        kind = tags['highway']
        width = WIDTH[kind]
        if way == 205060858:
            points = plaza_path(points)
        path = LineString(points)
        for part in parts(path.intersection(clip),'LineString'):
            roads.append(dict(id=f'shaochuan-{way}',kind=kind,width=width,name=tags.get('name'),points=rounded(part.coords)))
        if kind == 'steps':
            stair_areas.append(path.buffer(width/2 + 1.6, quad_segs=3))
    # All dry, moderate slopes are walkable. Only mapped steps may cross steep
    # faces; they never override water or building collisions.
    hazards = shapely.set_precision(unary_union([wet, harbor, steep.difference(unary_union(stair_areas))]), .001)
    dry_land = shapely.difference(clip, hazards, grid_size=.001)
    candidate = shapely.difference(dry_land, solid, grid_size=.001)
    # Keep the component reached from the ferry bridge via Shaochuan Street.
    entry = Point(275.6, 701)
    region = next(p for p in parts(candidate, 'Polygon') if p.covers(entry))
    assert all(region.covers(Point(x,z)) for x,z in [GARDEN[-1],(48.02,859.68),(87,973),(135,813),(74,772)]), 'route disconnected'
    # The campus DTM continues across the north seam. The GLBs already show
    # and block their own interiors and piers, so fence only the terrain edge.
    north = LineString([(GROUND[0],GROUND[1]),(GROUND[2],GROUND[1])])
    seal = region.boundary.intersection(dry_land.boundary).difference(north)
    edge_fence = seal.intersection(clip.boundary).difference(hazards)
    rails = seal.difference(edge_fence)
    runs = cell_runs(region,cell)
    campus = campus_approach(ways)
    encode=lambda value: json.dumps(value, separators=(',',':'), ensure_ascii=False)
    def coords(g):
        return rounded(g.coords)
    rings = [[coords(region.exterior), *[coords(h) for h in region.interiors]]]
    result = [
        ('SHAOCHUAN_GROUND','[number,number,number,number]',GROUND),
        ('SHAOCHUAN_POCKET','Point2[][][]',rings),
        ('SHAOCHUAN_SEAL','Point2[][]',[coords(g) for g in lines(seal)]),
        ('SHAOCHUAN_RAILS','Point2[][]',[coords(g) for g in lines(rails)]),
        ('SHAOCHUAN_EDGE_FENCE','Point2[][]',[coords(g) for g in lines(edge_fence)]),
        ('SHAOCHUAN_CELLS','[number,number,number][]',runs),
        ('SHAOCHUAN_ROADS','ContextRoad[]',roads),
        ('SHAOCHUAN_BRIDGE','[Point2,Point2]',bridge),
        ('SHAOCHUAN_CAMPUS_APPROACH','Point2[]',rounded(campus)),
    ]
    print(f'pocket {region.area:.2f} m2; seal {seal.length:.2f} m; rails {rails.length:.2f} m; '
          f'dry frame {edge_fence.length:.2f} m; {sum((end-start)//cell for _,start,end in runs)} DTM cells; {len(roads)} roads')
    return ('// Generated by tools/hamasen_shaochuan.py from OSM and the MOI terrain. Coordinates are world metres.\n'
            "import type { ContextRoad, Point2 } from '../walk-types';\n\n" +
            ''.join(f'export const {key}: {typ} = {encode(value)};\n' for key,typ,value in result))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check',action='store_true')
    args = parser.parse_args()
    output = build()
    if args.check:
        if not OUT.exists() or OUT.read_text() != output:
            raise SystemExit(f'{OUT.relative_to(ROOT)} is stale; run python3 -B tools/hamasen_shaochuan.py')
    else:
        OUT.write_text(output)
