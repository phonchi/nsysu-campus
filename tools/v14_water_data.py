"""v14 海上活動資料。所有座標為遊戲設定，研究量測見 artifacts/v14/research/r2-astra.md。

與 v12 共用海平面、岸端及部分模型；舊 loader 只會看見原來的水域與航道。
"""
import v12_world_common as C
from v12_world_common import P2, P3
from v14_return_graph import build_return_graph


SWIM_V14 = [
    (-342, 90), (-385, 90), (-387, 50), (-393, 18), (-403, -12),
    (-413, -26), (-464, -26), (-473, -4), (-477, 18), (-477, 190),
    (-470, 218), (-459, 234), (-342, 234),
]
SUP_CORRIDOR_V14 = [
    (-344, 40), (-360, 0), (-376, -88), (-409, -159), (-460, -226),
    (-488, -264), (-620, -264), (-662, -210), (-662, 187), (-649, 300),
    (-618, 339), (-600, 331), (-575, 318), (-557, 311), (-540, 303),
    (-518, 290), (-492, 278), (-465, 264), (-435, 246), (-406, 242),
    (-382, 228), (-352, 160), (-344, 82),
]
OFFSHORE_CORRIDOR_V14 = [
    (-344, 40), (-360, 0), (-376, -88), (-409, -159), (-460, -226),
    (-490, -278), (-519, -360), (-525, -426), (-545, -470), (-876, -470),
    (-876, 360), (-862, 380), (-713, 380), (-671, 360), (-618, 339),
    (-600, 331), (-575, 318), (-557, 311), (-540, 303), (-518, 290),
    (-492, 278), (-465, 264), (-435, 246), (-406, 242), (-382, 228),
    (-352, 160), (-344, 82),
]
NORTH_BREAKWATER = [
    (-474, 342), (-494, 346), (-544, 365), (-601, 394), (-653, 417),
    (-702, 453), (-740, 476), (-734, 490), (-696, 469), (-646, 434),
    (-593, 410), (-537, 382), (-488, 361), (-470, 356),
]
SUP_WAYPOINTS = [
    (-346, 62), (-372, 54), (-380, 15), (-397, -35), (-451, -70),
    (-535, -55), (-596, 5), (-605, 118), (-507, 114), (-499, -34),
    (-447, -68), (-394, -42), (-374, 12), (-352, 58),
]
KAYAK_WAYPOINTS = [
    (-346, 72), (-372, 55), (-381, 15), (-399, -40), (-493, -150),
    (-605, -320), (-701, -436), (-827, -413), (-855, -240), (-850, 120),
    (-820, 316), (-716, 339), (-641, 281), (-650, 125), (-523, 106),
    (-505, -42), (-443, -81), (-394, -40), (-375, 16), (-353, 65),
]
SAIL_WAYPOINTS = [
    (-346, 52), (-373, 46), (-384, 5), (-409, -52), (-547, -144),
    (-743, -285), (-838, -215), (-859, 105), (-809, 317), (-701, 322),
    (-647, 253), (-636, 132), (-518, 110), (-501, -46), (-423, -68),
    (-393, -38), (-375, 12), (-352, 50),
]

CRAFTS = ('sup', 'kayak', 'sail')
OFFSHORE_CRAFTS = ('kayak', 'sail')


def setting(note, *source_ids):
    return {'basis': 'schematic', 'designNote': note, **C.binding(*source_ids)}


def polygon(coords):
    return [P2(x, z) for x, z in coords]


def water_pois(y):
    def poi(id_, kind, name, text, xy, radius, crafts, model, sources=(), named=()):
        entry = {
            'id': id_, 'kind': kind, 'position': P3(xy[0], y, xy[1]), 'radius': radius,
            'name': name, 'label': name, 'crafts': list(crafts), 'model': model, 'named': list(named),
            **setting('浮標與航線位置示意。', *sources),
        }
        if text:
            entry['discover'] = {'title': name, 'text': text}
        return entry

    return [
        poi('poi-start-sup', 'start', '立槳繞標起點（示意）', '找到立式划槳的計時起點。', (-500, -55), 10, ('sup',), 'start_gate', ('S15',)),
        poi('poi-start-kayak', 'start', '獨木舟繞標起點（示意）', '找到獨木舟的計時起點。', (-614, -205), 10, ('kayak',), 'start_gate', ('S15',)),
        poi('poi-start-sail', 'start', '帆船繞標起點（示意）', '找到雷射型帆船的計時起點。', (-800, -240), 10, ('sail',), 'start_gate', ('S15',)),
        poi('poi-rest-platform', 'raft', '海上休息浮台（示意）', '划抵外海休息浮台，回望下水的沙灘。', (-592, 90), 10, CRAFTS, 'rest_raft'),
        poi('poi-weather-buoy', 'lookout', '外海觀測浮標（示意）', '抵達外海觀測浮標，遠處海面一望無際。', (-550, 85), 10, CRAFTS, 'obs_buoy'),
        poi('poi-sunset', 'lookout', '夕陽觀測浮標（示意）', '船頭轉向西方，從海上看夕陽。', (-824, 83), 14, OFFSHORE_CRAFTS, 'obs_buoy', ('S12',)),
        poi('poi-cape-cleanup', 'start', '北岬淨海（情境活動）', '北岬辦過淨灘，這裡用浮標練習海上回收。', (-565, -429), 12, OFFSHORE_CRAFTS,
            'obs_buoy', ('S16',), ('北岬淨海',)),
        poi('poi-recycle-raft', 'drop', '下水灣回收浮台', '靠上回收浮台，留在船上就能交付物品。', (-366, 60), 6, CRAFTS, 'rest_raft'),
        poi('poi-north-reef', 'lookout', '柴山海岸觀測點（示意）', '從浮標遠望珊瑚礁岩岸，留意岸邊落石。', (-555, -450), 6, OFFSHORE_CRAFTS,
            'obs_buoy', ('S16', 'S19', 'S20'), ('柴山海岸',)),
        poi('poi-regatta-ring', 'lookout', '帆船賽伴航圈（情境）', '來到帆船賽區外側，近看帆船乘風繞標。', (-633, 249), 10, CRAFTS, 'obs_buoy', ('S7',)),
        poi('poi-port-watch', 'lookout', '南側外海觀測點（示意）', '抵達南側外海觀測點，遙望防波堤與航道。', (-720, 310), 14, OFFSHORE_CRAFTS, 'obs_buoy'),
        poi('poi-drifting-paddle', 'lookout', '外海船槳浮標（示意）', '外海偶爾會有船槳漂過，撈起後送回回收浮台。', (-525, -134), 8, CRAFTS, 'obs_buoy'),
        poi('poi-tow-training', 'lookout', '救生訓練浮標（示意）', '外海救生訓練示意浮標，海泳時偶爾有拖帶練習。', (-627, 6), 8, CRAFTS, 'obs_buoy', ('S4', 'S13')),
        poi('poi-port-marker', 'marker', '港口警戒浮標（示意）', None, (-718, 346), 6, OFFSHORE_CRAFTS, 'marker_buoy'),
    ]


def far_landmarks(y, ground):
    def landmark(id_, kind, label, fallback, p, radius, model, sources=(), named=()):
        return {
            'id': id_, 'kind': kind, 'label': label, 'labelFallback': fallback, 'position': p,
            'yaw': 0, 'scale': 1, 'model': model, 'footprintRadiusM': radius, 'named': list(named),
            **setting('遠景位置示意，僅供海上觀察。', *sources),
        }

    hill = landmark('far-cijin-hill', 'hill', '旗津旗後山（示意）', '港口山形（情境）',
                    P3(-580, y, 580), 35, 'far_hill', ('S18',), ('旗津旗後山',))
    lighthouse = landmark('far-cijin-lighthouse', 'lighthouse', '高雄燈塔（示意）', '港口燈塔（情境）',
                          hill['position'][:], 3, 'far_lighthouse', ('S18',), ('高雄燈塔',))
    # position is the island base; W5 obtains the summit height from the rendered hill.
    lighthouse['placement'] = {'anchor': hill['id'], 'heightMode': 'model-top'}
    lighthouse['light'] = {'color': '#fff4d0', 'periodS': 4}
    result = [hill, lighthouse]
    for id_, x, z in [('far-north-light', -625, 434), ('far-south-light', -710, 472)]:
        # Color and lighting are schematic. Do not assign official navigation signals.
        result.append(landmark(id_, 'beacon', '港口防波堤燈杆（示意）', '港口防波堤燈杆（示意）',
                               P3(x, ground(x, z), z), 2, 'far_beacon'))
    for id_, kind, label, fallback, path, radius, model, period, source_ids, named in (
        ('far-research-vessel', 'vessel-research', '新海研3號（情境重現）', '海洋研究船（情境）',
         [(-742, 555), (-695, 552)], 24, 'far_research_ship', 240, ('S17',), ('新海研3號',)),
        ('far-cargo-ship', 'vessel-cargo', '外海貨輪（情境）', '外海貨輪（情境）',
         [(-846, 461), (-790, 451)], 34, 'far_cargo_ship', 300, (), ()),
    ):
        positions = [P3(x, y, z) for x, z in path]
        ship = landmark(id_, kind, label, fallback, positions[0], radius, model, source_ids, named)
        ship['motion'] = {'path': positions, 'periodS': period, 'when': ['day', 'sunset']}
        result.append(ship)
    return result


def add_water_extras(sea, sea_y, sand, ground, regatta_polygon):
    extra_hazards = [{
        'id': 'north-breakwater', 'kind': 'breakwater', 'polygon': polygon(NORTH_BREAKWATER),
        **setting('沿南面防波堤北緣的禁入帶；實際堤岸與消波塊的位置未經測繪。'),
    }]
    swim = {
        'id': 'sea-swim', 'polygon': polygon(SWIM_V14), 'surfaceY': sea_y,
        'buoys': [P3(x, sea_y, z) for x, z, _ in C.resample(SWIM_V14, 10)],
        'transfers': [{'id': f'swim-{int(shore[2])}', 'shore': shore, 'water': P3(-344, sea_y, shore[2])}
                      for shore in sea['waterBodies'][0]['entryPoints']],
        'gameSetting': True, 'shoreOffsetRangeM': [25, 150],
        **setting('浮球圈範圍為遊戲設定，真實游泳區更靠近岸邊。', 'S1', 'S2', 'S4'),
    }
    # Keep the authored boundaries. Both route planning and movement sweep the hull against them.
    exclusions = [swim['polygon'], sea['surfZone']['polygon'], *(h['polygon'] for h in [*sea['hazards'], *extra_hazards])]
    routes = []
    for craft, corridor, course, model, sources in (
        ('sup', SUP_CORRIDOR_V14, SUP_WAYPOINTS, 'sup_board', ('S2', 'S3', 'S15')),
        ('kayak', OFFSHORE_CORRIDOR_V14, KAYAK_WAYPOINTS, 'kayak', ('S2', 'S3', 'S12', 'S15')),
        ('sail', OFFSHORE_CORRIDOR_V14, SAIL_WAYPOINTS, 'laser_dinghy', ('S2', 'S3', 'S15')),
    ):
        x, z = course[0]
        shore = P3(-327.7, sand(-327.7, z), z)
        routes.append({
            'id': f'{craft}-loop', 'waterId': 'sea-swim', 'craft': craft, 'model': model,
            'dock': {'id': f'dock-{craft}', 'shore': shore, 'water': P3(x, sea_y, z)},
            'launchPoint': shore, 'returnPoint': shore, 'spawn': P2(x, z),
            'corridor': polygon(corridor), 'waypoints': polygon(course), 'exclusions': exclusions,
            'hullClearanceM': 3, 'closed': True, 'lengthM': C.num(C.path_length(course + course[:1]), 2),
            **setting('器材依海域中心清單，自行駕駛與航行範圍為遊戲設定。', *sources),
        })
    soft_zones = [{
        'id': 'regatta-course', 'kind': 'regatta', 'polygon': polygon(regatta_polygon), 'crafts': list(CRAFTS),
        **setting('帆船賽航線外側十二公尺為保留區，請沿邊界繞行。', 'S7'),
    }]
    rack = {
        'position': sea['seaCenter']['craftRack']['position'], 'rental': True, 'crafts': list(CRAFTS), 'reach': 3,
        **setting('沙灘器材架可直接租船，位置與租借方式為遊戲設定。', 'S3', 'S15'),
    }
    lines = {
        'softZone': {'text': '前方是帆船賽保留區，請沿邊界繞行。', 'sourceIds': []},
        'returnHome': {'text': '啟動快速回航，馬上回到下水點並歸還船具。', 'sourceIds': []},
        'towFade': {'text': '救生員召回中，正沿安全航線加速返回岸上。', 'sourceIds': []},
        'swimEdgeWarn': {'text': '接近浮球線了，轉身朝沙灘游回去。', 'sourceIds': []},
    }
    signboard = {
        'gameNote': '浮球圈與航行範圍為遊戲設定，真實游泳區更靠近岸邊。',
        'wind': '今日遊戲風向：{d}風。',
        'weatherNote': '浪高與風向依日期產生，非即時海象，僅供示意。',
        'rack': '沙灘器材架可直接借船，航行範圍為遊戲示意。',
        'sail': '器材依海域中心清單，自行駕駛為遊戲設定。',
    }
    sea['seaV14'] = {
        'version': 1, 'swim': swim, 'routes': routes, 'hazards': extra_hazards, 'craftRack': rack, 'lines': lines, 'signboard': signboard,
    }
    sea['sailRoute'] = routes[2]
    sea['softZones'] = soft_zones
    sea['waterPois'] = water_pois(sea_y)
    sea['returnGraph'] = build_return_graph(swim, routes, soft_zones)
    sea['speeds'] = {
        'version': 1, 'swimSea': {'cruise': 2.4, 'sprint': 3.6, 'tauS': .25}, 'swimPool': {'cruise': 1.65},
        'sup': {'cruise': 4, 'sprint': 6, 'tauS': .5, 'turnDegPerS': 140},
        'kayak': {'cruise': 5.5, 'sprint': 8.2, 'tauS': .7, 'turnDegPerS': 110},
        'sail': {'run': 9, 'reach': 7, 'noGo': 2.5, 'noGoDeg': 45, 'tauS': .9, 'turnDegPerS': 80},
        'stamina': {'cruisePerS': 1 / 240, 'sprintPerS': 1 / 45, 'restPerS': 1 / 40, 'restDelayS': 2},
        'craftSprint': {'drainS': 12, 'refillS': 8},
        'rescue': {'min': 2.5, 'max': 13, 'targetS': 12, 'fadeAfterS': 10},
    }
    sea['wind'] = {
        'algorithm': 'daily-wind-v1', 'implementedBy': 'src/walk/water-v14-data.ts', 'timezone': 'Asia/Taipei', 'fromDeg': list(range(0, 360, 45)),
        'seedXor': 0x77696e64, 'qa': 'qa=1&qaWind=<deg>',
        **setting('風向依臺北日期決定，作為遊戲設定。'),
    }
    sea['farLandmarks'] = far_landmarks(sea_y, ground)
    sea['decorBoats'] = [
        {'id': f'decor-{i + 1}', 'center': P2(x, z), 'r': r, 'phase': C.num(1.3 * i), 'hullRadiusM': 4.06,
         **setting('裝飾帆船在航區外沿橢圓漂移，位置示意。')}
        for i, (x, z, r) in enumerate([(-849, -692, 30), (-724, -620, 38), (-843, -596, 46),
                                      (-715, -540, 54), (-829, -510, 62)])
    ]
