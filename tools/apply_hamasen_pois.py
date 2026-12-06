#!/usr/bin/env python3
"""Add the verified Hamasen cards and outdoor approaches.

Run after apply_hamasen.py graph and before apply_v12_bus.py and map:build.
--check also accepts the final graph with the bus layer in place.
"""
from __future__ import annotations

import argparse
from collections import defaultdict
from copy import deepcopy
import json
import math
import re

from shapely.geometry import LineString, Point
from shapely.ops import nearest_points

from apply_hamasen import (DISTRICT, GRAPH, POIS, ROOT, SHOPFRONTS, STRUCTURE,
                           Terrain, shop_candidates, shop_stand_masks)

INFO = ROOT / 'public/data/campus-info.json'
CONTENT = POIS.with_name('content-final.json')
MODELS = ROOT / 'public/models/landmarks'
PREFIX = 'hamasen-poi-'
CONSULATE = 'takow-british-consulate'
# Exterior landings at the school gate, the foot of the temple/Wude approach,
# the station plaza/ramp ends and the pedestrian side of the ferry terminal.
LANDMARKS = {
    'gushan-elementary-school': ('hamasen-gushan-school', (492.75, 323)),
    'kaohsiung-butokuden': ('hamasen-wude', (601, 223)),
    'hamasen-daitian-temple': ('hamasen-temple', (503.89, 477.37)),
    'mrt-hamasen-exit-1': ('hamasen-mrt-exit-1', (700, 489.4)),
    'mrt-hamasen-exit-2': ('hamasen-mrt-exit-2', (917.65, 540.2)),
    'lrt-hamasen': ('hamasen-light-rail', (942.5, 563)),
    'takao-railway-museum': ('hamasen-railway-museum', (918.3, 536.4)),
    'gushan-ferry-pier': ('hamasen-gushan-ferry', (376.35, 737.4)),
    # Landmarks without a GLB of their own (model None); their label position is in LANDMARK_SUBJECTS.
    # Xinbin, clear of the kerbs measured in artifacts/v15/w1/road-widths.json: the plaza before the
    # bank's north front (17 m from the centre line of 臨海三路, kerb 13.2 m), the pavement on the
    # trade building's east side (7.2 m from 捷興二街, kerb 3.1 m) and the 鼓山一路 side of the
    # weatherboarded corner house that stands for the old block (4.1 m, kerb 2.4 m).
    'former-sanwa-bank': (None, (826.4, 475.5)),
    'hamasen-trade-building': (None, (852.8, 492.7)),
    'shinhamacho-block': (None, (804.2, 673.1)),
    # The two eastern silhouettes are visible from the rail park.
    'pier2-penglai-warehouses': (None, (969, 585)),
    'lrt-c13-penglai-pier2': (None, (964, 478)),
    'takow-british-consulate': ('hamasen-consulate-residence', (48.02, 859.68)),
}
# The ferry sign is on the southern half of the long street facade. The Xinbin sites use footprint
# centroids from artifacts/v15/w1/landmark-coords.json, and the corner house for the old block.
# An eastern landmark lies off the map sheet (x <= 1008), so its position is a marker 8 m inside
# the sheet edge on the side it lies. The two eastern markers are spread along that edge (z 450 and
# 640) because the phone-sized campus overview has no room for both names any closer to the station
# labels.
# FAR_LABELS holds the real locations, which the scene label and the avatar's turn use.
LANDMARK_SUBJECTS = {
    'gushan-ferry-pier': (365.07, 741.69),
    'former-sanwa-bank': (820.16, 485.33),
    'hamasen-trade-building': (846.33, 489.03),
    'shinhamacho-block': (802.72, 669.86),
    'pier2-penglai-warehouses': (1000, 640),
    'lrt-c13-penglai-pier2': (1000, 450),
}
# Further standing points, tried in order when a regenerated street network leaves the first one
# on a carriageway or more than 25 m from a street node.
LANDMARK_FALLBACKS = {
    'former-sanwa-bank': [(829.8, 477.5), (811.2, 480.8)],
    'hamasen-trade-building': [(852.1, 492.3), (851.5, 479.9)],
    'shinhamacho-block': [(805.2, 671.4), (799.7, 674.7)],
    'pier2-penglai-warehouses': [(966, 585), (972, 585)],
    'lrt-c13-penglai-pier2': [(962, 476), (960, 476), (958, 474)],
}
# Real centroids, label height and viewing distance for the two rail park silhouettes.
FAR_LABELS = {
    'pier2-penglai-warehouses': ((1216.65, 657.65), 10, 300),
    'lrt-c13-penglai-pier2': ((1376.78, 668.22), 6, 480),
}


def read(path):
    return json.loads(path.read_text(encoding='utf-8'))


def xz(node):
    x, _, z = node['p']
    return x, z


def graph_text(graph):
    return json.dumps(graph, ensure_ascii=False, separators=(',', ':')) + '\n'


def bridge_approach_node(graph, connected):
    """Fit the existing cycleway nodes to the walkable arch in canalFootbridge()."""
    from hamasen_shaochuan import load_roads
    from v12_world_common import GROUND_Y, Terrain as WalkTerrain

    _, span = load_roads()
    axis = LineString(span)
    terrain = WalkTerrain()
    west, east = [terrain.height_at(*end) - GROUND_Y + .04 for end in span]
    nodes = graph['nodes']
    deck = {}
    for (a, b, _), kind in zip(graph['edges'], graph['edgeKind']):
        if kind != 'cycleway' or a not in connected:
            continue
        for n in (a, b):
            point = Point(xz(nodes[n]))
            if axis.distance(point) < .015:  # graph coordinates are rounded to centimetres
                t = axis.project(point, normalized=True)
                deck[n] = t
                nodes[n]['p'][1] = round(west + (east-west)*t + 2.4*math.sin(math.pi*t), 2)
    # Stop one node toward the ferry from the crown. The deck is still within
    # the campus information interaction's vertical reach from the ground query here.
    target = 5/8
    if not deck or min(abs(t-target) for t in deck.values()) > .04:
        raise ValueError('No connected cycleway node on the middle section of the canal bridge.')
    for edge in graph['edges']:
        a, b, _ = edge
        if a in deck or b in deck:
            edge[2] = round(math.dist(nodes[a]['p'], nodes[b]['p']), 2)
    # Both OSM approaches turn beside the bridge railings. Walk straight out
    # through the openings to the nearest accessible point on each quay.
    for mouth, quay in [(min(deck, key=deck.get), (275.22, 688.48)),
                        (max(deck, key=deck.get), (369.25, 689.12))]:
        shore = min(connected, key=lambda n: math.dist(xz(nodes[n]), quay))
        if math.dist(xz(nodes[shore]), quay) > .25:
            raise ValueError(f'Canal bridge no longer meets the quay path near {quay}.')
        graph['edges'].append([mouth, shore, round(math.dist(nodes[mouth]['p'], nodes[shore]['p']), 2)])
        graph['edgeKind'].append('footway')
    return min(deck, key=lambda n: abs(deck[n]-target))


def attach_consulate(graph, connected, terrain):
    """Connect the veranda to the existing campus graph along the playable hill path."""
    from hamasen_shaochuan import campus_approach

    path = campus_approach()
    nodes = graph['nodes']
    first = min(connected, key=lambda n: math.dist(xz(nodes[n]), path[0]))
    if math.dist(xz(nodes[first]), path[0]) > 1:
        raise ValueError('Shaochuantou path does not meet the Lianhai Road graph.')
    previous = first
    # Read terrain along each run so the route and its collision sweep follow
    # changes in grade between sparse OSM vertices.
    def append(point):
        nonlocal previous
        n = len(nodes)
        nodes.append({'id': n, 'p': point})
        graph['edges'].append([previous, n, round(math.dist(nodes[previous]['p'], point), 2)])
        graph['edgeKind'].append('footway')
        previous = n

    for a,b in zip(path,path[1:]):
        steps = max(1, math.ceil(math.dist(a,b)/3))
        for step in range(1, steps+1):
            x,z = (round(t+(u-t)*step/steps, 2) for t,u in zip(a,b))
            append([x, round(terrain.y(x,z), 2), z])
    # Stair top and veranda have their own floor above the DTM.
    append([47.49, 26.75, 860.75])
    x,z = LANDMARKS[CONSULATE][1]
    append([x, 26.75, z])
    return previous


def add_pois(graph):
    context = read(STRUCTURE)['context']
    sources = read(POIS)
    places = {p['id']: p for kind in ('landmarks', 'shops') for p in sources[kind]}
    fronts = {p['id']: p for p in read(SHOPFRONTS)['shops']}
    cards = read(CONTENT)['infoCards']
    landmark_ids = {p['id'] for p in sources['landmarks']}
    if set(cards) != landmark_ids | set(fronts):
        raise ValueError('Card IDs must match the landmarks and shopfronts.')
    placements = read(MODELS / 'placements.json')
    terrain = Terrain()
    buildings = [b for kind in ('background', 'landmarks') for b in context[kind]]
    by_id = {b['id']:b for b in buildings}
    usable, solid, lanes, water = shop_stand_masks(buildings, context['roads'], context['water'])
    has_measured_widths = context.get('hamasen', {}).get('measuredWidths', False)
    approaches = {s['id']: s['approach'] for b in buildings for s in b.get('shopfronts', [])}
    nodes, edges, kinds, anchors = (graph[key] for key in ('nodes', 'edges', 'edgeKind', 'anchors'))
    previous = graph.pop('hamasenPois', None)
    if previous:
        del nodes[previous['baseNodes']:]
        del edges[previous['baseEdges']:]
        del kinds[previous['baseEdges']:]
        for key in list(anchors):
            if key.startswith(PREFIX):
                del anchors[key]
    base_nodes, base_edges = len(nodes), len(edges)
    # Only attach to street nodes reachable from the tunnel portal. Reject
    # connectors through buildings and the model collision footprints.
    neighbors = defaultdict(list)
    for (a, b, _), kind in zip(edges, kinds):
        if kind != 'tunnel':
            neighbors[a].append(b)
            neighbors[b].append(a)
    start = anchors['hamasen-east-link']['node']
    connected = {start}
    pending = [start]
    while pending:
        for node in neighbors[pending.pop()]:
            if node not in connected:
                connected.add(node)
                pending.append(node)
    street_nodes = [(node['id'], xz(node)) for node in nodes if node['id'] in connected and DISTRICT.covers(Point(xz(node)))]
    result = {}
    for key, card in cards.items():
        pid = PREFIX + key
        place = places[key]
        if key in landmark_ids:
            model, entrance = LANDMARKS.get(key, (None, (place['x'], place['z'])))
            candidates = [entrance, *LANDMARK_FALLBACKS.get(key, ())]
            if key != 'mrt-hamasen-exit-1' and has_measured_widths and lanes.contains(Point(entrance)):
                # A wider measured carriageway can cover a previously inferred
                # landing. Follow its shortest approach to the nearby pavement.
                entrance_point = Point(entrance)
                kerb = nearest_points(entrance_point, lanes.boundary)[1]
                distance = kerb.distance(entrance_point)
                if 0 < distance <= 5:
                    nx, nz = (kerb.x-entrance[0])/distance, (kerb.y-entrance[1])/distance
                    candidates.extend((kerb.x+nx*d,kerb.y+nz*d) for d in (.4,.8,1.2))
            hosts = place.get('buildingIds', [])
            position = (list(LANDMARK_SUBJECTS[key]) if key in LANDMARK_SUBJECTS else
                        placements[model]['centroid'] if model else [place['x'], place['z']])
            label_height = place['labelHeight'] if 'labelHeight' in place else place['appearance']['heightM'] + 1
            far, label_height, label_distance = FAR_LABELS.get(key, (None, label_height, None))
            street = place['street']
        else:
            front = fronts[key]
            if front['buildingId'] not in by_id:
                raise ValueError(f'{key}: missing generated storefront host {front["buildingId"]}')
            hosts = [front['buildingId']]
            candidates = shop_candidates(front, approaches.get(key), by_id[front['buildingId']] if has_measured_widths else None)
            position = [front['x'], front['z']]
            far, label_height, label_distance = None, 4.5, None
            street = front['street']
        if key == CONSULATE:
            n = attach_consulate(graph, connected, terrain)
        elif key == 'ship-canal-bridge':
            n = bridge_approach_node(graph, connected)
        else:
            for candidate in candidates:
                x, z = (round(v, 2) for v in candidate)
                point = Point(x, z)
                if not usable.covers(point) or solid.covers(point) or lanes.covers(point) or water.covers(point):
                    continue
                y = round(terrain.y(x, z), 2)
                nearby = sorted((math.dist((x, z), pos), n, pos) for n, pos in street_nodes)
                links = []
                for distance, n, pos in nearby:
                    if distance > 25 or len(links) == 3:
                        break
                    if abs(y - nodes[n]['p'][1]) > max(.7, distance * .37):
                        continue
                    path = LineString([(x, z), pos])
                    if distance > .02 and (solid.intersects(path) or water.intersects(path)):
                        continue
                    links.append((distance, n))
                if links:
                    break
            else:
                raise ValueError(f'{key}: no clear outdoor approach near {position}')
            n = links[0][1] if links[0][0] <= .02 else len(nodes)
            if n == len(nodes):
                nodes.append({'id': n, 'p': [x, y, z]})
                for _, other in links:
                    edges.append([n, other, round(math.dist(nodes[n]['p'], nodes[other]['p']), 2)])
                    kinds.append('anchor-link')
        anchors[pid] = {'node': n, 'label': card['name'], 'source': str(POIS.relative_to(ROOT))}
        result[pid] = {**card, 'poi': {'position': position, 'approach': nodes[n]['p'], 'labelHeight': label_height,
                                      'street': street, 'buildingIds': hosts}}
        if far:
            result[pid]['poi'].update(labelPosition=list(far), labelDistance=label_distance)
    graph['stats'].update(nodes=len(nodes), edges=len(edges), totalLength=round(sum(e[2] for e in edges), 1))
    graph['hamasenPois'] = {'baseNodes': base_nodes, 'baseEdges': base_edges}
    return result


def info_text(original, cards):
    # Each generated entry starts on its own line. Remove only these entries
    # before appending the refreshed block, even if new manual entries follow it.
    original = re.sub(r',\n  "hamasen-poi-[^"]+": \{.*?\n  \}', '', original, flags=re.S)
    end = original.index('\n },\n "stories":')
    entries = json.dumps(cards, ensure_ascii=False, indent=1).splitlines()[1:-1]
    return original[:end] + ',\n' + '\n'.join(' ' + entry for entry in entries) + original[end:]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    parser.add_argument('--graph-only', action='store_true', help='Rebuild approaches without rewriting campus-info.json.')
    parser.add_argument('--graph', type=type(GRAPH), default=GRAPH)
    args = parser.parse_args()
    graph = read(args.graph)
    if 'hamasen' not in graph:
        parser.error('Run apply_hamasen.py graph first.')
    bus = graph.get('v12')
    if bus:
        from apply_v12_bus import strip_v12
        strip_v12(graph)
    # The campus-life pass can append its anchors/cards after ours.
    # JSON object order has no effect on routes, unlike node and edge array order.
    graph_before = deepcopy(graph)
    cards = add_pois(graph)
    original = INFO.read_text(encoding='utf-8') if not args.graph_only else None
    info = info_text(original, cards) if original is not None else None
    graph_stale = graph != graph_before
    info_stale = info != original and json.loads(info) != json.loads(original)
    if ((args.check or bus) and graph_stale) or (args.check and info_stale):
        parser.exit(1, 'Hamasen POIs are stale. Regenerate the graph, POIs and bus layer in order.\n')
    if not args.check:
        if graph_stale:
            args.graph.write_text(graph_text(graph), encoding='utf-8')
        if info_stale:
            INFO.write_text(info, encoding='utf-8')
    print(f'Hamasen POIs: {len(cards)} cards and outdoor approaches')


if __name__ == '__main__':
    main()
