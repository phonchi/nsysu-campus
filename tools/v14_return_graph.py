"""Build shore-bound shortest paths on the authored water polygons (standard library)."""
import heapq
import math
from itertools import combinations

import v12_world_common as C

EPS = 1e-7
SAMPLE_STEP = 12
MAX_APPROACH = 400


def edges(poly):
    return zip(poly, [*poly[1:], poly[0]])


def cross(a, b):
    return a[0] * b[1] - a[1] * b[0]


def diff(a, b):
    return a[0] - b[0], a[1] - b[1]


def at(a, b, t):
    return a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t


def key(p):
    return tuple(round(v, 9) for v in p)


def ccw(poly):
    return poly if sum(cross(a, b) for a, b in edges(poly)) > 0 else list(reversed(poly))


def cuts(a, b, c, d):
    """Parameters on ab at intersections, including both ends of a collinear overlap."""
    v, w, offset = diff(b, a), diff(d, c), diff(c, a)
    den = cross(v, w)
    if abs(den) > EPS:
        t, u = cross(offset, w) / den, cross(offset, v) / den
        if -EPS <= t <= 1 + EPS and -EPS <= u <= 1 + EPS:
            yield min(1, max(0, t))
    elif abs(cross(offset, v)) <= EPS:
        axis = int(abs(v[1]) > abs(v[0]))
        if v[axis]:
            for p in (c, d):
                t = (p[axis] - a[axis]) / v[axis]
                if 0 <= t <= 1:
                    yield t


def overlaps_bbox(a, b, c, d):
    return not (max(a[0], b[0]) < min(c[0], d[0]) - EPS or
                max(c[0], d[0]) < min(a[0], b[0]) - EPS or
                max(a[1], b[1]) < min(c[1], d[1]) - EPS or
                max(c[1], d[1]) < min(a[1], b[1]) - EPS)


def split_points(a, b, boundaries):
    ts = {0., 1.}
    for c, d in boundaries:
        if overlaps_bbox(a, b, c, d):
            ts.update(cuts(a, b, c, d))
    return sorted(ts)


def outline_union(first, second):
    """The open sea and swim rings overlap; trace their single exterior."""
    outgoing = {}
    for poly, other in ((first, second), (second, first)):
        for a, b in edges(ccw(poly)):
            ts = split_points(a, b, edges(other))
            for t, u in zip(ts, ts[1:]):
                start, end = key(at(a, b, t)), key(at(a, b, u))
                if start != end and not C.in_poly(at(a, b, (t+u)/2), other):
                    outgoing[start] = end
    ring = []
    start = p = min(outgoing)
    while p in outgoing:
        ring.append(list(p))
        p = outgoing.pop(p)
    if p != start or outgoing or len(ring) < 3:
        raise ValueError('returnGraph.region must have one closed exterior')
    return ring


def padded(poly, radius):
    """Parallel offset with mitered corners. These authored rings have no offset crossings."""
    loop = ccw(poly)
    shifted = []
    for a, b in edges(loop):
        dx, dz = diff(b, a)
        length = math.hypot(dx, dz)
        shifted.append(((a[0] + radius*dz/length, a[1] - radius*dx/length), (dx, dz)))
    result = []
    for (a, u), (b, v) in zip(shifted[-1:] + shifted[:-1], shifted):
        den = cross(u, v)
        t = cross(diff(b, a), v) / den if abs(den) > EPS else 0
        result.append(list(key((a[0]+u[0]*t, a[1]+u[1]*t) if abs(den) > EPS else b)))
    return result


class Domain:
    """Closed centre-position domain; an obstacle boundary can be followed."""
    def __init__(self, region, exclusions):
        self.region = region
        self.exclusions = exclusions
        self.rings = [region, *exclusions]
        self.boundaries = [edge for ring in self.rings for edge in edges(ring)]

    def contains(self, p):
        if not C.in_poly(p, self.region) and C.dist_point_poly(p, self.region) > EPS:
            return False
        return not any(C.in_poly(p, ring) and C.dist_point_poly(p, ring) > EPS
                       for ring in self.exclusions)

    def visible(self, a, b):
        # Endpoints already belong to the domain. Test every interval between crossings,
        # including a segment that passes through an obstacle vertex or follows its edge.
        ts = split_points(a, b, self.boundaries)
        return all(self.contains(at(a, b, (t+u)/2)) for t, u in zip(ts, ts[1:]) if u-t > 1e-10)

    def corners(self):
        points = set()
        for i, poly in enumerate(self.rings):
            others = [edge for ring in self.rings[i+1:] for edge in edges(ring)]
            for a, b in edges(poly):
                points.update(key(at(a, b, t)) for t in split_points(a, b, others))
        return {p for p in points if self.contains(p)}


def route_domain(route, swim, soft):
    radius = route['hullClearanceM']
    barriers = [padded(p, radius) for p in route['exclusions']]
    barriers.extend(padded(z['polygon'], radius) for z in soft if route['craft'] in z['crafts'])
    # A barrier with a disjoint bounding box cannot affect any path in this domain.
    x0, z0, x1, z1 = C.bbox(route['corridor'])
    relevant = []
    for barrier in barriers:
        left, top, right, bottom = C.bbox(barrier)
        if left <= x1 and right >= x0 and top <= z1 and bottom >= z0:
            relevant.append(barrier)
    return Domain(route['corridor'], relevant)


def make_nodes(name, domain, docks):
    goals = {key((d['water'][0], d['water'][2])): d['shore'] for d in docks}
    points = sorted(domain.corners() | goals.keys())
    if not goals or not all(domain.contains(p) for p in goals):
        raise ValueError(f'{name}: no valid water landing')
    neighbors = {p: [] for p in points}
    for a, b in combinations(points, 2):
        if domain.visible(a, b):
            length = math.dist(a, b)
            neighbors[a].append((b, length))
            neighbors[b].append((a, length))
    distances = dict.fromkeys(goals, 0.)
    parents = {}
    queue = [(0., p) for p in sorted(goals)]
    while queue:
        length, p = heapq.heappop(queue)
        if length != distances[p]:
            continue
        for q, cost in neighbors[p]:
            new = length + cost
            if new < distances.get(q, math.inf):
                distances[q], parents[q] = new, p
                heapq.heappush(queue, (new, q))
    if len(distances) != len(points):
        raise ValueError(f'{name}: disconnected return graph')
    ids = {p: f'{name}-{i}' for i, p in enumerate(points)}
    return [{'id': ids[p], 'p': list(p), 'next': ids[parents[p]] if p in parents else None,
             'dist': round(distances[p], 4), **({'landing': goals[p]} if p in goals else {})} for p in points]


def build_return_graph(swim, routes, soft_zones):
    offshore = next(r for r in routes if r['craft'] == 'kayak')
    region = outline_union(offshore['corridor'], swim['polygon'])
    domains = []
    water = Domain(swim['polygon'], [])
    for name, domain, docks in [('swim', water, swim['transfers']),
                                *((r['craft'], route_domain(r, swim, soft_zones), [r['dock']]) for r in routes)]:
        domains.append({'id': name, 'region': domain.region, 'exclusions': domain.exclusions,
                        'nodes': make_nodes(name, domain, docks)})
    return {'version': 1, 'algorithm': 'visibility-dijkstra-v1', 'region': region, 'domains': domains,
            'nodes': [n for d in domains for n in d['nodes']],
            'coverage': {'sampleStepM': SAMPLE_STEP, 'maxApproachM': MAX_APPROACH},
            'basis': 'schematic', 'designNote': '各活動沿可通行水面返回指定上岸口。', **C.binding()}

def verify_return_graph(sea, errors):
    """Validate delivered routes/next hops, plus a visible approach from every 12 m sample."""
    try:
        _verify(sea, errors)
    except (KeyError, TypeError, ValueError, IndexError, ZeroDivisionError) as exc:
        errors.append(f'returnGraph：缺漏或無效的資料（{exc}）')


def _verify(sea, errors):
    graph, overlay = sea['returnGraph'], sea['seaV14']
    swim, routes = overlay['swim'], overlay['routes']
    if (graph['version'] != 1 or graph['algorithm'] != 'visibility-dijkstra-v1'
            or graph['coverage'] != {'sampleStepM': SAMPLE_STEP, 'maxApproachM': MAX_APPROACH}):
        errors.append('returnGraph：不支援的版本、演算法或 coverage')
        return
    problems = C.polygon_problems(graph['region'], 'returnGraph.region', C.SEA_BOUNDS, bounds_name='SEA_BOUNDS')
    if problems:
        errors.extend(problems)
        return
    envelope = Domain(graph['region'], [])
    domains = {d['id']: d for d in graph['domains']}
    if len(domains) != 4 or len(graph['domains']) != 4 or set(domains) != {'swim', 'sup', 'kayak', 'sail'}:
        errors.append('returnGraph.domains：每種活動需要一個返航區')
        return
    if [n for d in graph['domains'] for n in d['nodes']] != graph['nodes']:
        errors.append('returnGraph.nodes：與各活動的節點不符')
    expected = [('swim', Domain(swim['polygon'], []), swim['transfers'])]
    expected.extend((r['craft'], route_domain(r, swim, sea['softZones']), [r['dock']]) for r in routes)
    for name, domain, docks in expected:
        spec = domains[name]
        if spec['region'] != domain.region or spec['exclusions'] != domain.exclusions:
            errors.append(f'{name} returnGraph.region 或 exclusions 與可用水面不符')
            continue
        if any(not envelope.contains(p) for p in domain.region) or any(
                not envelope.visible(a, b) for a, b in edges(domain.region)):
            errors.append(f'{name} 不在 returnGraph.region 內')
        _verify_nodes(name, spec['nodes'], domain, docks, errors)


def exclusion_approaches(domain):
    """Probe the navigable part of the line 0.5 m outside each padded edge."""
    for ring in domain.exclusions:
        for a, b in edges(ccw(ring)):
            dx, dz = diff(b, a)
            length = math.hypot(dx, dz)
            outward = (0.5 * dz / length, -0.5 * dx / length)
            start = (a[0] + outward[0], a[1] + outward[1])
            end = (b[0] + outward[0], b[1] + outward[1])
            # A ring may partly or entirely lie beyond this craft's corridor.
            # Clip first so even a short navigable interval gets tested.
            ts = split_points(start, end, domain.boundaries)
            for lo, hi in zip(ts, ts[1:]):
                if hi - lo < 1e-10 or not domain.contains(at(start, end, (lo + hi) / 2)):
                    continue
                steps = max(1, math.ceil((hi - lo) * length / SAMPLE_STEP))
                for i in range(steps + 1):
                    yield at(start, end, lo + (hi - lo) * i / steps)


def _verify_nodes(name, rows, domain, docks, errors):
    label = f'returnGraph.{name}'
    goals = {key((d['water'][0], d['water'][2])): d['shore'] for d in docks}
    found = {}
    nodes = {n['id']: n for n in rows}
    if not nodes or len(nodes) != len(rows):
        errors.append(f'{label}：缺少節點或 id 重複')
        return
    for node in rows:
        p, dist, successor = node['p'], node['dist'], node['next']
        if (len(p) != 2 or not all(math.isfinite(c) for c in p) or not domain.contains(p)
                or not math.isfinite(dist) or dist < 0):
            errors.append(f'{label}：節點不在可航區內或距離無效')
            return
        if successor is None:
            if node.get('landing') != goals.get(key(p)) or 'landing' not in node or dist != 0:
                errors.append(f'{label}：landing 節點不對應指定水端及岸端')
                return
            found[key(p)] = node['landing']
        else:
            nxt = nodes.get(successor)
            if (not nxt or 'landing' in node or nxt['dist'] >= dist
                    or abs(nxt['dist'] + math.dist(nxt['p'], p) - dist) > .1
                    or not domain.visible(p, nxt['p'])):
                errors.append(f'{label}：next 路徑穿越禁區、距離不符或成環')
                return
    if found != goals:
        errors.append(f'{label}：缺少 landing 節點')
        return
    def visible_node(p):
        candidates = sorted((math.dist(p, n['p']), n['p']) for n in rows)
        return any(d <= MAX_APPROACH and domain.visible(p, q) for d, q in candidates)

    for p in exclusion_approaches(domain):
        if not visible_node(p):
            errors.append(f'{label}：禁區外側 {p} 看不到返航節點')
            return
    x0,z0,x1,z1 = C.bbox(domain.region)
    for x in range(math.ceil(x0/SAMPLE_STEP)*SAMPLE_STEP, math.floor(x1)+1, SAMPLE_STEP):
        for z in range(math.ceil(z0/SAMPLE_STEP)*SAMPLE_STEP, math.floor(z1)+1, SAMPLE_STEP):
            p = (x, z)
            if not domain.contains(p):
                continue
            if not visible_node(p):
                errors.append(f'{label}：{p} 看不到返航節點')
                return
