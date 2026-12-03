"""tools/verify_v12_world.py 的反例測試：資料正確時沒有錯誤，每一種承諾的檢查都真的會抓到問題。

    python3 -B -m unittest tests/verify_v12_world_test.py

要先跑過 apply_v12_sea.py、apply_v12_bus.py、apply_v12_sports.py、apply_v12_sea_events.py。
"""
import copy
import importlib.util
import sys
import unittest
from pathlib import Path

TOOLS = Path(__file__).resolve().parents[1] / 'tools'
sys.path.insert(0, str(TOOLS))
spec = importlib.util.spec_from_file_location('verify_v12_world', TOOLS / 'verify_v12_world.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
import v12_world_common as C  # noqa: E402
import verify_v14_water as V14  # noqa: E402
from v14_return_graph import verify_return_graph  # noqa: E402

BASE = module.load()


class VerifyV12WorldTests(unittest.TestCase):
    def setUp(self):
        self.d = copy.deepcopy(BASE)

    def errors(self):
        return module.verify(self.d)[0]

    def assertCaught(self, needle):
        found = self.errors()
        self.assertTrue(any(needle in e for e in found), f'沒有抓到「{needle}」；錯誤清單：{found[:8]}')

    def route(self, rid='campus-bus'):
        return next(r for r in self.d['bus']['routes'] if r['id'] == rid)

    def test_authored_data(self):
        self.assertEqual(self.errors(), [])

    # ---- 來源 ----
    def test_unapproved_url(self):
        self.d['sea']['sailingShow']['sources'] = ['https://www.nsysu.edu.tw/']
        self.assertCaught('不是核准的網址')

    def test_unknown_source_id(self):
        self.d['sports']['facilities'][0]['sourceIds'] = ['S99']
        self.assertCaught('不在來源登錄裡')

    def test_local_source_outside_data_sources(self):
        self.d['bus']['routes'][0]['sourceFiles'] = ['docs/spec-v12.md']
        self.assertCaught('data/sources/**')

    def test_stray_url_anywhere(self):
        self.d['sea']['seaCenter']['designNote'] = 'https://example.com/map'
        self.assertCaught('不是核准的來源')

    # ---- 幾何 ----
    def test_polygon_outside_play_bounds(self):
        self.d['sports']['facilities'][0]['polygon'][0] = [-900.0, 0.0]
        self.assertCaught('PLAY_BOUNDS')

    def test_self_intersecting_polygon(self):
        poly = self.d['sea']['surfZone']['polygon']
        poly[1], poly[2] = poly[2], poly[1]
        self.assertCaught('自我相交')

    def test_swim_zone_too_far_from_beach(self):
        self.d['sea']['waterBodies'][0]['polygon'][3] = [-420.0, 160.0]
        self.assertCaught('25–60')

    def test_swim_zone_into_breakwater(self):
        self.d['sea']['hazards'][0]['polygon'] = [[-331.0, 150.0], [-380.0, 150.0], [-380.0, 300.0], [-331.0, 300.0]]
        self.assertCaught('伸進禁入區')

    # ---- 帆船 ----
    def test_sailing_crosses_craft_corridor_between_vertices(self):
        boat = self.d['sea']['sailingShow']['boats'][0]
        boat['path'] = [[-490, -0.655, 210], [-420, -0.655, 210], [-490, -0.655, 220]]
        self.assertCaught('corridor 不足 10 m')

    def test_sailing_gap_checks_segments_not_only_vertices(self):
        self.assertEqual(C.path_polygon_gap([[-2, 0], [2, 0]], [[-1,-1],[1,-1],[1,1],[-1,1]]), 0)
        self.assertEqual(C.path_polygon_gap([[-20, 0], [-11, 0]], [[-1,-1],[1,-1],[1,1],[-1,1]]), 10)

    def test_seven_boats(self):
        self.d['sea']['sailingShow']['boats'].pop()
        self.assertCaught('兩隊各 4 艘')

    def test_uneven_teams(self):
        self.d['sea']['sailingShow']['boats'][0]['team'] = 'osaka'
        self.assertCaught('兩隊各 4 艘')

    def test_boat_inside_swim_zone(self):
        self.d['sea']['sailingShow']['boats'][0]['path'] = [[-360.0, -0.6, 150.0], [-360.0, -0.6, 160.0]]
        self.assertCaught('游泳區外側')

    # ---- 公車 ----
    def test_stop_order(self):
        occ = self.route()['stopOccurrences']
        occ[1], occ[2] = occ[2], occ[1]
        self.assertCaught('站序')

    def test_return_trip_must_skip_admin(self):
        r = self.route()
        admin = next(o for o in self.route('orange-1-ext')['stopOccurrences'] if o['stopId'] == 'admin-down')
        r['stopOccurrences'].insert(-1, dict(admin))
        self.assertCaught('站序')

    def test_broken_edge_chain(self):
        leg = self.route()['legs'][2]
        del leg['sourceEdgeIds'][len(leg['sourceEdgeIds']) // 2]
        self.assertCaught('路徑斷開')

    def test_unknown_edge(self):
        self.route()['legs'][0]['sourceEdgeIds'][0] = '0-999999'
        self.assertCaught('不是 graph 上的可行車邊')

    def test_path_gap_between_legs(self):
        self.route()['legs'][3]['path'][0][0] += 30
        self.assertCaught('不連續')

    def test_stale_graph_revision(self):
        self.d['graph']['nodes'][0]['p'][0] += 1
        self.assertCaught('revision')

    def test_tight_turnaround(self):
        patch = next(p for p in self.d['bus']['roadPatches'] if p['id'] == 'la-forecourt')
        cx = sum(p[0] for p in patch['centerline']) / len(patch['centerline'])
        cz = sum(p[2] for p in patch['centerline']) / len(patch['centerline'])
        patch['centerline'] = [[cx + (p[0] - cx) * 0.5, p[1], cz + (p[2] - cz) * 0.5] for p in patch['centerline']]
        self.assertCaught('轉彎半徑')

    # ---- 運動 ----
    def test_missing_venue(self):
        self.d['sports']['facilities'] = [v for v in self.d['sports']['facilities'] if v['id'] != 'rink']
        self.assertCaught('缺少場地 rink')

    def test_track_gate_sequence(self):
        course = next(c for c in self.d['sports']['courses'] if c['mode'] == 'run')
        course['requiredGateSequence'] = course['requiredGateSequence'][:-1]
        self.assertCaught('4 個 gate')

    def test_portal_inside_gym(self):
        if self.d['gymBoxes'] is None:
            self.skipTest('沒有體育館碰撞盒')
        x, z = C.landmark_to_world('gym', 0.0, 0.0)
        self.d['sports']['portals'][0]['exteriorTrigger'] = [x, 0.0, z]
        self.assertCaught('實心碰撞盒')

    def test_equipment_outside_room(self):
        self.d['sports']['equipment'][0]['position'][0] += 100
        self.assertCaught('必須在室內房間裡')

    # ---- 台詞與事件 ----
    def test_line_too_long(self):
        self.d['sea']['lines']['storm']['text'] = '遇' * 29
        self.assertCaught('超過 28 字')

    def test_half_width_punctuation(self):
        self.route()['announcements']['board'] = '歡迎上車,請坐穩。'
        self.assertCaught('半形標點')

    def test_unapproved_claim(self):
        self.route()['announcements']['board'] = '上車請刷卡。'
        self.assertCaught('未核准的敘述')

    def test_surf_step_needs_presentation(self):
        event = next(e for e in self.d['npcs']['events'] if e['id'] == 'ev-surf-class')
        del next(s for s in event['activity']['steps'] if s['kind'] == 'rhythm')['presentation']
        self.assertCaught("presentation:'surf'")

    def test_missing_npc(self):
        self.d['npcs']['npcs'] = [n for n in self.d['npcs']['npcs'] if n['id'] != 'lifeguard-sea']
        self.assertCaught('缺少 NPC lifeguard-sea')

    def test_water_path_on_land(self):
        self.d['sea']['sailingShow']['boats'][0]['path'][0] = [-280, -0.6, 100]
        self.assertCaught('水面探測失敗')

    def test_return_too_far_from_water(self):
        self.d['sea']['waterBodies'][0]['safeReturnPoints'][0][0] += 3
        self.assertCaught('0.4–2.5')

    def test_exit_inside_water(self):
        self.d['sea']['waterBodies'][0]['exitPoints'][0][0] = -350
        self.assertCaught('0.4–2.5')

    def test_launch_too_close_to_water(self):
        self.d['sea']['waterRoutes'][0]['launchPoint'][0] = -330.1
        self.assertCaught('0.4–2.5')

    def test_forecourt_wrong_center(self):
        self.d['bus']['forecourt']['center'] = [-300, -800]
        self.assertCaught('離新中心')

    def test_forecourt_steep_terrain(self):
        patch = next(p for p in self.d['bus']['roadPatches'] if p['id']=='la-forecourt')
        patch['centerline'][0] = [0,100,-900]
        self.assertCaught('地表高差')

    def test_boarding_on_bus_centerline(self):
        s=self.d['bus']['stops'][0]
        s['boardingPoint']=s['berth']['position'][:]
        self.assertCaught('離路徑中心線不足')

    def test_alighting_floats_above_ground(self):
        self.d['bus']['stops'][0]['alightingPoints'][0][1]+=3
        self.assertCaught('不可站立')

    def test_driver_on_bus_centerline(self):
        n=next(n for n in self.d['npcs']['npcs'] if n['id']=='bus-driver-campus')
        p=self.d['bus']['stops'][0]['berth']['position']
        n['schedule']['day']={'at':[p[0],p[2]]}
        self.assertCaught('司機離路徑中心線不足')

    def test_portal_return_inside_solid(self):
        p=self.d['sports']['portals'][0]['exteriorReturnPoints'][0]
        p[0],p[2]=C.landmark_to_world('gym',0,0)
        self.assertCaught('實心碰撞盒')

    def test_equipment_exit_inside_equipment(self):
        e=self.d['sports']['equipment'][0]
        e['exitPoints'][0]=e['position'][:]
        self.assertCaught('器材實心盒')

    def test_missing_scene_for_loader(self):
        self.d['fitness']['scenes']=[]
        self.assertCaught('loader scenes')

    def test_facility_missing_kind(self):
        del self.d['sports']['facilities'][0]['kind']
        self.assertCaught('場地必須有 kind、id')


class VerifyWaterExpansionTests(unittest.TestCase):
    """Exercise individual W1 failure paths without rebuilding the data or baking navigation."""
    def setUp(self):
        self.sea = copy.deepcopy(BASE['sea'])
        self.overlay = self.sea['seaV14']
        self.errors = []

    def caught(self, text):
        self.assertTrue(any(text in error for error in self.errors), self.errors)

    def test_water_bounds_reserve_four_metres(self):
        self.assertFalse(V14.polygon([[-879, 20], [-870, 30], [-870, 10]], 'sail', self.errors, C.SEA_MARGIN))
        self.caught('SEA_BOUNDS')
        self.assertTrue(V14.polygon([[-876, 20], [-870, 30], [-870, 10]], 'sail', [], C.SEA_MARGIN))

    def test_depth_and_nearby_dry_land_are_independent(self):
        class TestTerrain:
            sea_level = -.6
            def __init__(self, shallow):
                self.shallow = shallow
            def height_at(self, x, z):
                if self.shallow:
                    return -.89
                return 1 if x >= 5 else -2
        area = ((0, 0), (0, 2), (2, 0))
        self.assertIn('水面探測失敗', V14.water_depth(TestTerrain(True), area))
        self.assertIn('10 m 內有陸地', V14.water_depth(TestTerrain(False), area))

    def test_wrong_boat_dock_and_sail_alias(self):
        self.sea['sailRoute']['craft'] = 'kayak'
        route = self.overlay['routes'][0]
        route['dock']['shore'] = [*route['dock']['water']]
        V14.check_water_extras(self.sea, None, self.errors)
        self.caught('sailRoute')
        self.caught('岸端')

    def test_enlarged_swim_must_be_schematic(self):
        self.overlay['swim']['designNote'] = '浮球線'
        self.overlay['swim']['polygon'][8][0] = -520
        V14.check_water_extras(self.sea, None, self.errors)
        self.caught('25–150')
        self.caught('遊戲設定')

    def test_regatta_whole_track_must_be_inside_convex_softzone(self):
        soft = self.sea['softZones']
        soft[0]['polygon'][1] = [-575, 205]
        self.sea['sailingShow']['boats'][0]['path'][2] = [-645, -.6, 250]
        V14.verify_soft(soft, {}, self.overlay['swim']['polygon'], self.sea['surfZone']['polygon'],
                        [h['polygon'] for h in self.sea['hazards']], self.sea['sailingShow']['boats'], None,
                        self.errors)
        self.caught('凸')
        self.caught('賽艇軌跡')

    def test_poi_activity_radius_and_decorative_marker(self):
        rows = self.sea['waterPois']
        start = next(p for p in rows if p['kind'] == 'start')
        start['position'] = [-345, -.6, 65]
        marker = next(p for p in rows if p['kind'] == 'marker')
        marker['discover'] = {'title': '不應打卡', 'text': '不應打卡'}
        routes = {r['craft']: r for r in self.overlay['routes']}
        V14.check_pois(rows, routes, self.overlay['swim']['polygon'], [h['polygon'] for h in self.sea['hazards']],
                       [s['polygon'] for s in self.sea['softZones']], self.sea['surfZone']['polygon'], -.6, None, self.errors)
        self.caught('POI 半徑')
        self.caught('marker 不得有 discover')

    def test_wind_speed_guard(self):
        speeds = self.sea['speeds']
        speeds['swimPool']['cruise'] = 2
        speeds['sail']['run'] = 14
        self.sea['wind']['fromDeg'] = []
        V14.check_motion(speeds, self.sea['wind'], self.errors)
        for text in ('1.65', '13', 'wind'):
            self.caught(text)

    def test_forbidden_and_unsourced_names_in_nested_copy(self):
        for text, ids in [('新海研３號的母港在高雄。', ['S17']), ('北堤綠燈', ['S18']),
                          ('北岬淨海（情境活動）', []), ('海上三鐵', ['S15']),
                          ('高雄燈塔（示意）', []), ('柴山海岸的珊瑚礁', ['S19'])]:
            with self.subTest(text=text):
                errors = []
                V14.verify_names({'discover': {'text': text}, 'sourceIds': ids}, 'poi', errors)
                self.assertTrue(errors)
        V14.verify_names({'label':'柴山海岸觀測點','discover':{'text':'觀察珊瑚礁'},
                          'sourceIds':['S19','S16']},'poi',self.errors)
        self.assertEqual(self.errors, [])

    def test_water_terms_require_local_sources_in_event_and_poi_copy(self):
        for term, source in [('旗後', 'S18'), ('壽山', 'S20'), ('北岬', 'S16'),
                             ('珊瑚礁', 'S16'), ('珊瑚礁', 'S20')]:
            with self.subTest(term=term, source=source):
                text = f'請從浮標觀察{term}。'
                item = {'sourceIds': [source], 'steps': [{'text': text}]}
                errors = []
                C.verify_names(item, 'waterEvent', errors)
                self.assertEqual(errors, [])
                item['steps'][0]['sourceIds'] = ['S3']
                C.verify_names(item, 'waterEvent', errors)
                self.assertTrue(any(term in e and source in e for e in errors))
                if term in C.NAMED_TERMS:
                    errors = []
                    C.check_named_list({'label': text, 'named': []}, 'poi', errors)
                    self.assertTrue(any(term in e for e in errors))
                    errors = []
                    C.verify_names({'labelFallback': text, 'sourceIds': [source]}, 'poi', errors)
                    self.assertTrue(any('備用名稱' in e for e in errors))

    def test_unverified_wildlife_rejected_even_with_source_ids(self):
        for term in ('海豚', '海龜'):
            with self.subTest(term=term):
                text = f'可以看見{term}。'
                self.assertTrue(any(term in e for e in C.lint_line(text)))
                errors = []
                C.verify_names({'discover': {'text': text}, 'sourceIds': ['S16']}, 'poi', errors)
                self.assertTrue(any(term in e for e in errors))

    def test_named_metadata_and_rendered_waterline(self):
        V14.check_named_list({'label': '高雄燈塔（示意）', 'sourceIds': ['S18'], 'named': []},
                             'lighthouse', self.errors)
        self.caught('named')
        class NearWaterline:
            sea_level = -.6
            def height_at(self, x, z):
                return -.93  # 27.5 cm below the rendered -0.655 m surface
        self.assertIn('水面探測失敗', V14.water_depth(NearWaterline(), ((0, 0), (0, 2), (2, 0))))

    def test_stranded_offshore_cells_without_return_approach(self):
        graph = self.sea['returnGraph']
        kayak = next(d for d in graph['domains'] if d['id'] == 'kayak')
        kayak['nodes'] = [n for n in kayak['nodes'] if n['next'] is None]
        graph['nodes'] = [n for d in graph['domains'] for n in d['nodes']]
        verify_return_graph(self.sea, self.errors)
        self.caught('看不到返航節點')

    def test_hill_and_lighthouse_footprints_clear_terrain(self):
        marks = self.sea['farLandmarks']
        hill = next(v for v in marks if v['kind'] == 'hill')
        tower = next(v for v in marks if v['kind'] == 'lighthouse')
        terrain = C.Terrain()
        region = self.overlay['routes'][1]['corridor']
        # The first location is on the rendered beach; the second is on dry DEM outside it.
        for x, z in [(-250, 150), (-625, 434)]:
            with self.subTest(x=x, z=z):
                hill['position'] = tower['position'] = [x, terrain.sea_level, z]
                errors = []
                V14.check_scenery([hill, tower], [], [region], terrain, errors)
                for mark in (hill, tower):
                    self.assertTrue(any(e.startswith(mark['id']) and '足跡進入乾地' in e for e in errors), errors)

    def test_lighthouse_inherits_hill_height(self):
        tower = next(v for v in self.sea['farLandmarks'] if v['kind'] == 'lighthouse')
        tower['position'][1] = 24
        V14.check_scenery(self.sea['farLandmarks'], [], [self.overlay['routes'][1]['corridor']], None, self.errors)
        self.caught('高度由山頂模型決定')

    def test_research_vessel_keeps_sixty_metres_from_players(self):
        ship = next(v for v in self.sea['farLandmarks'] if v['kind'] == 'vessel-research')
        ship['motion']['path'] = [[-742,-.6,415], [-695,-.6,412]]
        V14.check_scenery([ship], [], [self.overlay['routes'][1]['corridor']], None, self.errors)
        self.caught('須至少 60 m')

    def test_moving_landmark_sweeps_entire_segment(self):
        ship = next(l for l in self.sea['farLandmarks'] if l['kind'] == 'vessel-cargo')
        ship['motion']['path'] = [[-920,-.6,100], [-260,-.6,100]]
        V14.check_scenery(self.sea['farLandmarks'], self.sea['decorBoats'],
                          [self.overlay['routes'][1]['corridor']], None, self.errors)
        self.caught('遠景足跡進入可航區')

    def test_graph_dangling_or_cyclic_next(self):
        graph = self.sea['returnGraph']
        domain = graph['domains'][0]
        row = next(n for n in domain['nodes'] if n['next'])
        for next_id in ('不存在', row['id']):
            with self.subTest(next_id=next_id):
                row['next'] = next_id
                graph['nodes'] = [n for d in graph['domains'] for n in d['nodes']]
                errors = []
                verify_return_graph(self.sea, errors)
                self.assertTrue(any('next' in e for e in errors), errors)


class ExclusionApproachCoverageTests(unittest.TestCase):
    def test_thin_corridor_can_fail_only_the_exclusion_edge_probes(self):
        from v14_return_graph import Domain, _verify_nodes
        # The 12 m grid misses this narrow inlet between z=3 and z=5.
        region = [[0, 3], [450, 3], [450, 5], [0, 5]]
        exclusion = [[425, 0], [435, 0], [435, 4], [425, 4]]
        dock = {'water': [1, -.6, 4], 'shore': [1, 0, 6]}
        nodes = [{'id': 'dock', 'p': [1, 4], 'next': None, 'dist': 0, 'landing': dock['shore']}]
        errors = []
        _verify_nodes('test', nodes, Domain(region, []), [dock], errors)
        self.assertEqual(errors, [])
        _verify_nodes('test', nodes, Domain(region, [exclusion]), [dock], errors)
        self.assertTrue(any('禁區外側' in msg and '看不到返航節點' in msg for msg in errors), errors)


if __name__ == '__main__':
    unittest.main()
