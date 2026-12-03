#!/usr/bin/env python3
"""Generate the eleven local water activities from their approved Traditional Chinese copy.

    python3 -B tools/apply_v14_water_events.py [--copy FILE] [--check | --dry-run]
"""
from pathlib import Path

import v12_world_common as C
from verify_v14_events import check_water_events

COPY = C.ROOT / 'artifacts/v14/copy/water-events-copy.json'
OUT = C.DATA / 'water-events.json'
BOATS = ('sup', 'kayak', 'sail')
OFFSHORE = ('kayak', 'sail')


def course(craft, origin):
    # First crossing is north of the POI. Approaching it from the south on both
    # the initial and final leg permits a single directed finish/start gate.
    x, z = origin
    width, span = {'sup': (12, 28), 'kayak': (14, 34), 'sail': (16, 31)}[craft]
    centers = [(x, z-12, 0, -1), (x-span, z-12-span, -1, 0),
               (x-2*span, z-12, 0, 1), (x-span, z-12+span, 1, 0)]
    gates = []
    for i, (cx, cz, dx, dz) in enumerate(centers, 1):
        hx, hz = -dz * width / 2, dx * width / 2
        gates.append({'id': f'g{i}', 'a': [cx-hx, cz-hz], 'b': [cx+hx, cz+hz], 'direction': [dx, dz]})
    return {'id': 'wc-'+craft, 'craft': craft, 'startPoi': 'poi-start-'+craft, 'gates': gates,
            'sequence': ['g1', 'g2', 'g3', 'g4', 'g1'], 'timeoutS': 180}


def at_poi(id_):
    return {'kind': 'poi', 'poi': 'poi-'+id_}


def box(x, z, hx, hz):
    return [[x-hx, z-hz], [x+hx, z-hz], [x+hx, z+hz], [x-hx, z+hz]]


def build(copy, sea, copy_path=COPY):
    words = copy['events']
    pois = {p['id']: p['position'][::2] for p in sea['waterPois']}
    courses = [course(c, pois['poi-start-'+c]) for c in BOATS]
    events = []

    def add(id_, category, trigger, crafts, steps, ids=(), named=(), when=('day','sunset'),
            timeout=240, requires=None, label='情境活動'):
        id_ = 'we-' + id_
        entry = words[id_]
        if not isinstance(entry['steps'], list) or len(entry['steps']) != len(steps):
            raise ValueError(f'{id_}.steps：文案句數與活動步驟數不同')
        lines = dict(entry['lines'])
        if 'explain' in entry:
            lines['explain'] = entry['explain']
        for step, text in zip(steps, entry['steps']):
            step['text'] = text
            if step['kind'] == 'quiz':
                step['questions'] = entry['questions']
        events.append({
            'id': id_, 'category': category, 'title': entry['title'], 'label': label,
            'venue': 'water' if crafts else 'shore', 'trigger': trigger, 'when': list(when),
            **({'crafts': list(crafts)} if crafts else {}),
            'sea': {'maxWaveM': 1} if crafts else {'closedOnly': True},
            **({'requires': requires} if requires else {}), 'steps': steps,
            'timeoutS': timeout, 'cooldownS': 600, 'repeatable': True,
            'lines': lines, 'journal': entry['journal'], 'named': list(named),
            'basis': 'schematic', 'designNote': '活動位置與挑戰流程為遊戲設定。', **C.binding(*ids),
        })

    for c in BOATS:
        add('buoy-race-'+c, 'buoy-race', at_poi('start-'+c), (c,),
            [{'kind':'gates', 'course':'wc-'+c}], ('S15',), timeout=180)
    add('sunset-chase', 'sunset-chase', at_poi('rest-platform'), OFFSHORE,
        [{'kind':'reach', 'poi':'poi-sunset', 'radius':14},
         {'kind':'hold', 'poi':'poi-sunset', 'radius':14, 'seconds':15, 'maxSpeed':.55,
          'facing':[-1,0], 'toleranceDeg':25}], ('S12',), when=('sunset',))
    add('cape-cleanup', 'cape-cleanup', at_poi('cape-cleanup'), OFFSHORE,
        [{'kind':'collect', 'zone':box(-565,-425,25,23), 'count':5, 'pickupM':4, 'item':'litter', 'seed':'daily'},
         {'kind':'reach', 'poi':'poi-recycle-raft', 'radius':6, 'carrying':True}],
        ('S16',), ('北岬淨海',), timeout=600)
    add('regatta-escort', 'regatta-escort', at_poi('regatta-ring'), BOATS,
        [{'kind':'follow', 'target':{'show':sea['sailingShow']['id'], 'boat':'nearest'},
          'minM':16,'maxM':65,'seconds':25,'graceS':4,'outside':'regatta-course'}],
        ('S7',), requires={'show':sea['sailingShow']['id']}, label='情境重現')
    add('wave-quiz', 'wave-quiz', {'kind':'anchor', 'anchor':'lifeguard-chair', 'radius':5}, (),
        [{'kind':'quiz', 'need':2}], ('S1','S4','S13'), when=('day','sunset','night'))
    add('ship-watch', 'ship-watch', at_poi('weather-buoy'), OFFSHORE,
        [{'kind':'reach','poi':'poi-port-watch','radius':14},
         {'kind':'hold','poi':'poi-port-watch','radius':14,'seconds':12,'maxSpeed':.6,'landmark':'far-research-vessel'}],
        ('S17','S18'), ('新海研3號','高雄燈塔','旗津','旗後'), requires={'landmark':'far-research-vessel'})
    add('reef-view', 'reef-view', at_poi('cape-cleanup'), OFFSHORE,
        [{'kind':'reach','poi':'poi-north-reef','radius':6}], ('S19','S20'), ('柴山海岸',))
    add('lost-paddle', 'random', {'kind':'random','weight':1}, BOATS,
        [{'kind':'collect','zone':box(-525,-134,15,12),'count':1,'pickupM':4,'item':'paddle','seed':'daily'},
         {'kind':'reach','poi':'poi-recycle-raft','radius':6,'carrying':True}], timeout=540)
    # No boat POI is in the swim domain. The mannequin and all return transfers
    # for this drill are on the water side of the buoy line.
    add('rescue-drill', 'random', {'kind':'random','weight':1}, ('swim',),
        [{'kind':'tow','from':[-383,160],'to':'landing','radius':3,'speedFactor':.65,'limitS':150}],
        ('S4','S13'), timeout=360)

    if set(words) != {e['id'] for e in events}:
        raise ValueError('文案事件清單與活動清單不符')
    return {'version':1,'generatedBy':'tools/apply_v14_water_events.py','copy':C.rel(copy_path),
            'scheduler':{'rollEveryS':45,'chance':.4,'globalCooldownS':150,'eventCooldownS':600,'offerTtlS':60},
            'courses':courses,'events':events,
            'stamps':[{'id':'sea-voyager','rule':{'doneAny':True}}, {'id':'sea-master','rule':{'doneAll':True}}]}


def main():
    ap = C.cli(__doc__)
    ap.add_argument('--copy', type=Path, default=COPY, help='已定稿的水上活動文案 JSON')
    args = ap.parse_args()
    sea = C.read_json(C.DATA/'sea.json')
    try:
        data = build(C.read_json(args.copy), sea, args.copy)
    except (OSError, KeyError, TypeError, ValueError) as exc:
        C.die(f'水上活動文案缺漏或格式錯誤：{exc}')
    errors = check_water_events(data, sea, C.read_json(C.DATA/'npcs.json'), C.read_json(C.DATA/'collection.json'))
    if errors:
        C.die('\n'.join(errors))
    print(f'水上活動 {len(data["events"])} 筆、計時航線 {len(data["courses"])} 條。')
    C.finish(args, [C.emit(OUT, C.dump(data), args)], [])


if __name__ == '__main__':
    main()
