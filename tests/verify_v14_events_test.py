"""Negative fixtures for the W4 copy, references and actual navigable polygons."""
import copy
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
import v12_world_common as C
from verify_v14_events import check_water_events

DATA, SEA, NPCS, COLLECTION = (C.read_json(C.DATA / (k + '.json'))
                              for k in ('water-events','sea','npcs','collection'))


class WaterEventDataTests(unittest.TestCase):
    def setUp(self):
        self.data = copy.deepcopy(DATA)
        self.events = {e['id']:e for e in self.data['events']}

    def caught(self, needle, collection=COLLECTION):
        errors = check_water_events(self.data, SEA, NPCS, collection)
        self.assertTrue(any(needle in e for e in errors), errors)

    def test_shipping_data(self):
        self.assertEqual(check_water_events(self.data,SEA,NPCS,COLLECTION), [])

    def test_missing_event_or_reward(self):
        del self.data['events'][0]
        self.caught('we-buoy-race-sup')
        self.data['events'] = list(self.events.values())
        self.events['we-regatta-escort']['journal']['reward'] = '與大膽共處見聞'
        self.caught('reward')

    def test_broken_geometry(self):
        gate = self.data['courses'][0]['gates'][0]
        gate['direction'] = [1,0]
        self.caught('不垂直')
        gate['direction'] = [0,-1]
        gate['a'], gate['b'] = [-352,120], [-338,120]
        self.caught('計時門離開航道')

    def test_unreachable_targets_and_holes(self):
        step = self.events['we-cape-cleanup']['steps'][0]
        step['zone'] = [[-610,105],[-530,105],[-530,320],[-610,320]]
        self.caught('collect 區域')
        self.events['we-cape-cleanup']['steps'][0] = copy.deepcopy(next(
            e['steps'][0] for e in DATA['events'] if e['id']=='we-cape-cleanup'))
        self.events['we-rescue-drill']['steps'][0]['from'] = [-627,6]  # kayak POI, outside swimming buoys
        self.caught('假人不在可達水面')

    def test_recycling_must_finish_in_the_water_at_the_raft(self):
        self.events['we-cape-cleanup']['steps'][1]['poi'] = 'poi-cape-cleanup'
        self.caught('回收浮台')

    def test_missing_references(self):
        event = self.events['we-ship-watch']
        event['requires']['landmark'] = 'bad'
        self.caught('landmark')
        event['requires']['landmark'] = 'far-research-vessel'
        event['trigger']['poi'] = 'bad'
        self.caught('POI')
        event['trigger']['poi'] = 'poi-weather-buoy'
        self.events['we-buoy-race-sup']['steps'][0]['course'] = 'bad'
        self.caught('course')

    def test_bad_copy(self):
        e = self.events['we-lost-paddle']
        for value, expected in [('槳'*29,'28'),('準備,出發','半形'),('海龜','未核准'),('旗後燈塔','S18')]:
            with self.subTest(value=value):
                e['lines']['done'] = value
                self.caught(expected)
        e['lines']['done'] = '完成。'
        del e['label']
        self.caught('情境活動')

    def test_quiz(self):
        qs = self.events['we-wave-quiz']['steps'][0]['questions']
        qs[0]['answer'] = 3
        self.caught('quiz')
        qs.pop()
        self.caught('quiz')

    def test_stamp_and_url(self):
        col = copy.deepcopy(COLLECTION)
        next(s for s in col['stamps'] if s['id']=='sea-master')['hidden'] = False
        self.caught('章戳', col)
        self.events['we-ship-watch']['sources'] = ['https://example.invalid/']
        self.caught('不是核准的網址')


if __name__ == '__main__':
    unittest.main()
