"""W1 water data checks shared by the generator and the release verifier. All distances are metres."""
from __future__ import annotations

import json
import math
from functools import lru_cache

import v12_world_common as C
from v12_world_common import check_named_list, verify_names

CRAFTS = {'sup', 'kayak', 'sail'}
# Mesh actually draped by src/walk-art.ts. beachReference includes a historical extension.
BEACH = [[-330, 40], [-262, 48], [-240, 120], [-232, 220], [-250, 258], [-330, 258]]
DIRECTIONS = tuple((math.cos(i * math.pi / 4), math.sin(i * math.pi / 4)) for i in range(8))


def number(v):
    return type(v) in (float, int) and math.isfinite(v)


def point(p, n):
    return isinstance(p, (list, tuple)) and len(p) == n and all(number(v) for v in p)


def xz(p):
    return (p[0], p[-1])


def closed(poly):
    return [*poly, poly[0]]


def rows(value, label, errors):
    if not isinstance(value, list):
        errors.append(f'{label}：預期陣列')
        return []
    seen = set()
    valid = []
    for row in value:
        key = row.get('id') if isinstance(row, dict) else None
        if not isinstance(key, str) or not key or key in seen:
            errors.append(f'{label}：缺少或重複 id {key!r}')
            continue
        seen.add(key)
        valid.append(row)
    return valid


def polygon(poly, label, errors, margin=0, bounds=None):
    name = 'WORLD_BOUNDS' if bounds == C.WORLD_BOUNDS else 'SEA_BOUNDS'
    bounds = [v + (margin if i < 2 else -margin) for i, v in enumerate(bounds or C.SEA_BOUNDS)]
    problems = C.polygon_problems(poly, label, bounds, bounds_name=name)
    if not problems and len({tuple(p) for p in poly}) != len(poly):
        problems.append(f'{label}：重複頂點')
    errors.extend(problems)
    return not problems


def gap(a, b):
    """Distance between closed filled polygons, including containment in either direction."""
    if C.in_poly(b[0], a):
        return 0.0
    return C.path_polygon_gap(closed(a), b)


def boxes_near(box1, box2, distance):
    return (box1[0] <= box2[2]+distance and box1[2]+distance >= box2[0]
            and box1[1] <= box2[3]+distance and box1[3]+distance >= box2[1])


def samples(poly):
    for a, b in zip(poly, closed(poly)[1:]):
        n = max(1, math.ceil(math.dist(a, b) / 4))
        for i in range(n):
            yield (a[0]+(b[0]-a[0])*i/n, a[1]+(b[1]-a[1])*i/n)
    x0, z0, x1, z1 = C.bbox(poly)
    for x in range(math.ceil(x0 / 8) * 8, math.ceil(x1) + 1, 8):
        for z in range(math.ceil(z0 / 8) * 8, math.ceil(z1) + 1, 8):
            if C.in_poly((x, z), poly):
                yield x, z


@lru_cache(maxsize=32)
def water_depth(terrain, poly):
    # height_at includes GROUND_Y; compare it with the rendered sea in that same frame.
    waterline = terrain.sea_level + C.GROUND_Y
    for x, z in samples(poly):
        if terrain.height_at(x, z) >= waterline - .30:
            return f'水面探測失敗 ({x:.2f}, {z:.2f})，水深不足 0.30 m'
        if any(terrain.height_at(x+10*dx, z+10*dz) >= waterline for dx, dz in DIRECTIONS):
            return f'10 m 內有陸地 ({x:.2f}, {z:.2f})'
    return None


@lru_cache(maxsize=1)
def shore_features():
    context = C.read_json(C.DATA / 'walkthrough/campus-structure.json')['context']
    features = [(BEACH, '實繪沙灘')]
    features.extend((v['polygon'], v['id']) for k in ('landmarks', 'background') for v in context[k])
    _, boxes, footprints = C.standing_context()
    features.extend((p, '建物') for p in footprints)
    for bx, bz, hx, hz, yaw in boxes:
        c, s = math.cos(yaw), math.sin(yaw)
        features.append(([(bx+x*c+z*s, bz-x*s+z*c) for x, z in
                          ((-hx, -hz), (-hx, hz), (hx, hz), (hx, -hz))], '地標碰撞腳印'))
    # The uncut road strips contain the cut/rendered ribbons (road-surface.ts).
    for road in context['roads']:
        if road.get('tunnel'):
            continue
        pts = road['points']
        prev = None
        for i, (x, z) in enumerate(pts):
            a, b = pts[max(0, i-1)], pts[min(len(pts)-1, i+1)]
            dx, dz = b[0]-a[0], b[1]-a[1]
            scale = road['width'] / (2 * (math.hypot(dx, dz) or 1))
            sides = [(x-dz*scale, z+dx*scale), (x+dz*scale, z-dx*scale)]
            if prev:
                features.extend([(tri, road['id']) for tri in
                                 ([prev[0], prev[1], sides[0]], [prev[1], sides[1], sides[0]])])
            prev = sides
    return [(C.bbox(p), p, name) for p, name in features if p]


@lru_cache(maxsize=32)
def shore_clearance(poly):
    bounds = C.bbox(poly)
    for fbox, feature, name in shore_features():
        if boxes_near(bounds, fbox, 2) and gap(poly, feature) < 2:
            return f'與 {name} 的淨距不足 2 m'
    wall = C.read_json(C.ROOT / 'public/models/landmarks/placements.json')['seawall']['path']
    if C.path_polygon_gap(wall, poly) < 8:
        return '與海堤淨距不足 8 m'
    return None


def wet(poly, label, terrain, errors):
    key = tuple(tuple(p) for p in poly)
    if gap(key, BEACH) < 2:
        errors.append(f'{label}：與實繪沙灘淨距不足 2 m')
    if terrain is None:
        return
    for problem in (shore_clearance(key), water_depth(terrain, key)):
        if problem:
            errors.append(f'{label}：{problem}')


def require_binding(row, label, errors):
    if (row.get('basis') != 'schematic' or not row.get('designNote')
            or not all(isinstance(row.get(k), list) for k in ('sources', 'sourceIds'))):
        errors.append(f'{label}：缺少示意依據或來源欄位')
        return
    ids = row['sourceIds']
    if not all(isinstance(s, str) and s in C.SOURCE_BY_ID for s in ids):
        errors.append(f'{label}：來源代號不在來源登錄裡')
    elif any(row.get(k, []) != v for k, v in C.binding(*ids).items()):
        errors.append(f'{label}：來源與登錄的代號不符')


def lint(value, label, errors):
    expansions = [value.replace('{d}', '西北').replace('{h}', '0．9')] if isinstance(value, str) else []
    errors.extend(f'{label}：{e}' for e in C.lint_line(value, expansions))


def stand(p, label, terrain, errors):
    if not point(p, 3) or not C.in_poly(xz(p), BEACH):
        errors.append(f'{label}：岸端必須在實繪沙灘上')
    elif terrain:
        problem = C.standing_problem(p)
        if problem:
            errors.append(f'{label}：不可站立：{problem}')


def transfer(t, region, label, y, terrain, errors):
    if not isinstance(t, dict):
        errors.append(f'{label}：缺少岸水轉場')
        return
    shore, water = t.get('shore'), t.get('water')
    stand(shore, label, terrain, errors)
    if not point(water, 3) or water[1] != y or not C.in_poly(xz(water), region):
        errors.append(f'{label}：水端須在對應水域內與海面等高')
    elif point(shore, 3) and (C.in_poly(xz(shore), region) or math.dist(xz(shore), xz(water)) > 30):
        errors.append(f'{label}：岸端須在水域外，岸水轉場至多 30 m')


def check_route(r, swim, surf, hazards, soft, rack, surface, terrain, errors):
    name = r.get('id', 'route')
    region = r.get('corridor')
    if not polygon(region, name + '.corridor', errors, C.SEA_MARGIN):
        return
    wet(region, name, terrain, errors)
    if any(gap(region, h) < 1e-7 for h in hazards):
        errors.append(f'{name}：航道伸進禁入區')
    require_binding(r, name, errors)
    if (r.get('craft') not in CRAFTS or r.get('waterId') != 'sea-swim' or r.get('closed') is not True
            or r.get('hullClearanceM') != 3 or '遊戲設定' not in r.get('designNote', '')):
        errors.append(f'{name}：船具、遊戲設定、封閉航線或船體淨空錯誤')
    dock = r.get('dock', {})
    transfer(dock, region, name+'.dock', surface, terrain, errors)
    if (not isinstance(dock, dict) or dock.get('shore') != r.get('launchPoint')
            or dock.get('shore') != r.get('returnPoint') or not point(dock.get('water'), 3)
            or list(xz(dock['water'])) != r.get('spawn')):
        errors.append(f'{name}：dock 和 launchPoint／returnPoint／spawn 不一致')
    if point(rack, 3) and point(r.get('launchPoint'), 3) and math.dist(xz(rack), xz(r['launchPoint'])) > 30:
        errors.append(f'{name}：下水點離器材架超過 30 m')
    if any(poly not in r.get('exclusions', []) for poly in (swim, surf, *hazards)):
        errors.append(f'{name}：exclusions 缺少泳區、衝浪區或禁入區')
    path = r.get('waypoints')
    if not isinstance(path, list) or len(path) < 2 or not all(point(p, 2) for p in path):
        errors.append(f'{name}：waypoints 無效')
        return
    loop = closed(path)
    if not all(C.in_poly(p, region) for p in path) or any(C.seg_cross(a, b, c, d) for a, b in zip(loop, loop[1:])
                                                           for c, d in zip(region, closed(region)[1:])):
        errors.append(f'{name}：航點或航段超出航道')
    if any(C.path_polygon_gap(loop, obs) < 3 for obs in (swim, surf, *soft)):
        errors.append(f'{name}：航段未留泳區／衝浪區／softZone 船身淨空')
    if path[0] != r.get('spawn') or not number(r.get('lengthM')) or abs(C.path_length(loop) - r['lengthM']) > .11:
        errors.append(f'{name}：起點或 lengthM 不符')


def verify_soft(softs, routes, swim, surf, hazards, boats, terrain, errors):
    for zone in softs:
        label, poly = zone['id'], zone.get('polygon')
        require_binding(zone, label, errors)
        if not polygon(poly, label, errors):
            continue
        wet(poly, label, terrain, errors)
        if zone.get('kind') != 'regatta' or set(zone.get('crafts', [])) != CRAFTS:
            errors.append(f'{label}：softZone 船具或種類錯誤')
        turns = [C._orient(poly[i-1], p, poly[(i+1) % len(poly)]) for i, p in enumerate(poly)]
        if min(turns) < -1e-8 and max(turns) > 1e-8:
            errors.append(f'{label}：softZone 必須是凸多邊形')
        if gap(poly, swim) < 15 or any(gap(poly, h) < 1e-7 for h in (surf, *hazards)):
            errors.append(f'{label}：softZone 侵犯游泳區或禁入區')
    regs = [z for z in softs if z.get('kind') == 'regatta']
    if len(regs) != 1:
        errors.append('softZones：需要一個帆船賽軟區')
        return
    poly = regs[0]['polygon']
    if C.polygon_problems(poly, 'regatta', C.SEA_BOUNDS):
        return
    # Every displayed hull must stay in the protected track, including the closing leg.
    for b in boats:
        if not b.get('path') or not all(point(p, 3) for p in b['path']):
            errors.append('softZone：賽艇軌跡無效')
            continue
        track = closed([xz(p) for p in b['path']])
        if any(not C.in_poly((x, z), poly) or C.dist_point_poly((x, z), poly) < 8
               for x, z, _ in C.resample(track, 1)):
            errors.append(f'{b.get("id")}：賽艇軌跡須全程位於 softZone 內且離邊至少 8 m')
    for r in routes.values():
        hull = r.get('corridor')
        if hull and not C.polygon_problems(hull, 'corridor', C.SEA_BOUNDS):
            if any(not C.in_poly(p, hull) for p in poly) or any(C.seg_cross(a,b,c,d)
                    for a,b in zip(poly,closed(poly)[1:]) for c,d in zip(hull,closed(hull)[1:])):
                errors.append(f'{r["id"]}：softZone 超出船具外圈')


def check_pois(items, routes, swim, hazards, soft, surf, surface, terrain, errors):
    if not any(p.get('kind') == 'drop' for p in items):
        errors.append('waterPois：缺少回收浮台')
    for item in items:
        name, kind, pos = item['id'], item.get('kind'), item.get('position')
        radius = item.get('radius')
        require_binding(item, name, errors)
        verify_names(item, name, errors)
        check_named_list(item, name, errors)
        for k in ('name', 'label'):
            lint(item.get(k), name+'.'+k, errors)
        if 'discover' in item:
            for k in ('title', 'text'):
                lint(item['discover'].get(k), name+'.discover.'+k, errors)
            if kind in ('rock', 'marker'):
                errors.append(f'{name}：{kind} 不得有 discover')
        if kind not in ('raft', 'start', 'lookout', 'drop', 'rock', 'marker'):
            errors.append(f'{name}：未知的 POI 類型')
        if not number(radius) or not 6 <= radius <= 30:
            errors.append(f'{name}：radius 須為 6–30 m')
            continue
        if not point(pos, 3) or pos[1] != surface:
            errors.append(f'{name}：無效的水面座標')
            continue
        p = xz(pos)
        if terrain and terrain.height_at(*p) >= terrain.sea_level + C.GROUND_Y - .30:
            errors.append(f'{name}：POI 在陸地或淺區')
        crafts = item.get('crafts', [])
        if not isinstance(crafts, list) or not crafts or not set(crafts) <= CRAFTS | {'swim'}:
            errors.append(f'{name}：無效的 crafts')
            continue
        for craft in crafts:
            region = swim if craft == 'swim' else routes.get(craft, {}).get('corridor')
            if not region:
                continue
            blocks = [*hazards, surf, *soft] + ([swim] if craft != 'swim' else [])
            if any(C.in_poly(p, b) for b in blocks):
                errors.append(f'{name}：POI 在游泳區或禁入區內')
            if kind in ('rock', 'marker'):
                continue
            if not C.in_poly(p, region) or C.dist_point_poly(p, region) < max(10, radius):
                errors.append(f'{name}：POI 半徑在 {craft} 航道外或離邊界不足 10 m')
            if any(C.dist_point_poly(p, b) < radius + (3 if craft != 'swim' else 0) for b in blocks):
                errors.append(f'{name}：POI 的活動半徑碰到禁區或 softZone')


def check_motion(speeds, wind, errors):
    # Settings shared with W2, including the unchanged timed pool.
    if speeds.get('version') != 1 or speeds.get('swimPool') != {'cruise': 1.65}:
        errors.append('speeds.swimPool：泳池只可有 1.65 m/s 巡航')
    for mode in ('swimSea', 'sup', 'kayak', 'sail'):
        row = speeds.get(mode, {})
        keys = ('noGo', 'reach', 'run') if mode == 'sail' else ('cruise', 'sprint')
        vals = [row.get(k) for k in keys]
        if not all(number(v) and 0 < v <= 13 for v in vals) or not all(a < b for a,b in zip(vals, vals[1:])):
            errors.append(f'speeds.{mode}：速度順序錯誤或超過 13 m/s')
        if not number(row.get('tauS')) or not .05 <= row['tauS'] <= 3:
            errors.append(f'speeds.{mode}：無效的加速時間')
        if mode != 'swimSea' and (not number(row.get('turnDegPerS')) or not 30 <= row['turnDegPerS'] <= 360):
            errors.append(f'speeds.{mode}：無效的轉向率')
    if speeds.get('sail', {}).get('noGoDeg') != 45:
        errors.append('speeds.sail：逆風區為 45°')
    for k, values in {'stamina': {'cruisePerS': 1/240, 'sprintPerS': 1/45, 'restPerS': 1/40, 'restDelayS': 2},
                      'craftSprint': {'drainS': 12, 'refillS': 8},
                      'rescue': {'min': 2.5, 'max': 13, 'targetS': 12, 'fadeAfterS': 10}}.items():
        if not all(number(speeds.get(k, {}).get(f)) and abs(speeds[k][f] - v) <= 1e-6 for f,v in values.items()):
            errors.append(f'speeds.{k}：數值不符合活動規格')
    if (wind.get('algorithm') != 'daily-wind-v1' or wind.get('timezone') != 'Asia/Taipei'
            or wind.get('fromDeg') != list(range(0,360,45)) or wind.get('seedXor') != 0x77696e64):
        errors.append('wind：日期、方位或演算法錯誤')


def ellipse(center, r):
    # Circumscribed polygon contains the entire filled ellipse, not just sampled headings.
    sides = 64
    scale = r / math.cos(math.pi / sides)
    return [(center[0] + scale*math.cos(i*math.tau/sides),
             center[1] + scale*.5*math.sin(i*math.tau/sides)) for i in range(sides)]


def terrain_clearance(terrain, path, radius, *, filled=False, dry=False):
    """Test the entire swept disc against the clipped DEM triangles, including small spits/islands."""
    x0, z0, x1, z1 = C.bbox(path)
    if (x0-radius < terrain.ox or z0-radius < terrain.oz or
            x1+radius > terrain.ox+(terrain.cols-1)*terrain.cell or
            z1+radius > terrain.oz+(terrain.rows-1)*terrain.cell):
        return False
    for step in (1, 2):
        if step == 2 and x0-radius > C.PLAY_BOUNDS[0]:
            continue
        cell = terrain.cell * step
        for j in range(max(0, math.floor((z0-radius-terrain.oz)/cell)),
                       min((terrain.rows-1)//step, math.floor((z1+radius-terrain.oz)/cell)+1)):
            for i in range(max(0, math.floor((x0-radius-terrain.ox)/cell)),
                           min((terrain.cols-1)//step, math.floor((x1+radius-terrain.ox)/cell)+1)):
                if step == 2 and terrain.ox+i*cell > C.PLAY_BOUNDS[0]:
                    continue
                verts = [(terrain.ox+u*cell, terrain.oz+v*cell, terrain.vertex(u*step,v*step))
                         for u,v in ((i,j),(i+1,j),(i,j+1),(i+1,j+1))]
                threshold = terrain.sea_level + C.GROUND_Y
                for ids in ((0,1,2), (1,3,2)):
                    tri = [verts[k] for k in ids]
                    bad = [(p[2] < threshold) if dry else (p[2] >= threshold) for p in tri]
                    if not any(bad):
                        continue
                    clip = []
                    for k, p in enumerate(tri):
                        nxt = (k+1) % 3
                        if bad[k]:
                            clip.append(p[:2])
                        if bad[k] != bad[nxt]:
                            q = tri[nxt]
                            f = (threshold-p[2])/(q[2]-p[2])
                            clip.append((p[0]+(q[0]-p[0])*f,p[1]+(q[1]-p[1])*f))
                    if filled:
                        d = gap(path, clip)
                    else:
                        d = C.path_polygon_gap(path if len(path)>1 else path*2, clip)
                    if d < radius:
                        return False
    return True


def check_scenery(landmarks, decor, regions, terrain, errors):
    kinds = [p.get('kind') for p in landmarks]
    if not {'hill', 'lighthouse', 'beacon', 'vessel-research', 'vessel-cargo'} <= set(kinds) or kinds.count('beacon') < 2:
        errors.append('farLandmarks：缺少遠景山形、燈塔、兩座燈杆或遠景船')
    hills = {p['id']: p for p in landmarks if p.get('kind') == 'hill'}
    for item in landmarks:
        label, kind = item['id'], item.get('kind')
        require_binding(item, label, errors)
        verify_names(item, label, errors)
        check_named_list(item, label, errors)
        for key in ('label','labelFallback'):
            lint(item.get(key), label+'.'+key, errors)
        motion = item.get('motion')
        pos = item.get('position')
        if not point(pos,3) or not number(item.get('footprintRadiusM')) or item['footprintRadiusM'] <= 0:
            errors.append(f'{label}：缺少遠景座標或足跡半徑')
            continue
        if kind == 'lighthouse':
            placement = item.get('placement')
            hill = hills.get(placement.get('anchor')) if isinstance(placement, dict) and isinstance(placement.get('anchor'), str) else None
            if not hill or placement.get('heightMode') != 'model-top' or pos != hill.get('position'):
                errors.append(f'{label}：燈塔須以山形基座定位，高度由山頂模型決定')
        path = [pos]
        if motion is not None:
            path = motion.get('path', []) if isinstance(motion, dict) else []
            if (kind not in ('vessel-research','vessel-cargo') or len(path) < 2 or not all(point(p,3) for p in path)
                    or not number(motion.get('periodS')) or motion['periodS'] < 60):
                errors.append(f'{label}：無效遠景 motion')
                continue
        actual_label = item.get('label', '')
        if ((kind == 'beacon' and actual_label != '港口防波堤燈杆（示意）')
            or (kind == 'vessel-cargo' and actual_label != '外海貨輪（情境）')
            or (kind == 'vessel-research' and '新海研' in actual_label and '情境重現' not in actual_label)
            or (kind == 'lighthouse' and '高雄' in actual_label and '示意' not in actual_label)):
            errors.append(f'{label}：遠景標籤未依來源區分情境與示意')
        if '位置示意' not in item.get('designNote','') or any(abs(n)>3000 for p in path for n in p):
            errors.append(f'{label}：遠景須在世界座標內並標示位置示意')
        r = item['footprintRadiusM']
        line = [xz(p) for p in path]
        # Include the idle/initial pose even when a route also exists.
        for points in ([line, [xz(pos)]] if motion else [line]):
            segment = points if len(points)>1 else points*2
            distance = min(C.path_polygon_gap(segment, region) for region in regions) - r
            if distance <= 0:
                errors.append(f'{label}：遠景足跡進入可航區')
            elif kind == 'vessel-research' and distance < 60:
                errors.append(f'{label}：研究船船殼離可航區 {distance:.2f} m，須至少 60 m')
            if kind in ('hill', 'lighthouse'):
                if C.path_polygon_gap(segment, BEACH) <= r or (terrain and not terrain_clearance(terrain, points, r)):
                    errors.append(f'{label}：遠景山形或燈塔足跡進入乾地／沙灘或超出地形')
            elif terrain and kind in ('vessel-research','vessel-cargo','beacon') and not terrain_clearance(
                    terrain, points, r, dry=kind=='beacon'):
                errors.append(f'{label}：船殼觸陸或燈杆基座離開乾地')
    if len(decor) != 5:
        errors.append('decorBoats：須有五艘裝飾帆船')
    for item in decor:
        c, r, hull = item.get('center'), item.get('r'), item.get('hullRadiusM')
        if not (point(c,2) and number(r) and 0 < r <= 100 and number(hull) and hull >= 4.06 and number(item.get('phase'))):
            errors.append(f'{item["id"]}：漂移參數錯誤')
            continue
        sweep = ellipse(c,r)
        if any(gap(sweep,region) <= hull for region in regions):
            errors.append(f'{item["id"]}：裝飾帆船整個漂移範圍須在可航區外')
        if terrain and not terrain_clearance(terrain, sweep, hull, filled=True):
            errors.append(f'{item["id"]}：裝飾帆船漂移觸陸')


def verify_extra_fields(sea, terrain, errors):
    data = sea['seaV14']
    if data.get('version') != 1:
        errors.append('seaV14：不支援的版本')
    swim = data['swim']
    require_binding(swim, 'seaV14.swim', errors)
    region = swim['polygon']
    surface = sea['surface']['surfaceY']
    if not polygon(region, 'seaV14.swim', errors, C.SEA_MARGIN):
        return
    wet(region, 'seaV14.swim', terrain, errors)
    far = max(C.dist_point_poly(p, BEACH) for p in region)
    if not 25 <= far <= 150 or swim.get('shoreOffsetRangeM') != [25, 150]:
        errors.append(f'seaV14.swim：離岸 {far:.1f} m，須在 25–150 m')
    if swim.get('gameSetting') is not True or '遊戲設定' not in swim.get('designNote',''):
        errors.append('seaV14.swim：擴張的浮球圈須標遊戲設定')
    if swim.get('surfaceY') != surface:
        errors.append('seaV14.swim：海面高度不符')
    expected_buoys = [C.P3(x, surface, z) for x, z, _ in C.resample(region, 10)]
    if swim.get('buoys') != expected_buoys:
        errors.append('seaV14.swim：浮球位置須沿開放水側每 10 m')
    ports = rows(swim.get('transfers'), 'swim.transfers', errors)
    legacy = next(b for b in sea['waterBodies'] if b['id'] == 'sea-swim')
    if [p.get('shore') for p in ports] != legacy['entryPoints']:
        errors.append('seaV14.swim：三組泳口須沿用原岸端')
    for t in ports:
        transfer(t, region, t['id'], surface, terrain, errors)
    rack = data['craftRack']
    require_binding(rack, 'craftRack', errors)
    if (rack.get('rental') is not True or set(rack.get('crafts', [])) != CRAFTS or rack.get('reach') != 3
            or rack.get('position') != sea['seaCenter']['craftRack']['position']):
        errors.append('craftRack：須在原器材架直租三種船具')
    stand(rack.get('position'), 'craftRack', terrain, errors)
    legacy_hazards = rows(sea['hazards'], 'hazards', errors)
    extra_hazards = rows(data['hazards'], 'seaV14.hazards', errors)
    if [h['id'] for h in legacy_hazards] != ['south-revetment', 'seawall-apron']:
        errors.append('hazards：舊版只使用原來的兩個禁區')
    north = next((h for h in extra_hazards if h['id'] == 'north-breakwater'), None)
    if north is None:
        errors.append('seaV14.hazards：缺少 north-breakwater')
    elif any(north['polygon'] in r['exclusions'] for r in sea['waterRoutes']):
        errors.append('waterRoutes：舊航道不應含 north-breakwater')
    for hazard in extra_hazards:
        require_binding(hazard, 'seaV14.hazards.' + hazard['id'], errors)
        verify_names(hazard, 'seaV14.hazards.' + hazard['id'], errors)
    hazard_items = legacy_hazards + extra_hazards
    hazards = [h['polygon'] for h in hazard_items if polygon(h.get('polygon'), h['id'], errors, bounds=C.WORLD_BOUNDS)]
    if any(gap(region, h)<1e-7 for h in hazards):
        errors.append('seaV14.swim：伸進禁入區')
    surf = sea['surfZone']['polygon']
    if gap(region, surf) < 1e-7:
        errors.append('seaV14.swim：伸進衝浪區')
    softs = rows(sea['softZones'], 'softZones', errors)
    soft = [z['polygon'] for z in softs if polygon(z.get('polygon'), z['id'], errors)]
    route_rows = rows(data['routes'], 'seaV14.routes', errors)
    routes = {r['craft']: r for r in route_rows}
    if set(routes) != CRAFTS or len(route_rows) != 3 or sea.get('sailRoute') != routes.get('sail'):
        errors.append('seaV14.routes：三種航道與 sailRoute 必須一致')
    for route in route_rows:
        check_route(route, region, surf, hazards, soft, rack.get('position'), surface, terrain, errors)
        for item in hazard_items:
            h = item.get('polygon')
            if (item['id'] in ('north-breakwater', 'south-revetment') and h in hazards
                    and not C.polygon_problems(route.get('corridor'), route['id'], C.SEA_BOUNDS)
                    and gap(route['corridor'], h) < 50):
                errors.append(f'{route["id"]}：航界與 {item["id"]} 淨距不足 50 m')
    verify_soft(softs, routes, region, surf, hazards, sea['sailingShow']['boats'], terrain, errors)
    check_pois(rows(sea['waterPois'], 'waterPois', errors), routes, region, hazards, soft, surf, surface, terrain, errors)
    check_motion(sea['speeds'], sea['wind'], errors)
    check_scenery(rows(sea['farLandmarks'], 'farLandmarks', errors), rows(sea['decorBoats'], 'decorBoats', errors),
                  [region] + [r['corridor'] for r in routes.values()], terrain, errors)
    for k in ('softZone', 'returnHome', 'towFade', 'swimEdgeWarn'):
        lint(data['lines'].get(k, {}).get('text'), 'lines.'+k, errors)
    sign = data['signboard']
    if '遊戲設定' not in sign.get('gameNote','') or '{d}' not in sign.get('wind',''):
        errors.append('signboard：缺少遊戲設定或風向佔位符')
    for k, v in sign.items():
        lint(v, 'signboard.'+k, errors)
    for k in ('lines','signboard','craftRack'):
        verify_names(data[k], 'seaV14.'+k, errors)
    for k in ('wind','softZones','decorBoats','speeds','returnGraph'):
        value = sea[k]
        for row in value if isinstance(value, list) else [value]:
            if k in ('wind','decorBoats','returnGraph'):
                require_binding(row, k, errors)
            # Graph nodes have coordinates/IDs only. Only its own note is copy.
            verify_names({field: val for field, val in row.items() if field not in ('nodes','domains')}, k, errors)
    for route in route_rows:
        verify_names(route, route['id'], errors)
    verify_names(swim, 'seaV14.swim', errors)
    graph = sea['returnGraph']
    if polygon(graph.get('region'), 'returnGraph.region', errors, C.SEA_MARGIN):
        wet(graph['region'], 'returnGraph.region', terrain, errors)
        if any(gap(graph['region'], h) < 1e-7 for h in hazards):
            errors.append('returnGraph.region：涵蓋了防波堤禁入區')
    from v14_return_graph import verify_return_graph
    verify_return_graph(sea, errors)


@lru_cache(maxsize=4)
def _checked(encoded, terrain):
    errors = []
    try:
        verify_extra_fields(json.loads(encoded), terrain, errors)
    except (KeyError, IndexError, TypeError, ValueError, AttributeError, StopIteration) as exc:
        # A broken dependency can make later cross-references meaningless. The
        # verifier must still reject the file before any generator writes it.
        errors.append(f'seaV14：欄位或參照格式錯誤：{exc}')
    return tuple(errors)


def check_water_extras(sea, terrain, errors):
    keys = ('seaV14','surface','waterBodies','waterRoutes','seaCenter','sailRoute','softZones','waterPois','returnGraph',
            'speeds','wind','farLandmarks','decorBoats','hazards','surfZone','sailingShow')
    data = {k: sea[k] for k in keys if k in sea}
    errors.extend(_checked(json.dumps(data, ensure_ascii=False, sort_keys=True), terrain))
