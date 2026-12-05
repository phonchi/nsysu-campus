"""Generate reviewed Hamasen houses and preserve walking access and shared walls."""
import json
import math

from shapely import affinity
from shapely.geometry import LineString, Point, Polygon
from shapely.geometry.polygon import orient
from shapely.ops import unary_union
from shapely.strtree import STRtree


SHOP_STREETS = {'臨海二路', '鼓山一路', '麗雄街', '鼓元街', '鼓波街', '濱海一路', '濱海二路', '哨船街', '登山街', '延平街'}
RESIDENT_CLEARANCE = .65
GRAPH_CLEARANCE = 1.05


def resident_paths(source):
    residents = source['residents']
    for resident in residents['talkable']:
        for entry in resident['schedule'].values():
            yield resident['id'], Point(entry['at'])
    for resident in residents['ambient']:
        yield resident['id'], LineString(resident['route'])


def landmark_polygons(root, *, margin=.45, walking=False, include_pads=True):
    folder = root/'public/models/landmarks'
    placements = json.loads((folder/'placements.json').read_text())
    for name, placement in placements.items():
        if not name.startswith('hamasen-'):
            continue
        x, z = placement['centroid']
        sine, cosine = math.sin(placement['yaw']), math.cos(placement['yaw'])
        def world(u, v):
            return x+u*cosine+v*sine, z-u*sine+v*cosine
        for item in json.loads((folder/f'{name}.collision.json').read_text())['boxes']:
            u, y, v = item['center']
            w, h, d = item['size']
            if walking and (y+h/2 < .20 or y-h/2 > 1.74):
                continue
            s, c = math.sin(item['yaw']), math.cos(item['yaw'])
            yield Polygon([world(u+a*c+b*s, v-a*s+b*c)
                           for a,b in [(-w/2,-d/2),(w/2,-d/2),(w/2,d/2),(-w/2,d/2)]]).buffer(margin)
        if include_pads and not walking and placement.get('levelPad'):
            yield Polygon([world(*point) for point in placement['levelPad']])


def reviewed_footprint(model_id, polygon, verdict, pinned, exclusions, reserve, set_back, report, *, house=False):
    """Return the surviving shell of one reviewed ID, recording losses on the input footprint."""
    if verdict not in {'keep', 'move'} or not polygon.is_valid or polygon.area <= 0:
        raise ValueError(f'{model_id}: invalid reviewed footprint or verdict {verdict!r}')
    overlap = polygon.intersection(exclusions).area
    before = polygon.area
    if overlap > .2 * before:
        if pinned or (house and verdict == 'keep'):
            raise ValueError(f'{model_id}: exclusion covers {overlap:.2f} m² ({overlap/before:.1%}); revisit the review')
        report['omitted'][model_id] = {'reason': 'exclusion-over-20pct', 'beforeM2': before, 'afterM2': 0}
        return None

    # Use one difference so that the 14 m² fragment test sees the combined cut.
    obstacles = reserve.union(exclusions.intersection(polygon)) if overlap else reserve
    piece = max(set_back(polygon, obstacles), key=lambda p: p.area, default=None)
    if house and piece is not None and piece.area >= 14 and not piece.equals(polygon):
        piece = retain_street_front(piece, polygon)
    if house and piece is not None and piece.area < 14:
        piece = None
    after = piece.area if piece is not None else 0.0
    if pinned:
        loss = before if piece is None else polygon.difference(piece).area
        if piece is None or loss > 2 or loss > .05*before:
            raise ValueError(f'{model_id}: pinned footprint lost {loss:.3f} m² ({loss/before:.2%})')
    if piece is None or abs(before-after) > 1.e-6:
        reason = 'exclusion' if overlap else 'setback'
        if piece is None:
            reason += '-no-viable-piece'
        report['omitted' if piece is None else 'clipped'][model_id] = {
            'reason': reason, 'beforeM2': round(before, 4), 'afterM2': round(after, 4)}
    return piece


def house_ring(piece, original, *, long_front=False):
    """Restore the reviewed street-facing edge after GEOS splits or rotates a ring."""
    ring = list(orient(piece, sign=1 if Polygon(original).exterior.is_ccw else -1).exterior.coords)[:-1]
    first, second = original[:2]
    reference = LineString([first, second])
    vx, vz = second[0]-first[0], second[1]-first[1]
    def front_distance(i):
        a, b = ring[i], ring[(i+1) % len(ring)]
        edge = LineString([a, b])
        cosine = ((b[0]-a[0])*vx + (b[1]-a[1])*vz)/(edge.length*reference.length)
        # A clipped wing can retain several collinear pieces of its long gallery.
        if long_front:
            return -cosine * edge.length
        return (cosine < .65, edge.length < 2.99,
                edge.interpolate(.5, normalized=True).distance(reference), -edge.length)
    start = min(range(len(ring)), key=front_distance)
    return [[round(x, 3), round(z, 3)] for x,z in ring[start:]+ring[:start]]


def retain_street_front(piece, original):
    """A taper can notch the entire front into slivers. Recess to the nearest full facade."""
    shell = list(original.exterior.coords)[:-1]
    if math.dist(*house_ring(piece, shell)[:2]) >= 2.99:
        return piece
    (x,z), (u,v) = shell[:2]
    length = math.hypot(u-x,v-z)
    tx,tz = (u-x)/length,(v-z)/length
    nx,nz = (-tz,tx) if original.exterior.is_ccw else (tz,-tx)
    depths = sorted({(a-x)*nx + (b-z)*nz for a,b in piece.exterior.coords})
    reach = original.length + 1
    def at(along, depth):
        return x+along*tx+depth*nx, z+along*tz+depth*nz
    for depth in depths:
        if depth < 0:
            continue
        # Just beyond a notch vertex, the front becomes a single straight edge.
        face = depth + .002
        behind = Polygon([at(-reach,face),at(reach,face),at(reach,reach),at(-reach,reach)])
        cut = piece.intersection(behind)
        if cut.geom_type == 'Polygon' and cut.area >= 14 and math.dist(*house_ring(cut,shell)[:2]) >= 2.99:
            return cut
    return None


def shared_house_walls(houses):
    """Hide a complete shared edge, up to the lower of the two roof heights."""
    edges = []
    records = []
    for house in houses:
        ring = house['polygon']
        for index, (a, b) in enumerate(zip(ring, ring[1:] + ring[:1])):
            edges.append(LineString([a, b]))
            records.append((house, index))
    tree = STRtree(edges)
    for i, edge in enumerate(edges):
        house, index = records[i]
        a, b = edge.coords
        for j in tree.query(edge.buffer(.15)):
            other, other_index = records[j]
            if j <= i or other is house:
                continue
            c, d = edges[j].coords
            if min(max(math.dist(a,c), math.dist(b,d)), max(math.dist(a,d), math.dist(b,c))) <= .15:
                height = min(house['heightM'], other['heightM'])
                for model, face in ((house, index), (other, other_index)):
                    walls = model.setdefault('sharedWalls', {})
                    walls[str(face)] = max(height, walls.get(str(face), 0))


def house_reserve(root, infill, graph, protected, street_reserves):
    """Preserve the immutable graph, approaches, landmarks and resident walking paths."""
    centres = [row['p'][::2] for row in graph['nodes']]
    base_edges = graph.get('hamasen', {}).get('baseEdges', len(graph['edges']))
    paths = [LineString([centres[a], centres[b]]).buffer(GRAPH_CLEARANCE)
             for a,b,*_ in graph['edges'][:base_edges]
             if max(centres[a][0], centres[b][0]) >= 240 and max(centres[a][1], centres[b][1]) >= 135]
    residents = json.loads((root/'data/sources/hamasen/content-final.json').read_text())
    access = unary_union([*protected, *paths, *landmark_polygons(root),
                          *(path.buffer(RESIDENT_CLEARANCE) for _, path in resident_paths(residents)),
                          *(LineString(path).buffer(.60) for path in infill['shopApproaches'])])
    return access.union(street_reserves)


def house_obstacles(polygon, reserve, footprints, tree):
    occupied = [footprints[j] for j in tree.query(polygon) if polygon.intersection(footprints[j]).area > .05]
    return reserve.union(unary_union(occupied)) if occupied else reserve


def temple_walkway(root):
    # The paving from temple() in hamasen_landmarks.py spans the steps and
    # all three gate openings. Convert its local coordinates to runtime X/Z.
    placement = json.loads((root/'public/models/landmarks/placements.json').read_text())['hamasen-temple']
    paving = Polygon([(-.8,50.7), (17.5,50.7), (12.5,14.75), (-10,14.75)])
    return affinity.translate(affinity.rotate(paving, -placement['yaw'], origin=(0,0), use_radians=True),
                              *placement['centroid'])


def house_masks(root, infill, graph, protected, streets, plaza):
    common = house_reserve(root, infill, graph, protected, streets)
    return common.union(plaza.buffer(.025)), common.union(temple_walkway(root).buffer(.025))


def fill_streets(root, infill, review, models, graph, protected, street_reserves, exclusions, report, corridors, set_back, *, plaza):
    """Build only the reviewed houses, retaining one stable model ID per surviving parcel."""
    obstacles, wing_obstacles = house_masks(root, infill, graph, protected, street_reserves, plaza)
    footprints = [Polygon(b['polygon'], b.get('holes', [])) for b in models]
    tree = STRtree(footprints)
    pinned = set(review['pinned'])
    street_uses = {c['street']: c['use'] for c in corridors.values() if 'street' in c and 'use' in c}
    houses = []
    ids = set()
    for entry in review['houses']:
        model_id = entry['id']
        if model_id in ids:
            raise ValueError(f'{model_id}: duplicate reviewed house')
        ids.add(model_id)
        ring = entry['polygon']
        polygon = Polygon(ring)
        wing = entry.get('facadeStyle') == 'temple-wing'
        mask = wing_obstacles if wing else obstacles
        reserve = house_obstacles(polygon, mask, footprints, tree)
        piece = reviewed_footprint(model_id, polygon, entry['verdict'], model_id in pinned,
                                   exclusions, reserve, set_back, report, house=True)
        if piece is None:
            continue
        levels = entry['storeys']
        basis = entry['storeysBasis']
        if levels > 4 and (entry['confidence'] != 'verified' or basis not in {'registry','osm','photo'}):
            raise ValueError(f'{model_id}: unsupported floor count {levels}')
        street = entry['street']
        commercial = entry.get('commercial')
        if commercial is None:
            commercial = street_uses[street] in {'mixed','commercial'} if street in street_uses else street in SHOP_STREETS
        house = {'id': model_id, 'name': None, 'district': 'hamasen', 'polygon': house_ring(piece, ring, long_front=wing),
                 'synthetic': True, 'street': street, 'storeys': levels, 'storeysBasis': basis,
                 'heightM': entry.get('heightM') if entry.get('heightM') is not None else round(3.12*levels+.18, 2),
                 'facade': 'shophouse', 'roofShape': entry.get('roofShape') or 'flat',
                 'frontage': {'edge': 0, 'commercial': commercial}}
        if entry.get('tone'):
            house['tone'] = entry['tone']
        if entry.get('facadeStyle'):
            house['facadeStyle'] = entry['facadeStyle']
        if entry['confidence'] != 'verified' or basis not in {'registry','osm','photo'}:
            house['schematic'] = True
        if piece.interiors:
            house['holes'] = [[[round(x,3),round(z,3)] for x,z in r.coords[:-1]] for r in piece.interiors]
        houses.append(house)
    shared_house_walls(houses)
    return houses
