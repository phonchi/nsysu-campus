"""Cross-check water activities against the shipped, hull-cleared movement domains."""
import math

import v12_world_common as C
from v14_return_graph import Domain, edges
from verify_v14_water import number, point, rows

BOATS = ('sup', 'kayak', 'sail')
CATEGORIES = {'we-buoy-race-'+c: 'buoy-race' for c in BOATS} | {
    'we-'+k: k for k in ('sunset-chase', 'cape-cleanup', 'regatta-escort', 'wave-quiz', 'ship-watch', 'reef-view')
} | {'we-lost-paddle':'random', 'we-rescue-drill':'random'}
PERIODS = {'day', 'sunset', 'night'}
CANCEL = {'recall','night','sea','leave','timeout'}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def positive(v):
    return number(v) and v > 0


def line(text):
    issues = C.lint_line(text)
    require(not issues, '；'.join(issues))


def legal_line(domain, a, b):
    return domain.contains(a) and domain.contains(b) and domain.visible(a, b)


def unit(v):
    return point(v, 2) and abs(math.hypot(*v)-1) <= .01


class WaterEventCheck:
    def __init__(self, data, sea, npcs, collection, errors):
        self.data = data
        self.errors = errors
        self.pois = {p['id']:p for p in sea['waterPois']}
        self.anchors = set(sea['anchors']) | {'lifeguard-chair'}
        self.soft = {z['id'] for z in sea['softZones']}
        self.show = sea['sailingShow']['id']
        self.landmarks = {l['id'] for l in sea['farLandmarks']}
        self.domains = {d['id']: Domain(d['region'],d['exclusions']) for d in sea['returnGraph']['domains']}
        self.stamps = {s['id'] for s in collection['stamps'] if s.get('hidden') and s.get('grant') == 'event'}
        self.rewards = {row['reward'] for e in npcs['events'] for row in (e.get('journal'), e.get('activity'))
                        if isinstance(row, dict) and row.get('reward')}
        self.courses = {}

    def poi(self, key, crafts):
        require(key in self.pois, f'引用不存在的 POI {key}')
        p = self.pois[key]
        require(set(crafts) <= set(p['crafts']), f'{key} POI 不支援活動船具')
        return p['position'][::2]

    def course(self, row):
        craft = row['craft']
        require(craft in BOATS and positive(row['timeoutS']), 'course 船具或限時無效')
        start = self.poi(row['startPoi'], [craft])
        gates = row['gates']
        require(isinstance(gates, list) and len(gates) >= 3, '至少需要三道不同計時門')
        centers, directions = {}, {}
        domain = self.domains[craft]
        for gate in gates:
            id_, a, b, u = (gate[k] for k in ('id','a','b','direction'))
            require(isinstance(id_, str) and id_ and id_ not in centers, '計時門 id 重複或缺少')
            require(point(a, 2) and point(b, 2) and 8 <= math.dist(a,b) <= 30, '計時門端點或門寬錯誤')
            require(legal_line(domain,a,b), '計時門離開航道或穿過禁區')
            l = math.dist(a,b)
            require(unit(u) and abs(sum((y-x)*d/l for x,y,d in zip(a,b,u))) <= .05, 'direction 與計時門不垂直')
            centers[id_] = [(a[0]+b[0])/2, (a[1]+b[1])/2]
            directions[id_] = u
        seq = row['sequence']
        require(isinstance(seq, list) and len(seq) >= 4 and set(seq) == set(centers) and seq[0]==seq[-1],
                'sequence 必須閉合且引用現有的全部計時門')
        require(math.dist(start,centers[seq[0]]) <= 25, '起點 POI 離首門超過 25 m')
        prev = start
        for id_ in seq:
            here = centers[id_]
            require(legal_line(domain, prev, here), '相鄰計時門連線離開航道或穿過禁區')
            require(sum((n-p)*u for p,n,u in zip(prev,here,directions[id_])) > 0, '無法正向通過下一個計時門')
            prev = here

    def target(self, step, crafts):
        require(('poi' in step) != ('at' in step), '目標必須是單一 POI 或座標')
        pos = self.poi(step['poi'], crafts) if 'poi' in step else step['at']
        require(point(pos,2) and all(self.domains[c].contains(pos) for c in crafts), '目標不在活動航道內')
        return pos

    def step(self, step, crafts):
        kind = step['kind']
        line(step['text'])
        if kind in ('reach','hold'):
            self.target(step, crafts)
            require(positive(step['radius']), 'radius 無效')
            if kind == 'hold':
                require(number(step['seconds']) and 5 <= step['seconds'] <= 90, 'hold 秒數無效')
                if 'maxSpeed' in step:
                    require(number(step['maxSpeed']) and step['maxSpeed'] >= 0, 'hold 速度無效')
                if 'facing' in step:
                    require(unit(step['facing']) and 0 < step.get('toleranceDeg',0) <= 180, 'hold 朝向無效')
                if 'landmark' in step:
                    require(step['landmark'] in self.landmarks, 'hold landmark 不存在')
        elif kind == 'gates':
            course = self.courses.get(step['course'], {})
            require(crafts == [course.get('craft')], '引用不存在或不符船具的 course')
        elif kind == 'collect':
            zone, count = step['zone'],step['count']
            require(type(count) is int and 1 <= count <= 10 and positive(step['pickupM']), 'collect 數量或範圍錯誤')
            require(step['item'] in ('paddle','litter') and (step['seed']=='daily' or type(step['seed']) is int),
                    'collect 物品或種子錯誤')
            require(not C.polygon_problems(zone, 'collect.zone', bounds=C.SEA_BOUNDS) and C.poly_area(zone)>=400*count,
                    'collect 區域形狀或面積不足')
            for craft in crafts:
                domain = self.domains[craft]
                require(all(legal_line(domain,a,b) for a,b in edges(zone)) and
                        not any(C.in_poly(p,zone) for ring in domain.exclusions for p in ring),
                        'collect 區域越出航道或碰到禁區')
        elif kind == 'follow':
            target = step['target']
            if 'show' in target:
                require(target['show']==self.show and target.get('boat')=='nearest', 'follow show 不存在')
            elif 'landmark' in target:
                require(target['landmark'] in self.landmarks, 'follow landmark 不存在')
            else:
                path = target['path']
                require(len(path)>=2 and positive(target['speed']) and all(point(p,2) for p in path), 'follow path 無效')
                require(all(legal_line(self.domains[c],a,b) for c in crafts for a,b in zip(path,path[1:])),
                        'follow path 越出航道')
            require(0 < step['minM'] < step['maxM'] and positive(step['seconds']) and positive(step['graceS']),
                    'follow 距離或時間錯誤')
            if 'outside' in step:
                require(step['outside'] in self.soft, 'follow softZone 不存在')
        elif kind == 'tow':
            source = step['from']
            pos = self.poi(source, crafts) if isinstance(source, str) else source
            require(point(pos,2) and all(self.domains[c].contains(pos) for c in crafts), 'tow 假人不在可達水面')
            if step['to'] != 'landing':
                self.poi(step['to'], crafts)
            require(positive(step['radius']) and .4<=step['speedFactor']<=1 and positive(step['limitS']), 'tow 參數錯誤')
        elif kind == 'quiz':
            questions = step['questions']
            require(len(questions)==3 and type(step['need']) is int and 1<=step['need']<=3, 'quiz 題數或門檻錯誤')
            for q in questions:
                require(isinstance(q['options'],list) and len(q['options'])==3 and len(set(q['options']))==3 and
                        type(q['answer']) is int and 0<=q['answer']<3, 'quiz 選項或答案錯誤')
                require(isinstance(q['sourceIds'],list) and q['sourceIds'] and all(s in C.SOURCE_BY_ID for s in q['sourceIds']),
                        'quiz 缺少核准來源')
                for s in [q['q'],*q['options'],q['explain']]:
                    line(s)
        else:
            raise ValueError(f'未知水上步驟 {kind}')

    def event(self, event):
        eid = event['id']
        require(event['category'] == CATEGORIES.get(eid), '事件分類錯誤')
        line(event['title'])
        require(event['venue'] in ('water','shore') and event['when'] and set(event['when'])<=PERIODS,
                'venue 或時段無效')
        water = event['venue']=='water'
        crafts = event.get('crafts', [])
        require((isinstance(crafts,list) and bool(crafts) and set(crafts)<=self.domains.keys()) if water else
                'crafts' not in event, '活動船具無效')
        trigger = event['trigger']
        if trigger['kind']=='poi' and water:
            self.poi(trigger['poi'], crafts)
        elif trigger['kind']=='anchor' and not water:
            require(trigger['anchor'] in self.anchors and positive(trigger['radius']), 'anchor 不存在或半徑錯誤')
        elif trigger['kind']=='random' and water:
            require(positive(trigger['weight']), '隨機權重無效')
        else:
            raise ValueError('trigger 與水上／岸上場地不符')
        required = event.get('requires', {})
        if 'show' in required:
            require(required['show']==self.show and event.get('label')=='情境重現', 'show 引用或標示錯誤')
        if 'landmark' in required:
            require(required['landmark'] in self.landmarks, 'requires.landmark 不存在')
        ids = event['sourceIds']
        require(isinstance(ids,list) and all(i in C.SOURCE_BY_ID for i in ids), '來源代號未核准')
        require(all(event.get(k,[]) == val for k,val in C.binding(*ids).items()), '不是核准的網址或來源檔案')
        require(event['basis']=='schematic' and event['designNote'] and (ids or event.get('label')=='情境活動'),
                '缺少示意依據或情境活動標記')
        C.verify_names(event, eid, self.errors)
        C.check_named_list(event, eid, self.errors)
        require(positive(event['timeoutS']) and positive(event['cooldownS']) and type(event['repeatable']) is bool,
                '限時、冷卻或重玩設定錯誤')
        policy = event['sea']
        require((policy.get('maxWaveM')==1 if water else policy.get('closedOnly') is True), '海況開放條件錯誤')
        if 'stamp' in event:
            require(event['stamp'] in self.stamps, '引用無效章戳')
        steps = event['steps']
        require(isinstance(steps,list) and steps, '缺少活動步驟')
        kinds = [s['kind'] for s in steps]
        category = event['category']
        expected = {'buoy-race':['gates'], 'sunset-chase':['reach','hold'], 'cape-cleanup':['collect','reach'],
                    'regatta-escort':['follow'], 'wave-quiz':['quiz'], 'ship-watch':['reach','hold'],
                    'reef-view':['reach']}
        require(kinds == expected.get(category, ['tow'] if eid=='we-rescue-drill' else ['collect','reach']),
                '事件步驟種類或順序與活動不符')
        if category == 'buoy-race':
            require(trigger.get('poi') == self.courses.get(steps[0].get('course'), {}).get('startPoi'),
                    'course 起點 POI 不符')
        if eid in ('we-cape-cleanup','we-lost-paddle'):
            require(steps[-1].get('carrying') is True and steps[-1].get('poi')=='poi-recycle-raft',
                    '收集後須在回收浮台交付')
        if category=='random':
            require(trigger['kind']=='random', '隨機事件須由隨機排程觸發')
        if eid=='we-rescue-drill':
            require(crafts==['swim'] and steps[0].get('to')=='landing', '拖帶應在泳區接起並回到水側岸口')
        if category=='wave-quiz':
            require(not water and trigger.get('anchor')=='lifeguard-chair', '海象問答須在岸上救生員椅旁')
        carrying = False
        for step in steps:
            if step.get('carrying'):
                require(carrying, '交付前未收集物品')
            self.step(step, crafts)
            carrying |= step['kind']=='collect'
        lines = event['lines']
        require(set(lines['cancel']) == CANCEL, '取消原因須有五種')
        for s in (lines['offer'],lines['start'],lines['done'],*lines['cancel'].values()):
            line(s)
        explain = lines.get('explain',[])
        require(isinstance(explain,list) and len(explain)<=4, '活動解說超過四句')
        for s in explain:
            line(s)
        journal = event['journal']
        for k in ('title','text','reward'):
            line(journal[k])
        require(journal['reward'] not in self.rewards, 'journal.reward 與其他活動重複')
        self.rewards.add(journal['reward'])

    def run(self):
        data = self.data
        require(data['version']==1 and data['scheduler']=={'rollEveryS':45,'chance':.4,'globalCooldownS':150,
                'eventCooldownS':600,'offerTtlS':60}, '事件版本或隨機排程錯誤')
        for item in rows(data['courses'], '水上 course', self.errors):
            self.course(item)
            self.courses[item['id']] = item
        require({c['craft'] for c in self.courses.values()}==set(BOATS) and len(self.courses)==3, '應有三條水上 course')
        events = rows(data['events'], '水上事件', self.errors)
        found = {e['id'] for e in events}
        require(found==set(CATEGORIES), f'水上事件清單錯誤：{sorted(found ^ set(CATEGORIES))}')
        for entry in events:
            self.event(entry)
        rules = {'sea-voyager': {'doneAny':True}, 'sea-master': {'doneAll':True}}
        require(len(data['stamps'])==2 and {s['id']:s['rule'] for s in data['stamps']}==rules and
                rules.keys()<=self.stamps, '事件章戳必須存在、hidden 且 grant:event')


def check_water_events(data, sea, npcs, collection):
    errors = []
    try:
        WaterEventCheck(data, sea, npcs, collection, errors).run()
    except (KeyError, TypeError, ValueError, IndexError, AttributeError) as exc:
        errors.append(f'water-events.json：{exc}')
    return errors
