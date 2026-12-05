"""Project the frozen, directed OSM road alignments for the Hamasen bus stops."""
from __future__ import annotations

import hashlib
import json
import math
from functools import lru_cache
from pathlib import Path

from shapely.geometry import LineString, Point
from shapely.ops import unary_union

from build_campus_structure import project

ROOT = Path(__file__).resolve().parents[1]
SNAPSHOT = ROOT / 'data/sources/osm/osm-hamasen-bus.json'
DIRECTIONS = ('gateToTerminal', 'terminalToGate')
NO_ACCESS = {'no', 'private'}
FORWARD = {'yes', '1', 'true'}


@lru_cache(maxsize=1)
def _load() -> tuple[dict, dict[int, tuple[float, float]], str]:
    raw = SNAPSHOT.read_bytes()
    data = json.loads(raw)
    points = {int(node): project(*coordinates) for node, coordinates in data['nodes'].items()}
    return data, points, hashlib.sha256(raw).hexdigest()


def _berth(way_nodes: list[int], points: dict[int, tuple[float, float]], stop: tuple[float, float]):
    """Measure from the mapped curb node to its nearest point on the road."""
    candidates = []
    for i, (a, b) in enumerate(zip(way_nodes, way_nodes[1:]), start=1):
        ax, az = points[a]
        bx, bz = points[b]
        dx, dz = bx - ax, bz - az
        if dx == dz == 0:
            continue
        along = ((stop[0] - ax) * dx + (stop[1] - az) * dz) / (dx * dx + dz * dz)
        fraction = max(0.0, min(1.0, along))
        projected = ax + fraction * dx, az + fraction * dz
        candidates.append((math.dist(stop, projected), i, projected))
    _, index, projected = min(candidates)
    return index, projected


def terminal_layout(terminal, mapped, segments, solid):
    """Select one emitted OSM part. The graph retains a node on its centreline."""
    ref = Point(mapped)
    candidates = [(r, line) for r, _, line in segments]
    if not candidates:
        raise ValueError(f'{terminal}: missing mapped bus road')
    road, line = min(candidates, key=lambda pair: (pair[1].distance(ref), pair[0]['id']))
    along = line.project(ref)
    if line.distance(ref) > 15:
        raise ValueError(f'{terminal}: mapped stop is too far from its road')
    axis = line.interpolate(along)
    if not road.get('kerbM'):
        return road['id'], axis, mapped, {}

    from hamasen_corridors import road_surface, widths_at
    # At a width split the other piece's end cap is artificial. Use the union
    # when measuring distance to the actual edge of the carriageway.
    surfaces = [road_surface(r, sidewalk=False) if r.get('kerbM') else
                ls.buffer(r['width']/2, cap_style='flat', join_style='mitre') for r, ls in candidates]
    pavement = unary_union(surfaces)

    def section(station):
        centre = line.interpolate(station)
        a = line.interpolate(max(0, station-.15))
        b = line.interpolate(min(line.length, station+.15))
        length = a.distance(b)
        left = ((b.y-a.y)/length, (a.x-b.x)/length)
        side = 'left' if (ref.x-centre.x)*left[0]+(ref.y-centre.y)*left[1] >= 0 else 'right'
        nx, nz = left if side == 'left' else (-left[0], -left[1])
        kerbs, walks = widths_at(road, centre)
        return centre, nx, nz, kerbs[side], walks[side]

    def accessible(p):
        return .31 <= pavement.distance(p) <= 2.49 and not solid.intersects(p)

    for delta in (0, 1, -1, 2, -2, 3.5, -3.5):
        station = along+delta
        if not 0 <= station <= line.length:
            continue
        axis, nx, nz, kerb, walk = section(station)
        def offset(distance):
            return Point(axis.x+nx*distance, axis.y+nz*distance)
        preferred = max(.36, min(1., walk/2))
        options = ([ref] if delta == 0 and line.distance(ref) <= kerb+max(.36, walk) else [])
        options += [offset(kerb+gap) for gap in (preferred, .4, .65, 1., 1.5, 2.)]
        sign = next((p for p in options if accessible(p)), None)
        if sign is None:
            continue
        # Leave the 2.5 m bus inside the kerb through its pull-in. The
        # boarding point must also stay at least half a bus width + 1 m away.
        inset = max(1.75, 2.35 - pavement.distance(sign))
        berth = offset(max(0., kerb-inset))
        alight = []
        for step in (-1.8, 1.8):
            if 0 <= station+step <= line.length:
                q, qx, qz, k, sw = section(station+step)
                dist = k + max(.36, min(1., sw/2))
                landing = Point(q.x+qx*dist, q.y+qz*dist)
                if accessible(landing):
                    alight.append([round(landing.x, 3), round(landing.y, 3)])
        sign_xz = [round(sign.x, 3), round(sign.y, 3)]
        return road['id'], axis, sign_xz, {
            'roadId':road['id'], 'berthXZ':[round(berth.x, 3), round(berth.y, 3)],
            'alightingXZ':alight+[sign_xz],
        }
    raise ValueError(f'{terminal}: no unobstructed waiting point 0.3–2.5 m outside the measured kerb')


def curb_approach(path, shift, *, arriving):
    """Ease between the OSM axis and the berth with zero end slope and curvature."""
    if not shift:
        return path
    coords = path[::-1] if arriving else path
    line = LineString(coords)
    distances = {0., line.length}
    total = 0.
    for a,b in zip(coords, coords[1:]):
        total += math.dist(a,b)
        distances.add(total)
    distances.update(float(s) for s in range(1,33) if s < line.length)
    adjusted = []
    for s in sorted(distances):
        p = line.interpolate(s)
        t = min(1., s/32.)
        weight = 1 - t**3*(10-15*t+6*t*t)
        q = [round(p.x + shift[0]*weight,3), round(p.y + shift[1]*weight,3)]
        if not adjusted or q != adjusted[-1]:
            adjusted.append(q)
    return adjusted[::-1] if arriving else adjusted


def _alignment(data, terminal, direction, points, berth_index):
    gate = data['gateNode']
    current, destination = (gate, 'berth') if direction == 'gateToTerminal' else ('berth', gate)
    path, edge_ways = [], []
    for way_id, start, end in terminal[direction]:
        if start != current:
            raise ValueError(f'OSM way {way_id} does not connect at node {current}')
        way = data['ways'][str(way_id)]
        road_nodes = list(way['nodes'])
        if way_id == terminal['roadWay']:
            road_nodes.insert(berth_index, 'berth')
        first, last = road_nodes.index(start), road_nodes.index(end)
        step = 1 if first < last else -1
        tags = way['tags']
        oneway = tags.get('oneway')
        if (any(tags.get(key) in NO_ACCESS for key in ('access', 'vehicle', 'motor_vehicle', 'motorcar', 'bus'))
                or (step == -1 and oneway in FORWARD)
                or (step == 1 and oneway == '-1')):
            raise ValueError(f'OSM way {way_id} cannot be driven from {start} to {end}')
        segment = [points[road_nodes[i]] for i in range(first, last + step, step)]
        path.extend(segment[1:] if path else segment)
        edge_ways.extend([way_id] * (len(segment)-1))
        current = end
    if current != destination:
        raise ValueError(f'{direction} ended at {current}, expected {destination}')
    return path, edge_ways


@lru_cache(maxsize=2)
def _routes(terminal_id, axis=None):
    data, nodes, _ = _load()
    terminal = data['terminals'][terminal_id]
    stop_road = data['ways'][str(terminal['roadWay'])]['nodes']
    index, projected = _berth(stop_road, nodes, axis if axis is not None else nodes[terminal['stopNode']])
    points = {**nodes, 'berth': projected}
    return tuple(_alignment(data, terminal, direction, points, index) for direction in DIRECTIONS)


def alignments(terminal_id: str, axis=None) -> tuple[list[list[float]], list[list[float]]]:
    """Return world XZ paths from gate-out to berth and from berth to gate-in."""
    outbound, inbound = _routes(terminal_id, tuple(axis) if axis is not None else None)
    return [[round(x, 3), round(z, 3)] for x, z in outbound[0]], [[round(x, 3), round(z, 3)] for x, z in inbound[0]]


def provenance(terminal_id: str, axis=None) -> dict:
    """Describe the frozen extracts and the measured length of each directed path."""
    data, _, digest = _load()
    terminal = data['terminals'][terminal_id]
    paths = _routes(terminal_id, tuple(axis) if axis is not None else None)
    return {
        'file': str(SNAPSHOT.relative_to(ROOT)),
        'sha256': digest,
        'license': data['license'],
        'licenseUrl': data['licenseUrl'],
        'extracts': list(data['sources'].values()),
        'gateOsmNodeId': data['gateNode'],
        'terminalOsmNodeId': terminal['stopNode'],
        'terminalRoadWayId': terminal['roadWay'],
        'directions': {
            direction: {
                'osmWayIds': [way for way, _, _ in terminal[direction]],
                'lengthM': round(sum(math.dist(a, b) for a, b in zip(path, path[1:])), 1),
            }
            for direction, (path, _) in zip(DIRECTIONS, paths)
        },
    }

def measured_sections(roads):
    """Index actual carriageway midpoint offsets at the emitted cross sections."""
    indexed = {}
    for r in roads:
        if not r.get('kerbM') or r.get('tunnel') or r.get('bridge'):
            continue
        points = r['points']
        profile = r.get('widthProfile')
        for i, (a, b) in enumerate(zip(points,points[1:])):
            length = math.dist(a,b)
            if length < 1.e-6:
                continue
            left = ((b[1]-a[1])/length, (a[0]-b[0])/length)
            offsets = []
            for j in (i,i+1):
                section = profile[j] if profile else r
                kerbs = section['kerbM']
                half_difference = (kerbs['left']-kerbs['right'])/2
                offsets.append(tuple(n*half_difference for n in section.get('normal',left)))
            prefer = (not (r.get('district')=='hamasen' and not r.get('visualOnly')), r['id'])
            indexed.setdefault(r['osmId'], []).append((a,b,*offsets,prefer))
    return indexed


def _lerp(a, b, f):
    return tuple(x+(y-x)*f for x,y in zip(a,b))


def _subsections(a, b, candidates):
    """Intersect one directed raw OSM edge with the survey on that exact way."""
    length = math.dist(a,b)
    if length < 1.e-6:
        return
    tx,tz = (b[0]-a[0])/length,(b[1]-a[1])/length
    def station(p):
        return (p[0]-a[0])*tx + (p[1]-a[1])*tz
    def lateral(p):
        return (p[0]-a[0])*tz - (p[1]-a[1])*tx
    spans = []
    cuts = {0.,length}
    for p,q,offset_p,offset_q,priority in candidates:
        # Both extracts use the same OSM geometry. The game rounds source
        # vertices to centimetres. Ignore a nearby bend on the same way.
        if max(abs(lateral(p)),abs(lateral(q))) > .10:
            continue
        start,end = station(p),station(q)
        if end < start:
            start,end,offset_p,offset_q = end,start,offset_q,offset_p
        lo,hi = max(0.,start), min(length,end)
        if hi-lo < .025:
            continue
        lo = 0. if lo < .025 else lo
        hi = length if length-hi < .025 else hi
        cuts.update((lo,hi))
        spans.append((lo,hi,start,end,offset_p,offset_q,priority))
    ordered = sorted(cuts)
    for lo,hi in zip(ordered,ordered[1:]):
        mid = (lo+hi)/2
        options = [s for s in spans if s[0] <= mid <= s[1]]
        offsets = ((0.,0.),(0.,0.))
        source_id = None
        if options:
            _,_,start,end,p,q,priority = min(options,key=lambda span:span[-1])
            offsets = tuple(_lerp(p,q,min(1.,max(0.,(s-start)/(end-start)))) for s in (lo,hi))
            source_id = priority[1]
        yield _lerp(a,b,lo/length), _lerp(a,b,hi/length), *offsets, source_id


def pavement_alignment(terminal_id, direction, axis, sections):
    """Follow measured left/right kerbs, joining distinct street axes through junctions."""
    path, way_ids = _routes(terminal_id, tuple(axis) if axis is not None else None)[DIRECTIONS.index(direction)]
    edges = []
    used = set()
    seams = []
    station = 0.
    for a,b,way in zip(path,path[1:],way_ids):
        for p,q,start,end,road_id in _subsections(a,b,sections.get(way,())):
            if road_id is not None:
                used.add(road_id)
            if edges and math.dist(edges[-1][5],start) > .01:
                # Different street axes can meet at a turn. Blend their two
                # displacements on both approaches without introducing a jump.
                previous = edges[-1][5]
                seams.append((station, ((start[0]-previous[0])/2,(start[1]-previous[1])/2)))
            finish = station + math.dist(p,q)
            edges.append((station,finish,p,q,start,end))
            station = finish
    if not used:
        return None, []
    joins = {s+offset for s,_ in seams for offset in (-6.,-3.,0.,3.,6.)}
    out = []
    for lo,hi,p,q,start,end in edges:
        for at in sorted({lo,hi,*(s for s in joins if lo<s<hi)}):
            fraction = (at-lo)/(hi-lo)
            centre = _lerp(p,q,fraction)
            dx,dz = _lerp(start,end,fraction)
            for seam,(sx,sz) in seams:
                distance = abs(at-seam)
                if distance >= 6:
                    continue
                t = 1-distance/6
                weight = t*t*(3-2*t) * (1 if hi <= seam else -1)
                dx += weight*sx
                dz += weight*sz
            xy = [round(centre[0]+dx,3),round(centre[1]+dz,3)]
            if not out or xy != out[-1]:
                out.append(xy)
    return out, sorted(used)
