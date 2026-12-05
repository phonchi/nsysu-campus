#!/usr/bin/env python3
"""Generate the playable Hamasen street context and append its street graph.

The frozen OSM extract contains only mapped buildings, street geometry and
entrance/stop nodes. Generate context before terrain, then extend the existing
outdoor graph before applying the v12 bus patches.
"""
from __future__ import annotations

import argparse
from collections import defaultdict
import hashlib
import json
import math
from pathlib import Path
import xml.etree.ElementTree as ET

from scipy.spatial import cKDTree
from shapely import make_valid, set_precision
from shapely.geometry import LineString, Point, Polygon, box, shape
from shapely.ops import polygonize, substring, transform, unary_union
from shapely.strtree import STRtree

from build_campus_structure import project
from build_outdoor_graph import Terrain, densify
from hamasen_corridors import corridor_road_records, limit_street_walls, legacy_margin, outside_road_sections, road_surface
from hamasen_infill import fill_streets, landmark_polygons, reviewed_footprint


ROOT = Path(__file__).resolve().parents[1]
WALK = ROOT/'public/data/walkthrough'
SNAPSHOT = ROOT/'data/sources/osm/osm-hamasen.json'
OVERTURE = ROOT/'data/sources/hamasen/overture-buildings.json'
FACADES = ROOT/'data/sources/hamasen/facades.json'
POIS = ROOT/'data/sources/hamasen/pois.json'
SHOPFRONTS = ROOT/'data/sources/hamasen/shopfronts.json'
INFILL = ROOT/'data/sources/hamasen/street-infill.json'
AERIAL_REVIEW = INFILL.with_name('aerial-review.json')
STRUCTURE = WALK/'campus-structure.json'
GRAPH = WALK/'outdoor-graph.json'
PLAY_AREA = box(190, 100, 1000, 744)
# Mountain-foot blocks, the town grid and the west side of the former station yard.
ORIGINAL_DISTRICT = Polygon([(272,188), (347,153), (540,146), (660,163), (825,203), (961,297),
                    (994,389), (994,677), (915,708), (795,735), (570,735), (385,720),
                    (323,634), (298,492), (256,410), (258,301)])
# The ferry frontage is on the east side of the pier. Include the existing
# waterfront footway and shore approach right up to the ferryHarbor seawall.
SOUTH_EXTENSION = Polygon([(323,634), (346,686), (346,744), (795,744), (795,735), (570,735), (385,720)])
DISTRICT = ORIGINAL_DISTRICT.union(SOUTH_EXTENSION)
INNER_PLAY = PLAY_AREA.buffer(-1.01)
SOUTH_BUILDING_CLIP = box(191.01,101.01,998.99,744)
TEMPLE_PLAZA = 203577800
EXIT_WAYS = {310011987: 1, 303165537: 2}
STOP_WAYS = {'hamasen-orange-stop': 249154068, 'hamasen-campus-stop': 239205291}
STOP_POINTS = {'hamasen-orange-stop': 2835097772, 'hamasen-campus-stop': 2470169309}
RAIL_PARK_POINT = 11598582446
RAIL_KINDS = {'disused', 'rail', 'light_rail'}
PLATFORM_WAYS = {435657348, 1056803932, 1247688196}
# The footprint IDs replaced by the authored landmark models (landmarks.ts).
MODEL_WAYS = {203315651, 203577798, 310010753, 1388408941, 203342621, 205060865, 205060859, 263949136} | set(EXIT_WAYS) | PLATFORM_WAYS
STREET_WIDTHS = {'tertiary': 8, 'residential': 6.5, 'unclassified': 6, 'living_street': 5, 'service': 4.5,
                 'footway': 2.4, 'pedestrian': 4, 'path': 2, 'steps': 2.4, 'cycleway': 2.4}
VEHICLE_KINDS = {'tertiary', 'residential', 'unclassified', 'living_street', 'service'}
WAY_TAGS = {'building', 'building:part', 'building:levels', 'building:colour', 'building:material', 'height',
            'min_height', 'roof:shape', 'roof:colour', 'name', 'highway', 'footway', 'layer', 'tunnel', 'bridge',
            'access', 'motor_vehicle', 'motorcar', 'oneway', 'foot', 'bicycle', 'service', 'width', 'sidewalk',
            'railway', 'type', 'area', 'surface', 'landuse', 'leisure'}
POINT_IDS = {3153721082, 1166364342, 6409381015, 6409381018, 800606203, 7274325309,
             RAIL_PARK_POINT, *STOP_POINTS.values()}
EXCLUDED_ACCESS = {'private', 'no'}


def write_json(path, data, *, compact=False):
    if compact:
        text = json.dumps(data, ensure_ascii=False, separators=(',', ':'))
    else:
        text = json.dumps(data, ensure_ascii=False, indent=2)
    path.write_text(text+'\n', encoding='utf-8')


def tags(el, keep):
    return {tag.attrib['k']: tag.attrib['v'] for tag in el.iterfind('tag') if tag.attrib['k'] in keep}


def ground_kind(info):
    if info.get('leisure') == 'park':
        return 'grass'
    if info.get('area') == 'yes' and info.get('surface') in {'asphalt','concrete','concrete:plates','paving_stones'}:
        return 'paving'
    if info.get('landuse') == 'religious' and 'building' not in info:
        return 'yard'


def snapshot_from_xml(path, retrieved_at):
    raw = path.read_bytes()
    root = ET.fromstring(raw)
    bounds = root.find('bounds').attrib
    bbox = tuple(float(bounds[key]) for key in ('minlon', 'minlat', 'maxlon', 'maxlat'))
    nodes = {int(node.attrib['id']): node for node in root.iterfind('node')}
    coord = lambda el: [float(el.attrib['lat']), float(el.attrib['lon'])]
    points = {str(oid): {'ll': coord(node), 'tags': tags(node, {'name', 'railway', 'highway', 'ref', 'entrance'})}
              for oid, node in nodes.items() if oid in POINT_IDS}
    context_points = {'trees': [], 'streetLights': []}
    rail_crossings = []
    for oid, node in sorted(nodes.items()):
        info = tags(node, {'natural', 'highway', 'railway'})
        if info.get('railway') in {'crossing', 'level_crossing'}:
            rail_crossings.append({'osmId':oid, 'railway':info['railway'], 'll':coord(node)})
        key = 'trees' if info.get('natural') == 'tree' else 'streetLights' if info.get('highway') == 'street_lamp' else None
        if key and DISTRICT.covers(Point(project(*coord(node)))):
            context_points[key].append({'osmId': oid, 'll': coord(node)})
    ways = []
    lines = {}
    for way in root.iterfind('way'):
        oid = int(way.attrib['id'])
        info = tags(way, WAY_TAGS | {'light_rail', 'public_transport'})
        ll = [coord(nodes[int(nd.attrib['ref'])]) for nd in way.iterfind('nd')]
        lines[oid] = ll
        if not ('building' in info or 'building:part' in info or info.get('highway') in STREET_WIDTHS
                or info.get('railway') in RAIL_KINDS or ground_kind(info)
                or (info.get('light_rail') == 'yes' and 'platform' in (info.get('railway'), info.get('public_transport')))):
            continue
        ways.append({'id': oid, 'tags': info, 'll': ll})
    relations = []
    for relation in root.iterfind('relation'):
        info = tags(relation, WAY_TAGS)
        if 'building' not in info and 'building:part' not in info:
            continue
        members = [{'way': int(m.attrib['ref']), 'role': m.get('role', '')}
                   for m in relation.iterfind('member') if m.get('type') == 'way']
        if not members or any(m['way'] not in lines for m in members):
            continue
        relations.append({'id': int(relation.attrib['id']), 'tags': info,
                          'members': [{**m, 'll': lines[m['way']]} for m in members]})
    url = 'https://api.openstreetmap.org/api/0.6/map?bbox='+','.join(map(str, bbox))
    return {'source': {'url': url, 'bbox': bbox, 'retrievedAt': retrieved_at,
                       'rawSha256': hashlib.sha256(raw).hexdigest(),
                       'license': 'ODbL 1.0 © OpenStreetMap contributors',
                       'licenseUrl': 'https://www.openstreetmap.org/copyright'},
            'points': points, 'ways': sorted(ways, key=lambda w: w['id']),
            'relations': sorted(relations, key=lambda r: r['id']), 'contextPoints': context_points, 'railCrossings':rail_crossings}


def coords(way):
    return [project(lat, lon) for lat, lon in way['ll']]


def rounded(points):
    return [[round(x, 2), round(z, 2)] for x, z in points]


def parts(shape, geometry_type):
    if shape.geom_type == geometry_type and not shape.is_empty:
        yield shape
    elif hasattr(shape, 'geoms'):
        for child in shape.geoms:
            yield from parts(child, geometry_type)


def number(tag):
    try:
        value = float(tag.rstrip(' m') if isinstance(tag, str) else tag)
        return value if math.isfinite(value) and value > 0 else None
    except (TypeError, ValueError):
        return None


def underground(info):
    return info.get('tunnel') in {'yes','building_passage'} or info.get('layer', '0').startswith('-')


def street_margin(road):
    return legacy_margin(road)


def temple_plaza(data):
    return Polygon(rounded(coords(next(way for way in data['ways'] if way['id'] == TEMPLE_PLAZA))))


def street_reserve(roads, plaza=None, *, tolerance=.025):
    surfaces = [
        road_surface(road, sidewalk=not road.get('arcadeSidewalk'))
        .buffer(tolerance, join_style='mitre')
        for road, _, _ in roads if not road['bridge'] and road['osmId'] != TEMPLE_PLAZA
    ]
    if plaza is not None:
        surfaces.append(plaza.buffer(tolerance))
    return unary_union(surfaces)


def set_back(poly, reserve):
    clipped = poly.intersects(reserve)
    candidates = parts(poly.difference(reserve), 'Polygon') if clipped else [poly]
    for piece in sorted(candidates, key=lambda p: (-p.area, p.bounds)):
        if clipped:
            piece = piece.simplify(.012, preserve_topology=True)
        rounded_piece = Polygon(rounded(list(piece.exterior.coords)), [rounded(list(r.coords)) for r in piece.interiors])
        snapped = [piece] if rounded_piece.is_valid else parts(set_precision(piece, .01), 'Polygon')
        for candidate in snapped:
            if not clipped or (candidate.area >= 14 and candidate.area/candidate.length >= .85):
                yield candidate


def effective_exclusions(review, osm_records):
    allowed = [poly for oid, _, poly, _, _ in osm_records if oid in MODEL_WAYS or oid in EXIT_WAYS]
    allowed.extend(landmark_polygons(ROOT, margin=0, include_pads=False))
    zones = unary_union([Polygon(entry['polygon']) for entry in review['exclusions']])
    return zones.difference(unary_union(allowed))


def osm_exclusion_check(model_id, poly, exclusions):
    area = poly.intersection(exclusions).area
    if area > .5:
        raise ValueError(f'{model_id}: OSM footprint overlaps aerial exclusion by {area:.3f} m²')


def osm_output_id(oid, kind, index=0):
    stem = 'hamasen-osm-relation-' if kind == 'relation' else 'hamasen-osm-'
    return f'{stem}{oid}' + (f'-{index}' if index else '')


def check_osm_loss(model_id, original, result, pins, report):
    lost = original.difference(result).area if result is not None else original.area
    if model_id in pins and (result is None or lost > 2 or lost > .05*original.area):
        raise ValueError(f'{model_id}: pinned OSM footprint lost {lost:.3f} of {original.area:.3f} m² after setback')
    if result is None or lost > .005:
        table = 'omitted' if result is None else 'clipped'
        report[table][model_id] = {'reason':'road-setback', 'beforeM2':round(original.area, 3),
                                   'afterM2':round(result.area, 3) if result is not None else 0}


def match_osm_pieces(previous, current):
    """Keep historical part numbers by shared footprint when setback changes their sizes."""
    overlaps = [(a.intersection(b).area, i, j)
                for i, a in enumerate(previous) for j, b in enumerate(current)]
    matched = {}
    assigned = set()
    for area, i, j in sorted(overlaps, key=lambda item: (-item[0], item[1], item[2])):
        if area > 0 and i not in matched and j not in assigned:
            matched[i] = current[j]
            assigned.add(j)
    next_index = len(previous)
    for j, piece in enumerate(current):
        if j not in assigned:
            matched[next_index] = piece
            next_index += 1
    return matched


def legacy_street_reserve(roads, plaza):
    # R1 reviewed the v14 setback pieces, including its filtering of narrow fragments.
    # Keep this source reference independent of subsequently measured corridor widths.
    geometries = [plaza.buffer(.025)]
    for road, tags, _ in roads:
        if road['bridge'] or road['osmId'] == TEMPLE_PLAZA:
            continue
        width = number(tags.get('width')) or STREET_WIDTHS[road['kind']]
        strip = LineString(road['points']).buffer(width/2+street_margin(road), cap_style='flat', join_style='mitre')
        geometries.append(strip.buffer(.025, join_style='mitre'))
    return unary_union(geometries)


def playable_building(poly):
    if not DISTRICT.intersects(poly):
        return None
    if INNER_PLAY.covers(poly):
        return poly
    if SOUTH_EXTENSION.intersects(poly):
        return poly.intersection(SOUTH_BUILDING_CLIP)
    return None


def osm_buildings(data):
    """Keep full connected building rings including the inner rings of multipolygons."""
    outlines = []
    members = set()
    for relation in data.get('relations', []):
        outer = [LineString(coords(m)) for m in relation['members'] if m['role'] in {'', 'outer', 'outline'}]
        inner = [LineString(coords(m)) for m in relation['members'] if m['role'] == 'inner']
        if not outer:
            continue
        shells = list(polygonize(unary_union(outer)))
        if not shells:
            continue
        holes = unary_union(list(polygonize(unary_union(inner))))
        outlines.append((relation['id'], relation['tags'], unary_union(shells).difference(holes), 'relation'))
        members.update(m['way'] for m in relation['members'] if m['role'] in {'', 'outer', 'outline', 'inner'})
    for way in data['ways']:
        info = way['tags']
        if way['id'] in members or not ('building' in info or 'building:part' in info):
            continue
        ps = coords(way)
        if len(ps) >= 4 and ps[0] == ps[-1]:
            outlines.append((way['id'], info, make_valid(Polygon(ps)), 'way'))
    # Surface part outlines with their own footprints can close unmapped breaks. Overlapping
    # parts need a vertical model and would duplicate the parent shell in this footprint renderer.
    shell_polys = [s for _, t, s, _ in outlines if 'building' in t and not underground(t)]
    shells = STRtree(shell_polys)
    for oid, info, polygon, kind in outlines:
        if (underground(info) or info.get('building:part') == 'roof' or (number(info.get('min_height')) or 0) > .25
                or ('building' not in info and any(shell_polys[int(i)].covers(polygon) for i in shells.query(polygon)))):
            continue
        playable = [piece for poly in parts(polygon, 'Polygon')
                    if (clipped := playable_building(poly)) is not None
                    for piece in parts(clipped, 'Polygon')]
        for i, poly in enumerate(playable):
            if poly.area >= 3:
                yield oid, info, poly, kind, i


def frontage_edge(poly, street_tree, streets, bearing=None):
    if isinstance(bearing, str):
        bearing = {'north': 0, 'east': 90, 'south': 180, 'west': 270}.get(bearing.lower())
    facing = None if bearing is None else (math.sin(math.radians(bearing)), -math.cos(math.radians(bearing)))
    candidates = []
    for i, (a, b) in enumerate(zip(poly.exterior.coords, list(poly.exterior.coords)[1:])):
        if math.dist(a, b) < 1.5:
            continue
        middle = Point((a[0]+b[0])/2, (a[1]+b[1])/2)
        street = street_tree.nearest(middle)
        if street is None:
            continue
        road = streets[int(street)]
        distance = road.distance(middle)
        if facing:
            dx, dz = b[0]-a[0], b[1]-a[1]
            s = 1 if poly.exterior.is_ccw else -1
            facing_cost = 1-s*(dz*facing[0]-dx*facing[1])/math.hypot(dx, dz)
        else:
            facing_cost = 0
        candidates.append((facing_cost, distance, -math.dist(a,b), i))
    return min(candidates)[-1] if candidates else None


def frontage_options(model, street_tree, street_records, occupied_tree, footprints, reference=None):
    """Find usable spans with a clear outward line to a mapped street."""
    polygon = Polygon(model['polygon'], model.get('holes', []))
    ring = model['polygon']
    winding = 1 if polygon.exterior.is_ccw else -1
    for edge, (a, b) in enumerate(zip(ring, ring[1:] + ring[:1])):
        dx, dz = b[0]-a[0], b[1]-a[1]
        length = math.hypot(dx, dz)
        if length < 2.6 or min(a[1], b[1]) >= 743.99:
            continue
        tx, tz = dx/length, dz/length
        nx, nz = winding*tz, -winding*tx
        width = min(12.4 if model['id']=='hamasen-osm-310901110' else 6.2, length-.65)
        pad = width/2 + .30
        projection = length/2 if reference is None else (reference.x-a[0])*tx + (reference.y-a[1])*tz
        along = max(pad, min(length-pad, projection))
        for center in dict.fromkeys((along, length/2, pad, length-pad)):
            x, z = a[0]+tx*center, a[1]+tz*center
            door = Point(x, z)
            # A change in surveyed width splits one street into several records.
            # Only its closest subsegment supplies a frontage projection.
            nearest = {}
            for idx in street_tree.query(door.buffer(26)):
                i = int(idx)
                road, line = street_records[i]
                source_id = road.get('sourceRoadId', road['id'])
                rank = (line.distance(door), i)
                if source_id not in nearest or rank < nearest[source_id]:
                    nearest[source_id] = rank
            for _, i in sorted(nearest.values()):
                road, line = street_records[i]
                target = line.interpolate(line.project(door))
                vx, vz = target.x-x, target.y-z
                distance = math.hypot(vx, vz)
                if not .9 < distance < 26 or z+nz*.65 > 744:
                    continue
                facing = (vx*nx+vz*nz)/distance
                if facing < .56:
                    continue
                sight = LineString([(x+nx*.06, z+nz*.06), target])
                if any(footprints[int(j)].intersection(sight).length > .12 for j in occupied_tree.query(sight)):
                    continue
                score = distance + (1-facing)*8 + (reference.distance(door)*1.1 if reference is not None else 0)
                yield score, edge, center, width, (x,z), (nx,nz), road, target


def frontage_frame(model, edge):
    ring = model['polygon']
    a, b = ring[edge], ring[(edge+1) % len(ring)]
    length = math.dist(a, b)
    tx, tz = (b[0]-a[0])/length, (b[1]-a[1])/length
    winding = 1 if Polygon(ring).exterior.is_ccw else -1
    nx, nz = -winding*tz, winding*tx
    return length, lambda along, inward: (a[0]+tx*along+nx*inward, a[1]+tz*along+nz*inward)


def arcade_strip(model, edge, depth, *, start=0, far=None, pad_u=0.0):
    length, at = frontage_frame(model, edge)
    return Polygon([at(-pad_u, start), at(length+pad_u, start), at(length+pad_u, far or depth), at(-pad_u, far or depth)])


def arcade_edges(model):
    front = model.get('frontage', {})
    edges = [(front[edge], front[depth]) for edge, depth in
             (('edge', 'arcadeDepth'), ('cornerEdge', 'cornerArcadeDepth')) if front.get(depth)]
    seen = {e for e, _ in edges}
    for item in front.get('extraArcadeEdges', ()):
        if item.get('depth') and item['edge'] not in seen:
            edges.append((item['edge'], item['depth']))
            seen.add(item['edge'])
    return edges


def arcade_depth(model, edge, road, existing=(), *, min_length=2.8, min_back_ratio=.34, depths=None):
    if model['storeys'] < 2:
        return None
    length, at = frontage_frame(model, edge)
    if length < min_length:
        return None
    footprint = Polygon(model['polygon'], model.get('holes', []))
    previous = [arcade_strip(model, e, d, pad_u=.08) for e, d in existing]
    preferred = 2.40 if road.get('use') in {'mixed','commercial'} else 2.20
    candidates = depths or (preferred, 2.10, 1.95, 1.80)
    for depth in candidates:
        end = min(1.0, length*.20)
        centre = LineString([at(end, depth*.55), at(length-end, depth*.55)])
        if not footprint.buffer(-.06).covers(centre):
            continue
        strip = arcade_strip(model, edge, depth, pad_u=.08)
        back = footprint.difference(unary_union([strip, *previous]))
        behind = arcade_strip(model, edge, depth, start=depth, far=depth+2.0)
        if back.area < footprint.area*min_back_ratio:
            continue
        if not existing and back.intersection(behind).area < behind.area*.48:
            continue
        if max((p.area for p in parts(back, 'Polygon')), default=0) < back.area*.80:
            continue
        return depth
    return None


def style_frontage(model, options, record, preferred_edge=None):
    if not options:
        return
    if preferred_edge is not None:
        options = sorted(options, key=lambda option: option[1] != preferred_edge)
    main = options[0]
    observed = record.get('arcade', {})
    depths = (observed['depth'],) if observed.get('present') and observed.get('depth') else None
    if depths:
        # A clipped street face can begin with a short bevel. Use its adjoining
        # full-length span for the documented ground-floor arcade.
        main = next((opt for opt in options if opt[6]['name'] == main[6]['name']
                     and sum(a*b for a,b in zip(opt[5],main[5])) > .85
                     and arcade_depth(model, opt[1], opt[6], depths=depths)), main)
    _, edge, _, _, _, normal, road, _ = main
    commercial = record.get('commercial')
    front = model['frontage'] = {'edge':edge, 'roadId':road['id'],
                                 'commercial':road.get('use') in {'mixed','commercial'} if commercial is None else commercial}
    override = record.get('arcadeStyle')
    if override == 'none':
        return
    if override == 'arched':
        from urllib.parse import unquote, urlsplit
        # Accept a linked facade photograph or a page explicitly documented as
        # photographic evidence. An orthophoto alone cannot identify an arch.
        sources = record.get('source', [])
        sources = [sources] if isinstance(sources, str) else sources
        photos = [s for s in sources if isinstance(s, str) and s.startswith(('http://','https://'))
                  and unquote(urlsplit(s).path).lower().endswith(('.jpg','.jpeg','.webp','.png'))]
        if record.get('confidence') != 'verified' or not (photos or (record.get('storeysBasis') == 'photo' and sources)):
            raise ValueError(f"{model['id']}: arched frontage requires a verified building-specific photograph")
    main_arcade = {**road['arcade'], **observed}
    primary = arcade_depth(model, edge, road, depths=depths) if main_arcade.get('present') else None
    active = []
    material = None
    if primary:
        front['arcadeDepth'] = primary
        material = main_arcade
        active.append((edge, primary))
    # Corner edge: allow cutting an arcade on a cross-street even when the primary edge faces a non-arcade alley.
    candidates = [option for option in options
                  if option[1] != edge and option[3] >= 2.6 and option[6]['name']
                  and option[6]['name'] != road['name']
                  and abs(sum(a*b for a,b in zip(normal,option[5]))) < .55]
    ring = model['polygon']
    main_ends = (ring[edge], ring[(edge+1) % len(ring)])
    for _, side, _, _, _, _, side_road, _ in candidates:
        if 'cornerEdge' not in front:
            front.update(cornerEdge=side, cornerRoadId=side_road['id'])
        if observed.get('present') is False:
            return
        # Setback clipping can insert a short bevel between the two corner faces.
        side_ends = (ring[side], ring[(side+1) % len(ring)])
        if depths or min(math.dist(a,b) for a in main_ends for b in side_ends) <= .15:
            if (observed.get('present', side_road['arcade'].get('present')) and
                    (depth := arcade_depth(model, side, side_road, active, min_length=2.4, min_back_ratio=.26, depths=depths))):
                front.update(cornerEdge=side, cornerArcadeDepth=depth, cornerRoadId=side_road['id'])
                if material is None:
                    material = side_road['arcade']
                active.append((side, depth))
                break
    # A stepped facade can have another frontage on the same corridor or a cross-street.
    seen_edges = {e for e, _ in active} | {edge}
    if 'cornerEdge' in front and 'cornerArcadeDepth' in front:
        seen_edges.add(front['cornerEdge'])
    extras = []
    for _, ex_edge, _, _, _, _, ex_road, _ in ([] if observed else options):
        if ex_edge in seen_edges or not ex_road['arcade'].get('present'):
            continue
        if depth := arcade_depth(model, ex_edge, ex_road, active, min_length=2.0, min_back_ratio=.24):
            extras.append({'edge': ex_edge, 'depth': depth, 'roadId':ex_road['id']})
            active.append((ex_edge, depth))
            seen_edges.add(ex_edge)
            if material is None:
                material = ex_road['arcade']
    if extras:
        front['extraArcadeEdges'] = extras
    if material is not None:
        street_style = material.get('style', 'flat')
        # An arched street profile alone is insufficient evidence for an individual arch.
        front['arcadeStyle'] = override or ('flat' if street_style == 'arched' else street_style)
        if material.get('column'):
            front['arcadeColumn'] = material['column']
        if material.get('finish'):
            front['arcadeFinish'] = material['finish']


def _set_arcade_edge_depth(model, edge, depth):
    front = model['frontage']
    if front.get('edge') == edge and front.get('arcadeDepth'):
        front['arcadeDepth'] = depth
    elif front.get('cornerEdge') == edge and front.get('cornerArcadeDepth'):
        front['cornerArcadeDepth'] = depth
    else:
        item = next(item for item in front['extraArcadeEdges'] if item['edge'] == edge)
        item['depth'] = depth


def _try_clear_point(model, probe_pt):
    """Deepen or add an arcade cut on `model` so `probe_pt` is clear of its ground-floor solid."""
    if model.get('visualOnly') or model.get('osmId') in MODEL_WAYS:
        return False
    if model['storeys'] < 2 or model.get('facade') not in {'residential', 'commercial', 'shophouse'}:
        return False
    poly = model['polygon']
    footprint = Polygon(poly, model.get('holes', []))
    if not ground_footprint(model).buffer(.02).covers(probe_pt):
        return False
    existing = dict(arcade_edges(model))
    # Deepen an existing opening without carving a rear wall onto an unrelated street.
    scored = sorted((LineString([poly[e], poly[(e+1) % len(poly)]]).distance(probe_pt), e) for e in existing)
    for dist, edge in scored:
        if dist > 4.2:
            break
        cur = existing.get(edge, 0)
        for depth in (2.2, 2.4, 2.8, 3.2, 3.6, 4.0):
            if depth <= cur + .05:
                continue
            trial = {**existing, edge: depth}
            cuts = unary_union([arcade_strip(model, e, d, pad_u=.08) for e, d in trial.items()])
            back = footprint.difference(cuts)
            if back.area < footprint.area * .22:
                continue
            if max((p.area for p in parts(back, 'Polygon')), default=0) < back.area * .72:
                continue
            if not back.buffer(.02).covers(probe_pt):
                _set_arcade_edge_depth(model, edge, depth)
                return True
    return False


def align_block_arcades(buildings, fixed):
    """Eliminate self non-convex wings and misaligned neighbor walls blocking continuous arcades."""
    eligible = [b for b in buildings if not b.get('visualOnly') and b.get('osmId') not in MODEL_WAYS
                and b['storeys'] >= 2 and b.get('facade') in {'residential', 'commercial', 'shophouse'}]
    footprints = [Polygon(b['polygon'], b.get('holes', [])) for b in eligible]
    tree = STRtree(footprints)
    cleared = 0
    for _ in range(2):
        progress = 0
        for idx, b in enumerate(eligible):
            cuts = list(arcade_edges(b))
            if not cuts:
                continue
            for face, depth in cuts:
                length, at = frontage_frame(b, face)
                mid_v = min(depth * .55, max(1.0, depth - .8))
                for u in (-1.6, -.55, length + .55, length + 1.6):
                    pt = Point(at(u, mid_v))
                    # Check own non-convex wing first.
                    if ground_footprint(b).buffer(.02).covers(pt):
                        if b['id'] not in fixed and _try_clear_point(b, pt):
                            cleared += 1
                            progress += 1
                        continue
                    # Check adjacent buildings along the corridor.
                    for j in tree.query(pt.buffer(.2)):
                        j = int(j)
                        if j == idx:
                            continue
                        if ground_footprint(eligible[j]).buffer(.02).covers(pt):
                            if eligible[j]['id'] not in fixed and _try_clear_point(eligible[j], pt):
                                cleared += 1
                                progress += 1
                            break
        if not progress:
            break
    return cleared


def facade_record(records, model_id, source_id):
    return records.get(model_id) or records.get(model_id.removeprefix('hamasen-')) or records.get(str(source_id), {})


def style_streets(buildings, road_segments, evidence, corridors):
    owners = {way:c for c in corridors.values() for way in c.get('osmWayIds', [])}
    street_records = []
    for road, _, line in road_segments:
        if road['bridge'] or road['osmId'] == TEMPLE_PLAZA or road['kind'] not in VEHICLE_KINDS | {'pedestrian','footway','steps'}:
            continue
        corridor = corridors.get(road.get('corridorId')) or owners.get(road['osmId'], {})
        street_records.append(({**road, 'arcade':corridor.get('arcade') or {}, 'use':corridor.get('use')}, line))
    street_tree = STRtree([line for _, line in street_records])
    footprints = [Polygon(b['polygon'], b.get('holes', [])) for b in buildings]
    occupied_tree = STRtree(footprints)
    fixed = set()
    for b in buildings:
        record = facade_record(evidence, b['id'], b.get('osmId', b.get('gersId')))
        if record.get('facadeStyle'):
            b['facadeStyle'] = record['facadeStyle']
        if 'arcade' in record:
            fixed.add(b['id'])
        # The surveyed temple gallery faces the court. Its two-storey arches
        # come from the temple-wing facade, independently of adjacent streets.
        if b.get('facadeStyle') == 'temple-wing':
            continue
        if b['facade'] not in {'residential','commercial','shophouse'}:
            continue
        options = sorted(frontage_options(b, street_tree, street_records, occupied_tree, footprints),
                         key=lambda option:option[0])
        prefer_known = b.get('synthetic') or 'frontageFacing' in record
        preferred = b.get('frontage', {}).get('edge') if prefer_known else None
        if b.get('synthetic'):
            on_street = [option for option in options if option[6]['name'] == b.get('street')]
            options = on_street + [option for option in options if option[6]['name'] != b.get('street')]
        if options:
            style_frontage(b, options, record, preferred)
        elif not prefer_known:
            b.pop('frontage', None)
    cleared = align_block_arcades(buildings, fixed)
    print(f'Arcade alignment cleared {cleared} blocking wall probes')
    return street_tree, street_records, occupied_tree, footprints


def ferry_roads(data, infill):
    area = Polygon(infill['ferryVisualGround'])
    for way in data['ways']:
        info = way['tags']
        if info.get('name') not in {'濱海一路','濱海二路'} or info.get('highway') not in VEHICLE_KINDS:
            continue
        line = LineString(coords(way)).intersection(area).difference(PLAY_AREA)
        for i, segment in enumerate(parts(line, 'LineString')):
            if segment.length > .2:
                yield ({'id':f'hamasen-osm-{way["id"]}-visual-{i}','kind':info['highway'],
                        'name':info['name'], 'district':'hamasen', 'visualOnly':True, 'tunnel':False,
                        'width':number(info.get('width')) or STREET_WIDTHS[info['highway']],
                        'points':rounded(segment.coords), 'bridge':False, 'osmId':way['id']}, info, segment)


SHOP_APPROACH = {'yuanfu-yakiniku-rice':'濱海一路88巷', 'matou-auntie-danbing':'濱海一路'}
SHOP_ADDRESS_POINT = {'ferry-haizhibing':(456.5, 743.1)}


def shop_candidates(front, approach, measured_host=None):
    """Try the surveyed facade first, then the nearest walking space along or around it."""
    if 'approach' in front:
        yield front['approach']
    if approach and approach != front.get('approach') and (measured_host is not None or 'approach' not in front):
        yield approach
    x, z = front['x'], front['z']
    nx, nz = front['facing']
    for offset in (1.2, 1.6, 2, 2.5, 3, 3.6, 4.2, .8, .5):
        for side in (0, -.6, .6, -1.2, 1.2, -2, 2, -3, 3):
            yield x + nx*offset - nz*side, z + nz*offset + nx*side
    if measured_host is None:
        return
    ring = measured_host['polygon']
    edge = front['edge']
    a, b = ring[edge], ring[(edge+1) % len(ring)]
    length = math.dist(a,b)
    tx, tz = (b[0]-a[0])/length, (b[1]-a[1])/length
    corners = sorted([(a,-1), (b,1)], key=lambda item: math.dist(item[0], (x,z)))
    for retreat in (.65,1.2,1.8):
        for (ex,ez), direction in corners:
            for clearance in (.55,.85,1.2):
                yield ex+direction*tx*clearance-nx*retreat, ez+direction*tz*clearance-nz*retreat


def shop_stand_masks(buildings, roads, water_features):
    """The same walkable area and obstacles used by storefront generation and POI attachment."""
    footprints = [ground_footprint(b) for b in buildings if not b.get('visualOnly')
                  and b.get('osmId') not in MODEL_WAYS
                  and not (b['id'].startswith('osm-') and b['id'].split('-')[1].isdigit()
                           and int(b['id'].split('-')[1]) in MODEL_WAYS)]
    footprints.extend(pier for b in buildings for pier in arcade_piers(b))
    footprints.extend(landmark_polygons(ROOT, margin=0, include_pads=False))
    streets = [r for r in roads if r.get('district') == 'hamasen'
               and r['kind'] in VEHICLE_KINDS and not r.get('tunnel')]
    lanes = unary_union([road_surface(r, sidewalk=False) if r.get('kerbM') else
                         LineString(r['points']).buffer(min(r['width']*.24, 1.6)) for r in streets])
    water = unary_union([Polygon(w['points']) for w in water_features if w['kind']=='water'])
    return DISTRICT.intersection(PLAY_AREA.buffer(-.38)), unary_union(footprints).buffer(.34), lanes, water


def select_shop_stands(context, shopfronts):
    buildings = [*context['landmarks'], *context['background']]
    hosts = {b['id']:b for b in buildings}
    usable, solid, lanes, water = shop_stand_masks(buildings, context['roads'], context['water'])
    obstacles = unary_union([solid, lanes, water])
    for front in shopfronts['shops']:
        host = hosts[front['buildingId']]
        bay = next(b for b in host['shopfronts'] if b['id'] == front['id'])
        for candidate in shop_candidates(front, bay['approach'], host if context['hamasen']['measuredWidths'] else None):
            # Outdoor graph coordinates are centimetre-quantized. Validate the same physical point.
            point = Point(*(round(v,2) for v in candidate))
            if usable.covers(point) and not obstacles.covers(point):
                stand = [round(v,3) for v in candidate]
                front.update(x=stand[0], z=stand[1], approach=stand)
                bay['stand'] = stand
                break
        else:
            raise ValueError(f"{front['id']}: no walkable shop approach on the generated street geometry")


def place_shopfronts(buildings, street_tree, street_records, occupied_tree, footprints, legacy_ids, evidence):
    pois = json.loads(POIS.read_text(encoding='utf-8'))
    aliases = {b['id'].removeprefix('hamasen-'): b['id'] for b in buildings if b['id'].startswith('hamasen-osm-')}
    by_id = {b['id']: b for b in buildings}
    results = []
    chosen = []
    locked = {shop['id']:shop['buildingId'] for shop in json.loads(SHOPFRONTS.read_text())['shops']}
    for shop in pois['shops']:
        sid = shop['id']
        photo_fit = by_id.get(f'hamasen-infill-shop-{sid}')
        mapped = locked[sid]
        primary = by_id.get(aliases.get(mapped, mapped))
        reference = Point(SHOP_ADDRESS_POINT.get(sid, (shop['x'], shop['z'])))
        address_street = shop['address'].split('鼓山區',1)[1]
        names = {r['name'] for r, _ in street_records if r['name'] and address_street.startswith(r['name'])}
        wanted = SHOP_APPROACH.get(sid) or max(names, key=len)
        uncertain = not photo_fit and (shop.get('buildingDistanceM') or 0) > 5
        if primary is None:
            raise ValueError(f'{sid}: pinned building {mapped} missing')
        b = primary
        options = []
        for option in frontage_options(b, street_tree, street_records, occupied_tree, footprints, reference):
            _, edge, along, width, _, _, road, _ = option
            if any(other['edge'] == edge and abs(along-other['along']) < (width+other['width'])/2+.3
                   for other in b.get('shopfronts', [])):
                continue
            same_street = road['name'] == wanted
            nearby_lane = road['name'] and road['name'].startswith(wanted)
            street_cost = 0 if same_street else 14 if nearby_lane else 32
            shared_front = any(s['edge'] == edge for s in b.get('shopfronts', []))
            shared_bonus = 9 if shared_front and same_street and reference.distance(Point(option[4])) < 12 else 0
            options.append(((street_cost, option[0]-shared_bonus), option))
        if not options:
            raise ValueError(f'{sid} has no clear street-facing span')
        _, (_, edge, along, width, (x,z), (nx,nz), road, target) = min(options, key=lambda row:row[0])
        if sid=='ferry-haizhibing' and road['name'] != '濱海一路':
            raise ValueError('The ice shop entrance must face Binhai 1st Road')
        bay = {'id':sid,'name':shop['name'],'category':shop['category'],
               'edge':edge,'along':round(along,3),'width':round(width,3)}
        b.setdefault('shopfronts', []).append(bay)
        chosen.append((shop, b, bay, (x,z), (nx,nz), road, target, photo_fit, uncertain, wanted))

    for _, b, bay, _, _, road, _, _, _, _ in chosen:
        if bay is not b['shopfronts'][0]:
            continue
        options = list(frontage_options(b, street_tree, street_records, occupied_tree, footprints))
        preferred = max(b['shopfronts'], key=lambda row: (sum(s['edge'] == row['edge'] for s in b['shopfronts']), row['width']))
        options.sort(key=lambda option: (option[6]['name'] != road['name'], option[0]))
        record = facade_record(evidence, b['id'], b.get('osmId', b.get('gersId')))
        style_frontage(b, options, record, preferred['edge'])

    # Intersect the actual left/right road outline. Include the adjoining pieces at a width transition.
    by_source = defaultdict(list)
    for road, _ in street_records:
        by_source[road.get('sourceRoadId', road['id'])].append(road)
    carriageways = {}
    for shop, b, bay, (x,z), (nx,nz), road, target, photo_fit, uncertain, wanted in chosen:
        sid, edge = bay['id'], bay['edge']
        depth = dict(arcade_edges(b)).get(edge, 0)
        offset = -depth*.55 if depth else .38
        stand = [round(x+offset*nx,3), round(z+offset*nz,3)]
        distance = math.hypot(target.x-x, target.y-z)
        source_id = road.get('sourceRoadId', road['id'])
        if source_id not in carriageways:
            carriageways[source_id] = unary_union([road_surface(r, sidewalk=False) for r in by_source[source_id]])
        ray = LineString([(x,z),target])
        asphalt = ray.intersection(carriageways[source_id])
        kerb_distance = Point(x,z).distance(asphalt) if not asphalt.is_empty else distance
        sidewalk = max(.37, kerb_distance-.08)/distance
        curb_approach = [round(x+(target.x-x)*sidewalk,3), round(z+(target.y-z)*sidewalk,3)]
        bay['approach'] = curb_approach
        alias = b['id'].removeprefix('hamasen-')
        actual_id = alias if alias in legacy_ids else b['id']
        if actual_id != locked[sid]:
            raise ValueError(f'{sid}: pinned binding changed from {locked[sid]} to {actual_id}')
        results.append({'id':sid,'name':shop['name'],'buildingId':actual_id,'edge':edge,'roadId':road['id'],
                        'street':road['name'],'x':stand[0],'z':stand[1],
                        'facing':[round(nx,6),round(nz,6)],'streetPoint':rounded([target.coords[0]])[0],
                        'approach':stand,
                        'placement':'photo-approximation' if photo_fit else 'nearest-street-facing' if uncertain else 'corner-approach' if wanted != road['name'] else 'footprint'})
        shop.update(buildingId=actual_id, inDistrict=True,
                    buildingDistanceM=round(Polygon(b['polygon']).distance(Point(shop['x'], shop['z'])),2))
        shop.pop('needsDistrictExpansion', None)
    return pois, {'shops':results}


def profile_storeys(model_id, profile, default):
    weights = sorted((int(n), float(w)) for n, w in profile.items() if 1 <= int(n) <= 4 and float(w) > 0)
    if not weights:
        return default
    sample = int.from_bytes(hashlib.sha256(model_id.encode()).digest()[:8], 'big') / 2**64
    cutoff = sample*sum(weight for _, weight in weights)
    for n, weight in weights:
        cutoff -= weight
        if cutoff <= 0:
            return n
    return weights[-1][0]


def building_model(oid, info, poly, kind, part_index, evidence, street_tree, streets, *, reviewed=None, profile=None):
    exit_number = EXIT_WAYS.get(oid)
    facade = evidence.get('facade') or ('station' if exit_number else 'platform' if oid in PLATFORM_WAYS else {
        'apartments':'residential', 'residential':'residential', 'commercial':'commercial', 'office':'commercial',
        'temple':'temple', 'school':'civic', 'shed':'warehouse', 'transportation':'civic', 'retail':'shophouse',
        'warehouse':'warehouse', 'industrial':'warehouse', 'train_station':'civic',
    }.get(info.get('building'), 'shophouse' if poly.area < 195 else 'residential'))
    height = number(evidence.get('heightM')) or number(info.get('height'))
    model_id = (reviewed['modelId'] if reviewed else
                f'hamasen-ov-{oid}' if kind in {'overture','ferry-view'} else osm_output_id(oid, kind, part_index))
    photo_levels = number(evidence.get('storeys'))
    review_levels = number(reviewed.get('storeys')) if reviewed else None
    osm_levels = number(info.get('building:levels')) if kind != 'overture' else None
    if photo_levels and review_levels and photo_levels != review_levels:
        raise ValueError(f'{model_id}: facades storeys {photo_levels} conflicts with reviewed storeys {review_levels}')
    if photo_levels:
        levels, basis, confidence = photo_levels, evidence.get('storeysBasis', 'photo'), evidence.get('confidence')
    elif review_levels:
        levels, basis, confidence = review_levels, reviewed['storeysBasis'], reviewed['confidence']
    elif kind == 'ferry-view':
        # The unaudited 24 visual-only ferry silhouettes retain their previous proportions.
        levels, basis, confidence = number(info.get('building:levels')) or (3 if poly.area < 240 else 4), 'schematic', 'schematic'
    elif osm_levels:
        levels, basis, confidence = osm_levels, 'osm', 'verified'
    else:
        default = 1 if facade in {'station','platform','temple','warehouse'} else 2
        levels = profile_storeys(model_id, profile or {}, default)
        basis, confidence = ('street-profile' if profile else 'schematic'), 'schematic'
    if levels > 4 and (basis not in {'registry','osm','photo'} or confidence != 'verified'):
        raise ValueError(f'{model_id}: {levels} storeys require verified registry, OSM or photo evidence')
    tone = evidence.get('tone') or info.get('building:colour') or {
        'station':'station', 'platform':'concrete', 'warehouse':'industrial', 'shophouse':'tile',
        'commercial':'gray-blue', 'temple':'sand', 'civic':'cream', 'residential':'porcelain',
    }.get(facade, 'concrete')
    roof_shape = evidence.get('roofShape') or info.get('roof:shape', 'flat')
    roof_shape = {'gabled':'gable','hipped':'hip','skillion':'shed'}.get(roof_shape, roof_shape)
    roof_shape = roof_shape if roof_shape in {'flat','gable','hip','shed'} else 'flat'
    model = {'id':model_id, 'district':'hamasen', 'name':info.get('name'),
             'polygon':rounded(list(poly.exterior.coords)[:-1]), 'storeys':levels, 'storeysBasis':basis,
             'tone':tone, 'facade':facade, 'roofShape':roof_shape}
    if confidence != 'verified' or basis in {'street-profile','schematic','neighbour','shadow'}:
        model['schematic'] = True
    if info.get('sourceRecovery'):
        model['sourceRecovery'] = True
    if poly.interiors:
        model['holes'] = [rounded(list(r.coords)[:-1]) for r in poly.interiors]
    model['osmId' if kind in {'way','relation'} else 'gersId'] = oid
    if kind == 'relation':
        model['osmType'] = kind
    roof_tone = evidence.get('roofTone') or info.get('roof:colour')
    if roof_tone:
        model['roofTone'] = roof_tone
    if exit_number:
        model.update(stationExit=exit_number, heightM=height or 4.4)
    elif height:
        model['heightM'] = height
    elif facade == 'platform':
        model['heightM'] = 4.6
    elif kind == 'overture':
        model['heightM'] = round(levels*3.12+.18, 2)
    edge_index = frontage_edge(poly, street_tree, streets, evidence.get('frontageFacing'))
    if edge_index is not None:
        model['frontage'] = {'edge': edge_index}
        if depth := number(evidence.get('arcadeDepth')):
            model['frontage']['arcadeDepth'] = depth
    if evidence.get('signText'):
        model['signText'] = evidence['signText']
    return model


def overture_baselines(osm_records, review, legacy_reserve):
    """Resolve reviewed model IDs against the source, independently of the last generation."""
    rows = defaultdict(list)
    seen = set()
    for row in review['overture']:
        if row['modelId'] in seen:
            raise ValueError(f"duplicate Overture modelId: {row['modelId']}")
        seen.add(row['modelId'])
        if row['verdict'] not in {'keep','move','delete'}:
            raise ValueError(f"{row['modelId']}: invalid Overture verdict {row['verdict']}")
        if row['verdict'] != 'delete':
            rows[row['gersId']].append(row)
    osm_shapes = [r[2] for r in osm_records]
    tree = STRtree(osm_shapes)
    result = {}
    for feature in json.loads(OVERTURE.read_text(encoding='utf-8'))['features']:
        prop = feature['properties']
        if prop['id'] not in rows:
            continue
        tags = {'building':prop.get('class') or prop.get('subtype'), 'name':prop.get('name'),
                'building:colour':prop.get('facade_color'), 'roof:colour':prop.get('roof_color'),
                'roof:shape':prop.get('roof_shape') or 'flat'}
        rings = {}
        needs_original = any(row.get('polygon') is None for row in rows[prop['id']])
        if needs_original:
            geom = make_valid(transform(lambda lon,lat: project(lat,lon), shape(feature['geometry'])))
            source_parts = [piece for poly in parts(geom, 'Polygon')
                            if (playable := playable_building(poly)) is not None
                            for piece in parts(playable, 'Polygon')]
            for i, poly in enumerate(source_parts):
                neighbors = [osm_shapes[int(j)] for j in tree.query(poly)]
                overlap = sum(poly.intersection(p).area for p in neighbors)
                source_osm = any(src.get('dataset') == 'OpenStreetMap' for src in prop.get('sources') or [])
                recovered = source_osm or poly.area < 10 or overlap > poly.area*.22
                # R1's partial GERS outlines used the portion outside the overlapping OSM roofs.
                pieces = [poly]
                if overlap > poly.area*.22:
                    uncovered = poly.difference(unary_union(neighbors).buffer(.10))
                    pieces = [p for p in parts(uncovered, 'Polygon') if p.area >= 18 and p.area/p.length >= 1.1]
                for j, piece in enumerate(pieces):
                    for k, prior in enumerate(set_back(piece, legacy_reserve)):
                        index = i+100*j+10000*k
                        key = f"hamasen-ov-{prop['id']}" + (f'-{index}' if index else '')
                        rings[key] = (Polygon(rounded(prior.exterior.coords),
                                              [rounded(hole.coords) for hole in prior.interiors]), recovered)
        for row in rows[prop['id']]:
            key = row['modelId']
            if key in result:
                raise ValueError(f'duplicate reviewed Overture model {key}')
            if row.get('polygon') is not None:
                result[key] = (tags, Polygon(row['polygon'], row.get('holes', [])))
            elif row['verdict'] == 'move' or key not in rings:
                raise ValueError(f'{key}: reviewed footprint cannot be resolved')
            else:
                prior, recovered = rings[key]
                result[key] = ({**tags,'sourceRecovery':recovered}, prior)
    missing = {row['modelId'] for group in rows.values() for row in group}-result.keys()
    if missing:
        raise ValueError(f'Missing reviewed Overture source models: {sorted(missing)}')
    return result


def cap_district_roads(records, facades, review, osm, overture):
    """Resolve protected identities and predict only the loss caused by the surveyed streets."""
    pins = set(review['pinned'])
    poi_ids = {bid for p in json.loads(POIS.read_text())['landmarks'] for bid in p['buildingIds']}
    walls, protected = {}, {}

    def register(ident, source, polygon):
        aliases = {ident, ident.removeprefix('hamasen-')}
        reasons = []
        if aliases & pins:
            reasons.append('pinned')
        if source in MODEL_WAYS:
            reasons.append('model-landmark')
        if aliases & poi_ids:
            reasons.append('poi-landmark')
        if (aliases | {str(source)}) & facades['buildings'].keys():
            reasons.append('facade')
        walls[ident] = polygon
        protected[ident] = reasons

    for oid, _, poly, kind, i in osm:
        register(osm_output_id(oid, kind, i), oid, poly)
    for row in review['overture']:
        if row['verdict'] != 'delete':
            register(row['modelId'], row['gersId'], overture[row['modelId']][1])
    for row in review['houses']:
        register(row['id'], row['id'], Polygon(row['polygon'], row.get('holes', [])))

    def remaining_area(ident, poly, mask):
        if ident.startswith('hamasen-osm-'):
            return sum(piece.area for piece in set_back(poly, mask))
        piece = reviewed_footprint(ident, poly, 'keep', False, Polygon(), mask, set_back,
                                   {'clipped':{}, 'omitted':{}}, house=ident.startswith('hamasen-infill-'))
        return piece.area if piece is not None else 0.

    return limit_street_walls(records, facades['corridors'], walls, protected, remaining_area)


def ferry_background(data, infill, roads, review, exclusions):
    area = Polygon(infill['ferryVisualGround']).difference(PLAY_AREA).buffer(-.04)
    lines = [line for _,_,line in roads]
    reserve = street_reserve(roads, temple_plaza(data))
    source = json.loads(OVERTURE.read_text(encoding='utf-8'))['features']
    picked = []
    deleted_shapes = defaultdict(list)
    for row in review['overture']:
        if row['verdict']=='delete' and row.get('polygon'):
            deleted_shapes[row['gersId']].append(Polygon(row['polygon'], row.get('holes', [])))
    tree = STRtree(lines)
    for feature in source:
        info = feature['properties']
        if (info.get('is_underground')
                or (info.get('level') or 0) < 0 or (info.get('min_height') or 0) > .25):
            continue
        polygon = make_valid(transform(lambda lon,lat:project(lat,lon),shape(feature['geometry'])))
        if not area.intersects(polygon):
            continue
        for p in parts(polygon.intersection(area).difference(reserve),'Polygon'):
            if p.area < 17 or p.area/p.length < .85:
                continue
            if any(p.intersection(q).area > p.area*.12 for q in picked):
                continue
            # R1 reviewed playable model IDs, not their GERS siblings outside the map.
            # Number the v14 visual pieces before applying local masks to keep other IDs stable.
            model_id = f'hamasen-ov-ferry-view-{info["id"]}-{len(picked)}'
            picked.append(p)
            mask = exclusions
            if info['id'] in deleted_shapes:
                mask = unary_union([mask, *deleted_shapes[info['id']]])
            overlap = p.intersection(mask).area
            if overlap > p.area*.2:
                continue
            if overlap > 0:
                p = max(parts(p.difference(mask), 'Polygon'), key=lambda piece: piece.area, default=None)
                if p is None or p.area < 17 or p.area/p.length < .85:
                    continue
            model = building_model(info['id'], {'building:levels':info.get('num_floors')}, p, 'ferry-view', 0, {}, tree, lines)
            model.update(id=model_id, visualOnly=True)
            yield model


def district_roads(data):
    original, extension = [], []
    for way in data['ways']:
        oid, info, ps = way['id'], way['tags'], coords(way)
        kind = info.get('highway')
        if kind not in STREET_WIDTHS or len(ps) < 2 or underground(info):
            continue
        if info.get('oneway') == '-1':
            ps.reverse()
        line = LineString(ps)
        for output, geometry, suffix in ((original, line.intersection(ORIGINAL_DISTRICT), ''),
                                        (extension, line.intersection(SOUTH_EXTENSION).difference(ORIGINAL_DISTRICT), '-south')):
            for i, part in enumerate(parts(geometry, 'LineString')):
                if part.length < .5:
                    continue
                if line.project(Point(part.coords[0])) > line.project(Point(part.coords[-1])):
                    part = part.reverse()
                road = {'id': f'hamasen-osm-{oid}'+suffix+(f'-{i}' if i else ''), 'kind': kind, 'name': info.get('name'),
                        'width': number(info.get('width')) or STREET_WIDTHS[kind], 'points': rounded(part.coords),
                        'tunnel': False, 'bridge': info.get('bridge') == 'yes', 'osmId': oid, 'district': 'hamasen'}
                for key in ('sidewalk', 'surface'):
                    if value := info.get(key):
                        road[key] = value
                output.append((road, info, part))
    return original + extension


def district(data, infill=None, *, review=None, report=None, exclusions=None, corridors=None, measured=False, generated_shore=None):
    originals = district_roads(data)
    # Graph and bus generators replay the already generated context.
    if infill is None:
        context = json.loads(STRUCTURE.read_text())['context']
        if context['hamasen'].get('measuredWidths'):
            # Keep the saved navigation sampling on the original W2 centreline.
            # Additional vertices marking a kerb taper belong only to the road surface.
            shore = ferry_roads(data, json.loads(INFILL.read_text()))
            base = corridor_road_records([*originals, *shore], json.loads(FACADES.read_text())['corridors'])
            emitted = {r['id']:r for r in context['roads'] if r.get('district') == 'hamasen'}
            originals = [(emitted[r['id']], tags, LineString(r['points'])) for r,tags,_ in base
                         if not r.get('visualOnly')]
        return [b for b in context['background'] if b.get('district') == 'hamasen' and not b.get('visualOnly')], originals
    review = review if review is not None else json.loads(AERIAL_REVIEW.read_text())
    report = report if report is not None else {'clipped':{},'omitted':{}}
    pins = set(review['pinned'])
    facades = json.loads(FACADES.read_text(encoding='utf-8'))
    corridors = corridors if corridors is not None else facades['corridors']
    shore = list(ferry_roads(data,infill))
    plaza = temple_plaza(data)
    prior_reserve = legacy_street_reserve([*originals,*shore],plaza)
    osm = list(osm_buildings(data))
    original = overture_baselines(osm, review, prior_reserve)
    converted = corridor_road_records([*originals,*shore],corridors,measured=measured)
    report['widthCaps'] = []
    if measured:
        converted, report['widthCaps'] = cap_district_roads(converted, {**facades, 'corridors':corridors}, review, osm, original)
    if generated_shore is not None:
        generated_shore.extend(rec for rec in converted if rec[0].get('visualOnly'))
    road_segments = [record for record in converted if not record[0].get('visualOnly')]
    street_records = [(road, LineString(road['points'])) for road, _, _ in road_segments
                      if road['kind'] in VEHICLE_KINDS | {'pedestrian'}]
    streets = [line for _, line in street_records]
    street_tree = STRtree(streets)
    profiles = {way:record['storeysProfile'] for record in facades['corridors'].values()
                for way in record.get('osmWayIds', []) if record.get('storeysProfile')}
    if exclusions is None:
        exclusions = effective_exclusions(review, osm)
    reserve = street_reserve(converted,plaza)
    buildings = []

    def append(oid, tags, poly, kind, index, row=None):
        model_id = row['modelId'] if row else osm_output_id(oid,kind,index)
        evidence = facade_record(facades['buildings'], model_id, oid)
        nearest, _ = street_records[int(street_tree.nearest(poly))]
        buildings.append(building_model(oid, tags, poly, kind, index, evidence, street_tree, streets,
                                        reviewed=row, profile=profiles.get(nearest['osmId'])))

    for oid, tags, poly, kind, i in osm:
        current_id = osm_output_id(oid, kind, i)
        osm_exclusion_check(current_id, poly, exclusions)
        authored = oid in MODEL_WAYS or oid in EXIT_WAYS
        old = [poly] if authored else list(set_back(poly, prior_reserve))
        new = [poly] if authored else list(set_back(poly, reserve))
        numbered = match_osm_pieces(old, new)
        for j, prior in enumerate(old):
            model_id = osm_output_id(oid, kind, i+10000*j)
            alias = model_id.removeprefix('hamasen-')
            check_osm_loss(alias if alias in pins else model_id, prior, numbered.get(j), pins, report)
        for j, part in sorted(numbered.items()):
            osm_exclusion_check(current_id, part, exclusions)
            append(oid, tags, part, kind, i+10000*j)
    for row in review['overture']:
        model_id = row['modelId']
        if row['verdict'] == 'delete':
            if model_id in pins:
                raise ValueError(f'{model_id}: cannot delete pinned Overture building')
            report['omitted'][model_id] = {'reason':'review-delete'}
            continue
        tags, poly = original[model_id]
        piece = reviewed_footprint(model_id, poly, row['verdict'], model_id in pins, exclusions, reserve, set_back, report)
        if piece is not None:
            append(row['gersId'], tags, piece, 'overture', 0, row)
    return buildings, road_segments


def apply_road_markings(roads, corridors):
    """Use the parent OSM way for district, ferry and clipped outside segments alike."""
    owners = {}
    for key, corridor in corridors.items():
        for way in corridor.get('osmWayIds', []):
            if way in owners:
                raise ValueError(f'OSM way {way} belongs to multiple corridors')
            owners[way] = (key, corridor)
    for road in roads:
        parent = road.get('osmId')
        if parent is None and road['id'].startswith('osm-'):
            stem = road['id'].split('-', 2)[1]
            if stem.isdecimal():
                parent = int(stem)
        unmarked_lane = road['kind'] == 'service' or (not road.get('name') and
                            road['kind'] in {'living_street', 'residential', 'unclassified'})
        if road.pop('corridorId', None) is not None:
            road.pop('specialMarkings', None)
            for key in ('marking','parkingLane','use'):
                road.pop(key,None)
        if parent in owners:
            key, corridor = owners[parent]
            road['corridorId'] = key
            road['specialMarkings'] = list(corridor.get('specialMarkings', []))
            for field in ('parkingLane','use'):
                if field in corridor:road[field]=corridor[field]
            if 'marking' in corridor:
                road['marking'] = corridor['marking']
                continue
        if unmarked_lane:
            road['marking'] = 'none'


def rail_platform_limits(data):
    """Extend the C14 boarding surface sideways to the adjacent track, keeping its mapped endpoints."""
    limits = []
    for way in data['ways']:
        info = way['tags']
        if (info.get('light_rail') != 'yes' or 'platform' not in (info.get('public_transport'), info.get('railway'))
                or underground(info)):
            continue
        points = coords(way)
        if len(points) < 2:
            continue
        if len(points) < 4 or points[0] != points[-1]:
            limits.append(LineString(points).buffer(2.5, cap_style='flat'))
            continue
        platform = Polygon(points)
        limits.append(platform)
        ring = list(platform.minimum_rotated_rectangle.exterior.coords)
        edges = sorted((LineString([a,b]) for a,b in zip(ring,ring[1:])), key=lambda edge: -edge.length)
        limits.extend(edge.buffer(2.5, cap_style='flat') for edge in edges[:2])

    if 'railCrossings' not in data and not limits:
        # The 2026-11 extract omitted platform ways. These four surveyed OSM nodes mark
        # the two track-facing platform edges (not the staggered station roof outlines).
        # Way 526535917: nodes 5120088945/5120088944; way 1247688189: 11598558663/11598558662.
        for a,b in [((22.6214274,120.2757920),(22.6217538,120.2759352)),
                    ((22.6214478,120.2757356),(22.6217742,120.2758786))]:
            limits.append(LineString([project(*a),project(*b)]).buffer(2.5, cap_style='flat'))
    return unary_union(limits)


def rail_crossing_nodes(data):
    if 'railCrossings' in data:
        return [(Point(project(*n['ll'])), n['railway']) for n in data['railCrossings']]
    # The frozen backdrop map includes the tagged crossing nodes on both tracks at C14.
    import gzip
    with gzip.open(ROOT/'data/sources/hamasen/rail-backdrop.osm.gz') as source:
        nodes = ET.parse(source).getroot().iterfind('node')
        return [(Point(project(float(n.attrib['lat']), float(n.attrib['lon']))), tag)
                for n in nodes if (tag := tags(n, {'railway'}).get('railway')) in {'crossing','level_crossing'}]


def rail_bed_runs(length, paved):
    """Partition a linear-reference interval, joining sub-centimetre gaps before output rounding."""
    merged = []
    for a,b in sorted(paved):
        lo,hi = max(0.,a), min(length,b)
        if hi-lo <= .01:
            continue
        lo = 0. if lo < .01 else lo
        hi = length if length-hi < .01 else hi
        if merged and lo <= merged[-1][1]+.01:
            merged[-1] = (merged[-1][0],max(hi,merged[-1][1]))
        else:
            merged.append((lo,hi))
    cursor = 0.
    for lo,hi in merged:
        if cursor < lo:
            yield cursor,lo,'grass'
        yield lo,hi,'paved'
        cursor = hi
    if cursor < length:
        yield cursor,length,'grass'


def district_rails(data, context_roads=()):
    """Split each original rail part at platform ends and same-level path/road edges."""
    platforms = rail_platform_limits(data)
    crossings = rail_crossing_nodes(data)
    output_roads = defaultdict(list)
    for road in context_roads:
        if road.get('osmId') is not None and not road.get('bridge') and not road.get('tunnel'):
            output_roads[road['osmId']].append((LineString(road['points']),road))
    road_ways = []
    for way in data['ways']:
        info = way['tags']
        if (info.get('highway') in STREET_WIDTHS and len(way['ll']) >= 2 and info.get('area') != 'yes'
                and info.get('bridge', 'no') == 'no' and info.get('tunnel','no') == 'no'):
            road_ways.append((way, LineString(coords(way))))
    tree = STRtree([line for _,line in road_ways])
    rails = []
    for way in data['ways']:
        info = way['tags']
        kind = info.get('railway')
        if kind not in RAIL_KINDS or underground(info):
            continue
        line = LineString(coords(way))
        district_parts = list(parts(line.intersection(DISTRICT), 'LineString'))
        if not district_parts:
            continue
        # Historic park sidings have no active LRT boarding platform. Their documented
        # crossings are paved and the intervening lengths use the requested grass surface.
        paved = list(parts(line.intersection(platforms),'LineString')) if kind == 'light_rail' and info.get('layer','0') == '0' else []
        tagged = [(pt,tag) for pt,tag in crossings if line.distance(pt) < .03]
        covered = set()
        for idx in tree.query(line, predicate='intersects'):
            road, street = road_ways[int(idx)]
            road_tags = road['tags']
            for hit in parts(line.intersection(street), 'Point'):
                markers = {j for j,(pt,_) in enumerate(tagged) if pt.distance(hit) < .03}
                # The wooden C14 passage has layer=-1 but shares five explicitly tagged
                # railway=crossing nodes. A mere plan intersection on another layer is insufficient.
                if not markers and road_tags.get('layer','0') != info.get('layer','0'):
                    continue
                covered.update(markers)
                width = number(road_tags.get('width')) or STREET_WIDTHS[road_tags['highway']]
                for segment, record in output_roads[road['id']]:
                    if segment.distance(hit) < .05:
                        width = record['width']
                        break
                strip = street.buffer(width/2, cap_style='flat', join_style='mitre')
                for crossing in parts(line.intersection(strip), 'LineString'):
                    if crossing.distance(hit) < .03:
                        # Keep only the component that actually crosses this street.
                        paved.append(crossing)
        for j,(pt,tag) in enumerate(tagged):
            if j not in covered:
                # Isolated mapped node without a crossing way in the frozen extract.
                crossing = pt.buffer(STREET_WIDTHS['footway' if tag=='crossing' else 'residential']/2)
                paved.extend(parts(line.intersection(crossing),'LineString'))
        spans = [sorted(line.project(Point(p.coords[k])) for k in (0,-1)) for p in paved]
        for i, segment in enumerate(district_parts):
            if segment.length <= 1:
                continue
            start = line.project(Point(segment.coords[0]))
            forward = line.project(Point(segment.coords[-1])) >= start
            local = ((a-start,b-start) if forward else (start-b,start-a) for a,b in spans)
            base = f'hamasen-rail-{way["id"]}-{i}'
            for j,(lo,hi,bed) in enumerate(rail_bed_runs(segment.length,local)):
                points = rounded(substring(segment,lo,hi).coords)
                rails.append({'id':base if j==0 else f'{base}-bed-{j}', 'kind':kind,
                              'trackbed':bed, 'points':points})
    return rails


def add_context(structure, data, buildings, road_segments, infill, review, exclusions, report, corridors, *, shore_roads=None):
    context = structure['context']
    background = {row['id']: row for row in context['background'] if not row['id'].startswith(('hamasen-osm-', 'hamasen-ov-', 'hamasen-infill-'))}
    legacy = {row['id']: row for row in background.values() if row.get('district') == 'hamasen'}
    managed_osm = {f'osm-{oid}' for oid, _, _, kind, _ in osm_buildings(data) if kind == 'way'}
    measured = report['corridorWidths'] == 'on'
    if shore_roads is None:
        shore_roads = list(ferry_roads(data,infill))
    reserves = street_reserve([*road_segments,*shore_roads], temple_plaza(data))
    for old_id, old in list(background.items()):
        if not old_id.startswith('osm-') or not DISTRICT.intersects(Polygon(old['polygon'])):
            continue
        if old_id in managed_osm:
            legacy[old_id] = background.pop(old_id)
        elif old_id.split('-')[1].isdigit() and int(old_id.split('-')[1]) not in MODEL_WAYS:
            poly = Polygon(old['polygon'], old.get('holes', []))
            osm_exclusion_check(old_id, poly, exclusions)
            if poly.intersects(reserves):
                del background[old_id]
                pieces = list(set_back(poly, reserves))
                if old_id in review['pinned']:
                    check_osm_loss(old_id, poly, pieces[0] if pieces else None, review['pinned'], report)
                for i, piece in enumerate(pieces):
                    id = f'{old_id}-setback-{i}' if i else old_id
                    background[id] = {**old, 'id':id, 'polygon':rounded(list(piece.exterior.coords)[:-1]),
                                      'holes':[rounded(list(ring.coords)[:-1]) for ring in piece.interiors]}
    for model in buildings:
        old_id = f'osm-{model.get("osmId")}'
        if model['id'] == f'hamasen-osm-{model.get("osmId")}' and (old_id in legacy or old_id in review['pinned']):
            original = {key:value for key,value in legacy.get(old_id, {}).items()
                        if key not in {'frontage','holes','shopfronts','sharedWalls','heightM','schematic','storeysBasis','_inferredStoreys'}}
            background[old_id] = {**original, **model, 'id':old_id}
        else:
            background[model['id']] = model
    context['background'] = list(background.values())
    stored_outside = context.get('hamasen',{}).get('layoutReport',{}).get('outsideSources',{})
    roads = [r for r in context['roads'] if not r['id'].startswith('hamasen-osm-') and r.get('sourceRoadId') not in stored_outside]
    roads.extend(stored_outside.values())
    replacement_way_ids = {f'osm-{r["osmId"]}' for r, _, _ in road_segments}
    retained = []
    for road in roads:
        if road['id'].split('-outside-')[0] not in replacement_way_ids:
            retained.append(road)
            continue
        line = LineString(road['points'])
        if not DISTRICT.intersects(line):
            retained.append(road)
            continue
        outside = list(parts(line.difference(DISTRICT), 'LineString'))
        base_id = road['id'] if '-outside-' in road['id'] else road['id']+'-outside'
        for i, line in enumerate(outside):
            if line.length > .25:
                segment_id = base_id if len(outside)==1 and '-outside-' in road['id'] else f'{base_id}-{i}'
                retained.append({**road, 'id':segment_id, 'points':rounded(line.coords)})
    # The picture continues south of the collision boundary.
    if measured:
        outside,keep = [],[]
        neighbors = [r for r,_,_ in [*road_segments,*shore_roads]]
        owners = {w:key for key,c in corridors.items() if 'kerbM' in c for w in c.get('osmWayIds',[])}
        for road in retained:
            base,sep,_ = road['id'].partition('-outside-')
            way = int(base[4:]) if sep and base.startswith('osm-') and base[4:].isdigit() else None
            if way not in owners:
                keep.append(road)
                continue
            report.setdefault('outsideSources',{})[road['id']] = dict(road)
            outside.extend(outside_road_sections({**road,'osmId':way},owners[way],neighbors))
        retained = [*keep,*outside]
    context['roads'] = [*retained, *(r for r,_,_ in road_segments), *(r for r,_,_ in shore_roads)]
    apply_road_markings(context['roads'], corridors)
    rails = district_rails(data, context['roads'])
    ground = []
    for way in data['ways']:
        info = way['tags']
        points = coords(way)
        if (kind := ground_kind(info)) and len(points) >= 4 and points[0] == points[-1]:
            for surface in parts(make_valid(Polygon(points)).intersection(DISTRICT), 'Polygon'):
                if surface.area > 4:
                    ground.append({'kind':kind, 'polygon':rounded(list(surface.exterior.coords)[:-1])})
    ground.append({'kind':'paving','polygon':infill['waterfrontPavement']})
    ground.extend({'kind':'paving','polygon':polygon} for polygon in infill.get('quayPaving', []))
    ground.extend({'id':entry['id'], 'kind':entry['ground'], 'polygon':entry['polygon'],
                   **{k:entry[k] for k in ('rowAxis','stalls','canopy') if k in entry}}
                  for entry in review['exclusions'] if entry['ground'] is not None)
    context['hamasen'] = {'measuredWidths':measured, 'layoutReport':report, 'ferryVisualGround':infill['ferryVisualGround'],'ferryHarbor':infill['ferryHarbor'],'ferryLand':infill['ferryLand'],'polygon': rounded(list(DISTRICT.exterior.coords)[:-1]), 'rails': rails, 'ground':ground,
        **{key:rounded(project(*row['ll']) for row in rows) for key, rows in data.get('contextPoints', {}).items()}}
    structure['sources']['hamasen'] = {**data['source'], 'file': str(SNAPSHOT.relative_to(ROOT)),
                                      'sha256': hashlib.sha256(SNAPSHOT.read_bytes()).hexdigest()}
    structure['sources']['hamasen']['aerialReview'] = {'file':str(AERIAL_REVIEW.relative_to(ROOT)),
                                                   'sha256':hashlib.sha256(AERIAL_REVIEW.read_bytes()).hexdigest()}
    if OVERTURE.exists():
        structure['sources']['hamasen']['overture'] = {**json.loads(OVERTURE.read_text(encoding='utf-8'))['source'],
            'file':str(OVERTURE.relative_to(ROOT)), 'sha256':hashlib.sha256(OVERTURE.read_bytes()).hexdigest()}
    if FACADES.exists():
        structure['sources']['hamasen']['facades'] = {'file':str(FACADES.relative_to(ROOT)),
            'sha256':hashlib.sha256(FACADES.read_bytes()).hexdigest()}
    return structure


def ground_footprint(model):
    footprint = Polygon(model['polygon'], model.get('holes', []))
    return footprint.difference(unary_union([arcade_strip(model, edge, depth, start=-.06, pad_u=.08) for edge, depth in arcade_edges(model)]))


def arcade_piers(model):
    """Reserve the column envelopes used by the district collision builder."""
    placed = []
    cuts = arcade_edges(model)
    cut_frames = [(e, d, *frontage_frame(model, e)) for e, d in cuts]
    ring = model['polygon']
    winding = 1 if Polygon(ring).exterior.is_ccw else -1
    cut_axes = []
    for e, d, length, _ in cut_frames:
        a, b = ring[e], ring[(e+1) % len(ring)]
        tx, tz = (b[0]-a[0])/length, (b[1]-a[1])/length
        nx, nz = -winding*tz, winding*tx
        cut_axes.append((e, d, a, tx, tz, nx, nz, length))
    for edge, _, length, at in cut_frames:
        count = max(1, math.floor(length/4.6+.5))
        shops = [s for s in model.get('shopfronts', []) if s['edge'] == edge]
        for i in range(count+1):
            along = max(.26, min(length-.26, length*i/count))
            shop = next((s for s in shops if abs(along-s['along']) < min(s['width']/2-.28, 1.35)), None)
            if shop:
                side = -1 if along < shop['along'] else 1
                along = max(.26, min(length-.26, shop['along']+side*(shop['width']/2+.06)))
            centre = at(along, .25)
            if any(math.dist(centre, p) < .85 for p in placed):
                continue
            # Mirror walk-world.ts: never drop a pier inside another cut's walking lane on the same building.
            if any(oe != edge and .2 < (centre[0]-oa[0])*otx+(centre[1]-oa[1])*otz < ol-.2
                   and .55 < (centre[0]-oa[0])*onx+(centre[1]-oa[1])*onz < od-.15
                   for oe, od, oa, otx, otz, onx, onz, ol in cut_axes):
                continue
            placed.append(centre)
            yield Polygon([at(along+u, .25+v) for u,v in [(-.225,-.225),(.225,-.225),(.225,.225),(-.225,.225)]])


def district_solid(buildings, *, margin=.30):
    buildings = [b for b in buildings if not b.get('visualOnly') and b.get('osmId') not in MODEL_WAYS]
    footprints = [ground_footprint(b) for b in buildings]
    piers = [pier for b in buildings for pier in arcade_piers(b)]
    # Landmarks have bespoke openings and decks. Their pads are support, not walls.
    return unary_union([*footprints, *piers, *landmark_polygons(ROOT, margin=0, walking=True)]).buffer(margin)


def add_arcade_network(buildings, road_segments, nodes, street_nodes, node_at, edge, clear):
    corridors = json.loads(FACADES.read_text())['corridors']
    arcade_ways = {way for c in corridors.values() if c.get('arcade', {}).get('present')
                   for way in c['osmWayIds']}
    streets = [(r, line) for r, _, line in road_segments if r.get('osmId') in arcade_ways and not r['bridge']]
    if not streets:
        return [], []
    street_names = {r['id']:r['name'] for r, _, _ in road_segments}
    names_by_way = {r['osmId']:r['name'] for r, _, _ in road_segments}
    road_index = STRtree([line for _, line in streets])
    spans = []
    for b in buildings:
        front = b.get('frontage', {})
        edge_roads = {item['edge']:item.get('roadId') for item in front.get('extraArcadeEdges', [])}
        if front.get('cornerArcadeDepth'):
            edge_roads[front['cornerEdge']] = front.get('cornerRoadId')
        if front.get('arcadeDepth'):
            edge_roads[front['edge']] = front.get('roadId')
        for face, depth in arcade_edges(b):
            length, at = frontage_frame(b, face)
            centre = at(length/2, 0)
            road_id = edge_roads.get(face) or ''
            street = street_names.get(road_id)
            if not street and road_id.startswith('hamasen-osm-'):
                # A ferry frontage can face the visual continuation of the same OSM way.
                way = road_id.removeprefix('hamasen-osm-').split('-')[0]
                street = names_by_way.get(int(way)) if way.isdecimal() else None
            if not street:
                # Older structures did not record a road ID on secondary faces.
                options = []
                outward = at(length/2, -1)
                for i in road_index.query(Point(centre).buffer(24)):
                    road, line = streets[int(i)]
                    target = line.interpolate(line.project(Point(centre)))
                    distance = target.distance(Point(centre))
                    if distance > .1 and ((target.x-centre[0])*(outward[0]-centre[0]) +
                            (target.y-centre[1])*(outward[1]-centre[1])) >= .55*distance:
                        options.append((distance, road['name']))
                if not options:
                    continue
                street = min(options)[1]
            ends = [.48, length-.48]
            while ends[0]+1 < ends[1] and not clear(at(ends[0], depth*.55), at(ends[1], depth*.55)):
                ends[0] += .20
                ends[1] -= .20
            points = tuple(at(u, depth*.55) for u in ends)
            if ends[1]-ends[0] < 1 or not clear(*points):
                continue
            shops = []
            for shop in b.get('shopfronts', []):
                if shop['edge'] == face and ends[0] < shop['along'] < ends[1]:
                    stand = shop.get('stand') or at(shop['along'], depth*.55)
                    if clear(points[0], stand) and clear(stand, points[1]):
                        shops.append((shop['along'],stand))
            spans.append((b['id'], street, face, points, shops))

    endpoints = [p for _, _, _, ends, _ in spans for p in ends]
    index = STRtree([Point(p) for p in endpoints])
    links = {}
    adjacent = defaultdict(set)
    for k, p in enumerate(endpoints):
        i = k//2
        a, street, _, (p0, p1), _ = spans[i]
        options = []
        for j in index.query(Point(p).buffer(4.2)):
            j = int(j)
            b, other_street, _, (q0, q1), _ = spans[j//2]
            q = endpoints[j]
            if i == j//2 or (a != b and (street != other_street or math.dist(p, q) > 3)):
                continue
            dx, dz = p1[0]-p0[0], p1[1]-p0[1]
            ex, ez = q1[0]-q0[0], q1[1]-q0[1]
            parallel = (dx*ex+dz*ez)/(math.hypot(dx,dz)*math.hypot(ex,ez))
            if a != b:
                along = dx*(q[0]-p[0])+dz*(q[1]-p[1])
                across = abs(dx*(q[1]-p[1])-dz*(q[0]-p[0]))/math.hypot(dx,dz)
                if abs(parallel) < .87 or across > 1.15 or (k%2 == j%2) == (parallel > 0) or along*(1 if k%2 else -1) < 0:
                    continue
            if clear(p, q):
                options.append((math.dist(p, q), j))
        if options:
            links[k] = min(options)[1]
    joins = [(k, j) for k, j in links.items() if k < j and links.get(j) == k]
    for k, j in joins:
        adjacent[k//2].add(j//2)
        adjacent[j//2].add(k//2)

    street_ids = sorted(street_nodes)
    street_points = [nodes[n]['p'][::2] for n in street_ids]
    street_tree = STRtree([Point(p) for p in street_points])
    groups, arcade_links = [], []
    seen = set()
    for first in range(len(spans)):
        if first in seen:
            continue
        group, queue = {first}, [first]
        while queue:
            for n in sorted(adjacent[queue.pop()] - group):
                group.add(n)
                queue.append(n)
        seen.update(group)
        occupied = sorted({spans[i][0] for i in group})
        if len(occupied) < 2 and sum(math.dist(*spans[i][3]) for i in group) < 10:
            continue
        group_ends = [k for i in sorted(group) for k in (2*i, 2*i+1)]
        joined = {k for pair in joins if pair[0]//2 in group for k in pair}
        exits = [k for k in group_ends if k not in joined] or [group_ends[0], group_ends[-1]]
        access = []
        for k in exits:
            p, q = endpoints[k], endpoints[k^1]
            length = math.dist(p, q)
            options = []
            # End piers and corner splays can block a diagonal from the
            # centreline endpoint. Try adjacent openings within the span.
            for offset in (0, .85, 1.50, 2.15, 3.0, 4.0, 6.0, 9.0, 12.0, 16.0, 22.0):
                if offset > length*.75:
                    break
                fraction = offset/length
                approach = tuple(a+(b-a)*fraction for a,b in zip(p,q))
                for j in street_tree.query(Point(approach).buffer(22)):
                    j = int(j)
                    options.append((offset+math.dist(approach, street_points[j]), offset, j, approach))
            for _, offset, j, p in sorted(options):
                if clear(p, street_points[j]):
                    order = length-offset if k%2 else offset
                    access.append((k//2, order, p, street_ids[j]))
                    break
        if len(access) < 2:
            continue
        endpoint_ids = {k:node_at(endpoints[k], exact=True) for k in group_ends}
        entries = [(i, order, node_at(p, exact=True), n) for i,order,p,n in access]
        new_edges = []
        for i in sorted(group):
            p, q = spans[i][3]
            interior = [(math.dist(p, spot), node_at(spot, exact=True)) for _,spot in spans[i][4]]
            interior.extend((order, n) for span,order,n,_ in entries if span == i)
            ordered = [endpoint_ids[2*i], *(n for _,n in sorted(interior)), endpoint_ids[2*i+1]]
            new_edges.extend(zip(ordered, ordered[1:]))
        new_edges.extend((endpoint_ids[k], endpoint_ids[j]) for k,j in joins if k//2 in group)
        new_edges.extend((entry, street) for _,_,entry,street in entries)
        for a, b in new_edges:
            if edge(a, b, 'footway'):
                arcade_links.append([a, b])
        groups.append({'buildings':occupied, 'street':spans[first][1], 'entrances':[n for _,_,n,_ in entries]})
    return groups, arcade_links


def add_graph(graph, data, buildings, road_segments):
    if 'v12' in graph:
        raise ValueError('Build the district on the base graph, then apply the v12 bus patches.')
    terrain = Terrain()
    nodes, edges, kinds = graph['nodes'], graph['edges'], graph['edgeKind']
    anchors = graph['anchors']
    previous = graph.pop('hamasen', None)
    graph.pop('hamasenPois', None)
    if previous:
        del nodes[previous['baseNodes']:]
        del edges[previous['baseEdges']:]
        del kinds[previous['baseEdges']:]
        graph['stats'].update(previous['baseStats'])
        for key in list(anchors):
            if key.startswith('hamasen-'):
                del anchors[key]
    base_stats = {key: graph['stats'][key] for key in ('nodes', 'edges', 'totalLength')}
    base_nodes, base_edges = len(nodes), len(edges)
    # Match old graph positions without reassigning their IDs or changing campus bus references.
    old_tree = cKDTree([(node['p'][0], node['p'][2]) for node in nodes])
    recent = {}
    pairs = {tuple(sorted((a, b))) for a, b, _ in edges}
    source_edges = []

    def node_at(point, *, exact=False):
        x, z = map(lambda v: round(v, 2), point)
        key = x, z
        if key in recent:
            return recent[key]
        d, idx = old_tree.query(key)
        if d < (.012 if exact else .55) and abs(nodes[idx]['p'][1]-terrain.y(x, z)) < .25:
            recent[key] = int(idx)
            return int(idx)
        idx = len(nodes)
        nodes.append({'id': idx, 'p': [x, round(terrain.y(x, z), 2), z]})
        recent[key] = idx
        return idx

    def edge(a, b, kind):
        key = tuple(sorted((a, b)))
        if a == b or key in pairs:
            return
        edges.append([a, b, round(math.dist(nodes[a]['p'], nodes[b]['p']), 2)])
        kinds.append(kind)
        pairs.add(key)
        return True

    def node_point(oid):
        return project(*data['points'][str(oid)]['ll'])

    def anchor(key, node, label, source, **extras):
        anchors[key] = {'node': node, 'label': label, 'source': source, **extras}

    from hamasen_bus_alignment import terminal_layout
    road_nodes = {}
    veh_p = set()
    walk_p = set()
    crossing_point = Point(node_point(7274325309))
    solid = district_solid(buildings)
    by_road = defaultdict(list)
    stops = {}
    for name, oid in STOP_WAYS.items():
        segments = [seg for seg in road_segments if seg[0]['osmId'] == oid and not seg[0]['bridge']
                    and seg[0]['kind'] in VEHICLE_KINDS and seg[1].get('access') not in EXCLUDED_ACCESS]
        road_id, axis, wait, extras = terminal_layout(name, node_point(STOP_POINTS[name]), segments, solid)
        by_road[road_id].append((name, axis))
        stops[name] = wait, extras
    # The south road marked through the ferry hall is intentionally absent
    # from the road graph; the authored sidewalk is its public approach.
    south_solid = unary_union([solid, *(Polygon(b['polygon']) for b in buildings if b.get('osmId') == 205060865)])

    def add_streets(segments, *, clear_footprints=False):
        for road, info, line in segments:
            kind, oid = road['kind'], road['osmId']
            if info.get('access') in EXCLUDED_ACCESS or road['bridge']:
                continue
            breaks = {0.0, line.length}
            for name, point in by_road[road['id']]:
                where = line.project(point)
                breaks.add(where)
                road_nodes[name] = node_at(line.interpolate(where).coords[0], exact=True)
            if oid == 239205291:
                breaks.add(line.project(crossing_point))
            positions = sorted(breaks)
            travel = kind in VEHICLE_KINDS and info.get('motor_vehicle') not in EXCLUDED_ACCESS and info.get('motorcar') not in EXCLUDED_ACCESS
            if not travel and info.get('foot') in EXCLUDED_ACCESS:
                continue
            for start, end in zip(positions, positions[1:]):
                segment = substring(line, start, end)
                ids = [node_at(p) for p in densify(list(segment.coords))]
                (veh_p if travel else walk_p).update(ids)
                for a, b in zip(ids, ids[1:]):
                    if a == b:
                        continue
                    if clear_footprints or oid == TEMPLE_PLAZA:
                        path = LineString([(nodes[n]['p'][0], nodes[n]['p'][2]) for n in (a,b)])
                        if path.intersects(south_solid if clear_footprints else solid):
                            continue
                    classification = kind if travel or kind not in VEHICLE_KINDS else 'footway'
                    edge(a, b, classification)
                    source_edges.append({'from': a, 'to': b, 'osmWayId': oid, 'kind': classification,
                                         'oneway': info.get('oneway') in {'yes', '-1', '1', 'true'}})

    add_streets(row for row in road_segments if '-south' not in row[0]['id'])
    if set(road_nodes) != set(STOP_WAYS):
        raise ValueError('Missing vehicle approaches for Hamasen bus stops')

    def walk_link(p, choices, *, max_distance=30, exact=True):
        idx = node_at(p, exact=exact)
        ranked = sorted((math.dist(p, (nodes[n]['p'][0], nodes[n]['p'][2])), n) for n in choices if n != idx)
        if idx in choices:
            return idx
        for distance, n in ranked:
            _, _, z = nodes[n]['p']
            x = nodes[n]['p'][0]
            if distance > max_distance:
                break
            if abs(terrain.y(*p)-nodes[n]['p'][1]) < 2 and not LineString([p, (x, z)]).intersects(solid):
                edge(idx, n, 'anchor-link')
                return idx
        raise ValueError(f'Hamasen pedestrian approach at {p} lacks a clear street link')

    east = min((i for i in range(base_nodes) if nodes[i]['p'][0] > 288),
               key=lambda i: math.dist((nodes[i]['p'][0], nodes[i]['p'][2]), (290.54, 226.99)))
    anchor('hamasen-east-link', east, '西子灣隧道東口外', 'OSM way 310675368')
    exit_1 = walk_link((700.0, 489.4), veh_p|walk_p)
    exit_2 = walk_link(node_point(6409381015), veh_p|walk_p)
    anchor('hamasen-exit-1', exit_1, '哈瑪星站 1 號出口', 'OSM node 3153721082 and way 310011987')
    anchor('hamasen-exit-2', exit_2, '哈瑪星站 2 號出口', 'OSM node 6409381015 and way 303165537')
    if str(RAIL_PARK_POINT) in data['points']:
        park = walk_link(node_point(RAIL_PARK_POINT), veh_p|walk_p)
        anchor('hamasen-rail-park', park, '哈瑪星鐵道園區前場', 'OSM node 11598582446 on way 914410234')
    stop_labels = {'hamasen-orange-stop': '哈瑪星站 1 號出口・橘1延', 'hamasen-campus-stop': '哈瑪星站 2 號出口・校園公車'}
    for name, oid in STOP_POINTS.items():
        p, stop_fields = stops[name]
        idx = walk_link(p, veh_p|walk_p)
        anchor(name, idx, stop_labels[name], f'OSM node {oid}', roadNode=road_nodes[name], **stop_fields)
    # Add the extension after the existing approaches so saved bus node
    # sequences and the original town graph retain their IDs.
    add_streets((row for row in road_segments if '-south' in row[0]['id']), clear_footprints=True)
    # The ferry hall interrupts the mapped sidewalk farther north. Join its
    # south-side segment to the adjacent living street at the open forecourt.
    ferry_walk = recent[(365.95, 734.72)]
    ferry_street = recent[(372.84, 734.30)]
    if not solid.intersects(LineString([nodes[n]['p'][::2] for n in (ferry_walk, ferry_street)])):
        edge(ferry_walk, ferry_street, 'footway')
    plaza = temple_plaza(data)
    centre = plaza.difference(solid).representative_point()
    if not centre.is_empty:
        p = centre.coords[0]
        for n in sorted(walk_p | veh_p):
            q = nodes[n]['p'][::2]
            if (centre.distance(Point(q)) <= 24 and plaza.buffer(.05).covers(LineString([p, q]))
                    and not solid.intersects(LineString([p, q]))):
                edge(node_at(p, exact=True), n, 'footway')
    # A clipped spur or a private entrance with no measured public connection stays
    # visible in the street context. The route graph only keeps paths joined to campus.
    neighbors = defaultdict(list)
    for a, b, _ in edges:
        neighbors[a].append(b)
        neighbors[b].append(a)
    connected = set(range(base_nodes))
    pending = list(range(base_nodes))
    while pending:
        for n in neighbors[pending.pop()]:
            if n not in connected:
                connected.add(n)
                pending.append(n)
    keep = {old: new for new, old in enumerate(sorted(connected))}
    for name, entry in anchors.items():
        for key in ('node', 'roadNode'):
            if key in entry and entry[key] not in keep:
                raise ValueError(f'Hamasen anchor {name} is disconnected ({key})')
            if key in entry:
                entry[key] = keep[entry[key]]
    if len(keep) < len(nodes):
        nodes[:] = [{**node, 'id':keep[i]} for i, node in enumerate(nodes) if i in keep]
        retained = [([keep[a],keep[b],w], k) for (a,b,w), k in zip(edges,kinds) if a in keep and b in keep]
        edges[:] = [e for e, _ in retained]
        kinds[:] = [k for _, k in retained]
        source_edges = [{**entry,'from':keep[entry['from']],'to':keep[entry['to']]} for entry in source_edges
                        if entry['from'] in keep and entry['to'] in keep]
    recent = {point:keep[n] for point,n in recent.items() if n in keep}
    pairs = {tuple(sorted((a, b))) for a,b,_ in edges}

    def clear(p, q):
        if not PLAY_AREA.covers(Point(p)) or not PLAY_AREA.covers(Point(q)):
            return False
        line = LineString([p, q])
        if solid.intersects(line):
            return False
        steps = max(1, math.ceil(line.length/.5))
        heights = [terrain.y(*line.interpolate(i/steps, normalized=True).coords[0]) for i in range(steps+1)]
        return min(heights) > -.50 and max((abs(a-b) for a,b in zip(heights,heights[1:])), default=0) <= .24

    arcades, arcade_links = add_arcade_network(buildings, road_segments, nodes,
                                              {keep[n] for n in veh_p|walk_p if n in keep}, node_at, edge, clear)
    graph['stats'].update(nodes=len(nodes), edges=len(edges), totalLength=round(sum(e[2] for e in edges), 1))
    graph['source']['terrainSha256'] = terrain.m['sha256']
    graph['hamasen'] = {'tool': 'tools/apply_hamasen.py', 'baseNodes': base_nodes, 'baseEdges': base_edges, 'baseStats': base_stats,
                        'source': str(SNAPSHOT.relative_to(ROOT)), 'sourceSha256': hashlib.sha256(SNAPSHOT.read_bytes()).hexdigest(),
                        'vehicleWayIds': sorted({e['osmWayId'] for e in source_edges if e['kind'] in VEHICLE_KINDS}),
                        'arcades':arcades, 'arcadeEdges':arcade_links,
                        'edges': source_edges}
    return graph


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='action', required=True)
    snapshot = sub.add_parser('snapshot')
    snapshot.add_argument('xml', type=Path)
    snapshot.add_argument('--retrieved-at', required=True)
    for action, path in [('context', STRUCTURE), ('graph', GRAPH)]:
        command = sub.add_parser(action)
        command.add_argument('--input', type=Path, default=path)
        command.add_argument('--output', type=Path, default=path)
        if action == 'context':
            command.add_argument('--corridor-widths', choices=('on','off'), default='on',
                                 help='use measured corridor geometry, or the original OSM widths when off')
    args = parser.parse_args()
    if args.action == 'snapshot':
        write_json(SNAPSHOT, snapshot_from_xml(args.xml, args.retrieved_at), compact=True)
        return
    data = json.loads(SNAPSHOT.read_text())
    infill = json.loads(INFILL.read_text())
    baseline = json.loads(args.input.read_text())
    if args.action == 'context':
        review = json.loads(AERIAL_REVIEW.read_text(encoding='utf-8'))
        facades = json.loads(FACADES.read_text(encoding='utf-8'))
        report = {'corridorWidths':args.corridor_widths, 'clipped':{}, 'omitted':{}}
        exclusions = effective_exclusions(review, list(osm_buildings(data)))
        measured = args.corridor_widths == 'on'
        shore_roads = []
        buildings, roads = district(data, infill, review=review, report=report, exclusions=exclusions,
                                    corridors=facades['corridors'], measured=measured, generated_shore=shore_roads)
        structure, graph = baseline, json.loads(GRAPH.read_text())
        managed = {oid for oid, _, _, kind, _ in osm_buildings(data) if kind == 'way'}
        managed_ids = {f'osm-{oid}' for oid in managed}
        legacy_ids = {b['id'] for b in structure['context']['background'] if b['id'].startswith('osm-')}
        legacy_ids.update(k for k in review['pinned'] if k.startswith('osm-'))
        protected = [Polygon(b['polygon'],b.get('holes',[])) for key in ('landmarks','background')
                     for b in structure['context'][key]
                     if not b['id'].startswith('hamasen-') and b.get('osmId') not in managed
                     and b['id'] not in managed_ids]
        reserve = street_reserve([*roads, *shore_roads])
        additions = fill_streets(ROOT, infill, review, buildings, graph, protected, reserve, exclusions, report,
                                 facades['corridors'], set_back, plaza=temple_plaza(data))
        buildings += additions
        print(f'Infill: {len(additions)} reviewed footprints')
        print('Source recoveries:', [b['id'] for b in buildings if b.get('sourceRecovery')])
        evidence = dict(facades['buildings'])
        for house in review['houses']:
            evidence[house['id']] = {**evidence.get(house['id'], {}), 'commercial':house.get('commercial')}
        styled = style_streets(buildings, [*roads,*shore_roads], evidence, facades['corridors'])
        pois, shopfronts = place_shopfronts(buildings, *styled, legacy_ids, evidence)
        shore_buildings = list(ferry_background(data, infill, [*roads,*shore_roads], review, exclusions))
        print(f'Source-backed visual context south of play boundary: {len(shore_buildings)} buildings')
        result = add_context(baseline, data, buildings+shore_buildings, roads, infill, review, exclusions, report,
                             facades['corridors'], shore_roads=shore_roads)
        select_shop_stands(result['context'], shopfronts)
        present = {row['id'] for row in result['context']['background']}
        missing = set(review['pinned'])-present
        if missing:
            raise ValueError(f'Missing pinned Hamasen buildings: {sorted(missing)}')
        if args.output == STRUCTURE:
            write_json(POIS, pois)
            write_json(SHOPFRONTS, shopfronts)
    else:
        from apply_v12_bus import strip_v12
        buildings, roads = district(data)
        strip_v12(baseline)
        result = add_graph(baseline, data, buildings, roads)
    write_json(args.output, result, compact=args.action == 'graph')
    print(f'Hamasen: {len(buildings)} building footprints, {len(roads)} street segments → {args.output}')


if __name__ == '__main__':
    main()
