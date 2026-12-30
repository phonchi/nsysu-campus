#!/usr/bin/env python3
"""v17 W4：從 campus-info 產生 18 間餐飲店的示意室內 public/data/interiors/eateries.json。

    python3 tools/build_eatery_interiors.py           # 寫檔
    python3 tools/build_eatery_interiors.py --check   # 只比對，不寫檔；不一致時 exit 1

室內是通用模板（示意），不是實際店面。每間佔地底網格的一格（y = FLOOR_Y），
同一份 boxes 同時用來顯示與碰撞。座標：x 向東、y 向上、z 向南，單位公尺；
室內的區域座標以房間地板中心為原點，門在南牆，櫃台靠北牆。
品項只取自該店卡片（campus-info 的 summary／facts）已寫出的字眼，不標價格。
"""
from __future__ import annotations

import argparse
import array
import json
import math
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
INFO = ROOT / 'public/data/campus-info.json'
SEA = ROOT / 'public/data/sea.json'
TERRAIN = ROOT / 'public/data/terrain/terrain.json'
OUT = ROOT / 'public/data/interiors/eateries.json'

WORLD_BOUNDS = (-880, -1060, 1000, 1004)  # src/world/bounds.ts
PLAY_BOUNDS = (-700, -1060, 1000, 744)
FLOOR_Y = -60.0
HEIGHT = 3.2
WALL = .3
# 壽山山體下方：地表高於 77 m，上方沒有建築、水域、運動場。
GRID_ORIGIN = (120.0, -480.0)
GRID_STEP = 40.0
GRID_COLS = 6

# (poi id, 短名, 模板, 品項)。品項字串必須原樣出現在卡片文字裡。
# 品項只能出自店家卡片的 summary 與 facts[0]。唯一的例外（主代理於 W4 審查後核可）：路易莎的三個品項出自同一張
# 卡片的 facts[2]。值是 facts 的索引；例外用不到或對不上時，產生器會失敗。
ITEM_SOURCE_EXCEPTIONS = {'campus-poi-louisa-coffee': {'茶飲': 2, '三明治': 2, '甜點': 2}}
SHOPS = [
    ('hamasen-poi-matou-auntie-danbing', '碼頭阿姨蛋餅', 'breakfast', ['粉漿蛋餅', '豆漿', '菜頭粿']),
    ('hamasen-poi-lin-mama-danbing', '林媽媽蛋餅', 'breakfast', ['麵糊蛋餅', '翡翠蛋餅', '燒肉蛋吐司']),
    ('hamasen-poi-my-warm-day', '麥味登', 'breakfast', ['早午餐拼盤', '蛋餅', '湯種吐司', '漢堡']),
    ('hamasen-poi-dandan-burger', '丹丹漢堡', 'fastfood', ['赤肉麵線焿', '脆皮炸雞', '鮮脆雞腿堡', '五穀瘦肉粥']),
    ('hamasen-poi-axue-eatery', '阿雪小吃部', 'canteen', ['醬油香辣炒飯', '沙茶豬肉', '手工餛飩湯']),
    ('hamasen-poi-shunhe-pork-rib', '順和排骨', 'canteen', ['炸排骨飯', '雞腿飯', '控肉飯', '排骨酥湯']),
    ('hamasen-poi-yuanfu-yakiniku-rice', '元福燒肉飯', 'canteen', ['炭烤燒肉便當', '炸排骨便當', '香菇肉羹']),
    ('hamasen-poi-loutijiao-pasta', '樓梯腳', 'noodle', ['義大利麵', '燉飯', '薄皮披薩']),
    ('hamasen-poi-maruhama-soft-serve', '丸浜霜淇淋', 'ice', ['手作霜淇淋', '限定口味']),
    ('hamasen-poi-ferry-haizhibing', '渡船頭海之冰', 'ice', ['水果牛奶冰', '綜合芋圓冰', '布丁牛奶冰']),
    ('hamasen-poi-yudian-tea', '御典茶', 'tea', ['蒙古鮮奶茶', '黑奶茶', '美人紅茶']),
    ('hamasen-poi-fifty-lan', '50嵐', 'tea', ['四季春珍波椰', '波霸紅茶拿鐵', '黃金烏龍']),
    ('hamasen-poi-macu-tea', '麻古茶坊', 'tea', ['楊枝甘露', '芝芝果茶', '高山金萱']),
    ('hamasen-poi-lin-mama-chicken-steak', '林媽媽香雞排', 'fried', ['香雞排', '花枝丸', '雞翅', '鹹酥雞']),
    ('campus-poi-shanhai-lou', '山海樓', 'canteen', ['自助餐', '便當', '蓋飯', '麵食']),
    ('campus-poi-cuiheng-e-canteen', '翠亨 E 餐', 'canteen', ['早餐', '自助餐', '麵食', '越南河粉']),
    ('campus-poi-wuling-milo', '武嶺米羅', 'canteen', ['自助餐', '麵食', '鍋貼']),
    ('campus-poi-louisa-coffee', '路易莎', 'cafe', ['咖啡', '茶飲', '三明治', '甜點']),
]

# 模板：尺寸、色票、是否內用、桌位（每桌兩椅，隔桌對坐）。
TEMPLATES = {
    'breakfast': dict(label='早餐店', size=(9.0, 7.0), dine_in=True, wall='#f3e7c9', floor='#c9b089', counter='#d9903d', accent='#b8452d',
                      tables=[(-3.0, -.2), (-3.0, 1.9), (3.0, .9)], extra='griddle'),
    'fastfood': dict(label='速食店', size=(11.0, 8.0), dine_in=True, wall='#f6e9d2', floor='#b9a48a', counter='#c9432f', accent='#f0b030',
                     tables=[(-3.8, -.6), (-3.8, 1.9), (3.8, -.6), (3.8, 1.9)], extra='menu-rail'),
    'canteen': dict(label='小吃便當', size=(11.0, 8.0), dine_in=True, wall='#ece3cf', floor='#a99c8a', counter='#8f9aa0', accent='#a8442a',
                    tables=[(-3.8, -.6), (-3.8, 1.9), (3.8, -.6), (3.8, 1.9)], extra='steam-table'),
    'noodle': dict(label='麵與義式', size=(10.0, 8.0), dine_in=True, wall='#e8d9c2', floor='#8a6a4c', counter='#6f4a32', accent='#5f7a4a',
                   tables=[(-3.3, -.6), (-3.3, 1.9), (3.3, -.6), (3.3, 1.9)], extra='shelf'),
    'ice': dict(label='冰品', size=(9.0, 7.0), dine_in=True, wall='#e4f1f2', floor='#bcc9c6', counter='#6fb6c4', accent='#e58aa5',
                tables=[(-3.0, -.2), (-3.0, 1.9), (3.0, .9)], extra='freezer'),
    'cafe': dict(label='咖啡', size=(10.0, 7.0), dine_in=True, wall='#ead9c4', floor='#7b5a3e', counter='#4d3526', accent='#c98a3d',
                 tables=[(-3.3, -.2), (-3.3, 1.9), (3.3, .9)], extra='pastry-case'),
    'tea': dict(label='手搖飲・外帶', size=(6.0, 5.0), dine_in=False, wall='#f1ecd9', floor='#b3a58f', counter='#3f7f6d', accent='#e0b84a',
                tables=[], extra='cup-rack'),
    'fried': dict(label='炸物・外帶', size=(6.0, 5.0), dine_in=False, wall='#f0e2c8', floor='#a3907a', counter='#b5622f', accent='#d94f2a',
                  tables=[], extra='fryer'),
}
WOOD, DARK, STEEL, WHITE, DOOR = '#b98b5a', '#4a3a30', '#c5cbcc', '#f7f4ea', '#6b4a33'


def r(v: float) -> float:
    return round(v + 0.0, 3)


def layout(template: dict) -> dict:
    """Local-frame layout of one template."""
    w, d = template['size']
    hw, hd = w / 2, d / 2
    boxes: list[list] = []

    def box(cx, cy, cz, sx, sy, sz, color, solid=True):
        boxes.append([r(cx), r(cy), r(cz), r(sx), r(sy), r(sz), color, 1 if solid else 0])

    # 外殼：地板、天花板、四面牆（都有碰撞）。
    box(0, -WALL / 2, 0, w + 2 * WALL, WALL, d + 2 * WALL, template['floor'])
    box(0, HEIGHT + WALL / 2, 0, w + 2 * WALL, WALL, d + 2 * WALL, WHITE)
    box(0, HEIGHT / 2, -hd - WALL / 2, w + 2 * WALL, HEIGHT, WALL, template['wall'])
    box(0, HEIGHT / 2, hd + WALL / 2, w + 2 * WALL, HEIGHT, WALL, template['wall'])
    box(-hw - WALL / 2, HEIGHT / 2, 0, WALL, HEIGHT, d, template['wall'])
    box(hw + WALL / 2, HEIGHT / 2, 0, WALL, HEIGHT, d, template['wall'])
    # 腰線與出口門（只顯示）。
    for cx in (-hw + .02, hw - .02):
        box(cx, .45, 0, .04, .9, d, template['accent'], False)
    box(0, 1.05, hd - .03, 1.2, 2.1, .06, DOOR, False)
    box(.42, 1.0, hd - .08, .06, .22, .05, STEEL, False)
    box(0, .012, hd - .7, 1.5, .024, .9, template['accent'], False)  # 門墊

    # 櫃台靠北牆，中間留下取餐口；櫃台後方的工作檯貼牆。
    cz = -hd + 1.45
    cl = w - 2.6
    box(0, .5, cz, cl, 1.0, .7, template['counter'])
    box(0, 1.03, cz, cl + .1, .06, .8, WOOD, False)
    box(0, .45, -hd + .32, cl, .9, .6, STEEL)
    box(cl / 2 - .5, 1.2, cz, .34, .28, .3, DARK)  # 收銀機
    extra = template['extra']
    if extra == 'griddle':
        box(-cl / 4, .98, -hd + .32, 1.3, .16, .56, DARK, False)
        box(cl / 4, 1.1, -hd + .32, .5, .4, .5, STEEL, False)
    elif extra == 'menu-rail':
        box(0, 1.25, -hd + .32, cl - .6, .7, .5, STEEL, False)
        box(-hw + .5, .9, hd - 1.0, .7, 1.8, .7, template['accent'])  # 飲料機
    elif extra == 'steam-table':
        box(-cl / 4, 1.16, cz, cl / 2 - .5, .2, .6, STEEL)
        box(-cl / 4, 1.41, cz + .2, cl / 2 - .5, .3, .04, '#cfe3e6')  # 擋板，低於視線
    elif extra == 'shelf':
        for side in (-1, 1):  # 層板讓出菜單板的位置
            for sy in (1.9, 2.35):
                box(side * (cl / 4 + .9), sy, -hd + .16, cl / 2 - 1.8, .08, .3, WOOD, False)
    elif extra == 'freezer':
        box(-cl / 4, 1.2, cz, 1.6, .34, .66, '#dff1f4')
        box(hw - .55, .9, hd - 1.1, .8, 1.8, .7, WHITE)  # 冰櫃
    elif extra == 'pastry-case':
        box(-cl / 4, 1.28, cz, 1.5, .44, .62, '#e9f0ee')
        box(cl / 4 - .3, 1.3, -hd + .32, .5, .6, .45, DARK, False)  # 咖啡機
    elif extra == 'cup-rack':
        box(-cl / 4, 1.2, -hd + .32, .9, .6, .5, STEEL, False)
        box(cl / 4, 1.16, cz, .5, .22, .4, WHITE)  # 封口機
    elif extra == 'fryer':
        box(-cl / 4, 1.0, -hd + .32, 1.1, .2, .56, DARK, False)
        box(cl / 4 - .3, 1.26, cz, .9, .4, .6, '#f3e6c4')  # 保溫櫃

    seats: list[list[float]] = []

    def chair(x, z, fx, fz):
        """Chair whose sitter looks along (fx, fz). Display only, so the seat can be walked up to."""
        # 椅子拉出桌邊 .1 m：角色的背不會穿進椅背，大腿也不會切過椅面前緣。
        cx, cz = x - fx * .1, z - fz * .1
        box(cx, .46, cz, .42, .06, .42, WOOD, False)
        box(cx - fx * .2, .72, cz - fz * .2, .42 if fx == 0 else .05, .5, .05 if fx == 0 else .42, WOOD, False)
        box(cx, .215, cz, .08, .43, .08, DARK, False)
        # 腳在臀部前方 .22 m；yaw 是角色背後的方向（角色面向 −(sin yaw, cos yaw)）。
        seats.append([r(x + fx * .22), r(z + fz * .22), r(math.atan2(-fx, -fz))])

    for tx, tz in template['tables']:
        box(tx, .375, tz, .8, .75, .8, DARK)        # 桌子的碰撞體（桌腳）
        box(tx, .765, tz, .9, .05, .9, WOOD, False)  # 桌面
        chair(tx, tz - .78, 0, 1)
        chair(tx, tz + .78, 0, -1)
    if not template['dine_in']:
        # 外帶櫃台：東牆邊一張等候長椅，兩個座位面向西。
        box(hw - .32, .46, .55, .44, .06, 1.5, WOOD, False)
        box(hw - .08, .72, .55, .05, .5, 1.5, WOOD, False)
        for z in (.2, .9):
            seats.append([r(hw - .32 - .22), r(z), r(math.atan2(1, 0))])

    return dict(
        size=[w, d], height=HEIGHT, boxes=boxes, seats=seats,
        # spawnYaw：從門墊看向點餐點的鏡頭 yaw = atan2(−dx, −dz)。
        spawn=[0.0, r(hd - 1.6)], spawnYaw=r(math.atan2(-0.0, (hd - 1.6) - (cz + .9)) + 0.0), exit=[0.0, r(hd - .75)],
        order=[0.0, r(cz + .35 + .55)],
        menu=dict(at=[0.0, 2.45, r(-hd + .01)], size=[2.8, 1.4], face='south'),
        sign=dict(at=[0.0, 2.6, r(hd - .01)], size=[2.4, .6], face='north'),
    )


def load_terrain():
    meta = json.loads(TERRAIN.read_text(encoding='utf-8'))
    raw = array.array('f')
    raw.frombytes((TERRAIN.parent / 'terrain.bin').read_bytes())
    if sys.byteorder != 'little':
        raw.byteswap()
    ox, oz = meta['origin'][0], meta['origin'][-1]
    cell, cols, rows = meta['cell'], meta['cols'], meta['rows']

    def lowest(x0, z0, x1, z1):
        c0, c1 = max(0, math.floor((x0 - ox) / cell)), min(cols - 1, math.ceil((x1 - ox) / cell))
        r0, r1 = max(0, math.floor((z0 - oz) / cell)), min(rows - 1, math.ceil((z1 - oz) / cell))
        return min(raw[row * cols + col] for row in range(r0, r1 + 1) for col in range(c0, c1 + 1))
    return lowest, meta['seaLevel']


def inside(p, polygon):
    x, z, hit = p[0], p[1], False
    for i, a in enumerate(polygon):
        b = polygon[i - 1]
        ax, az, bx, bz = a[0], a[-1], b[0], b[-1]
        if (az > z) != (bz > z) and x < (bx - ax) * (z - az) / (bz - az) + ax:
            hit = not hit
    return hit


def build() -> tuple[dict, list[str]]:
    info = json.loads(INFO.read_text(encoding='utf-8'))['buildings']
    notes: list[str] = []
    wanted = {i for i, c in info.items() if i.startswith('hamasen-poi-') and c.get('kind') == 'shop'}
    # 九色香雞排是臨街的路邊攤，客人在攤前點餐，沒有可進入的室內。
    wanted.discard('hamasen-poi-jiuse-chicken-steak')
    wanted |= {'campus-poi-shanhai-lou', 'campus-poi-cuiheng-e-canteen', 'campus-poi-wuling-milo', 'campus-poi-louisa-coffee'}
    listed = {s[0] for s in SHOPS}
    if wanted != listed:
        raise SystemExit(f'店家清單與 campus-info 不一致：缺 {sorted(wanted - listed)}，多 {sorted(listed - wanted)}')
    eateries = []
    for n, (pid, short, kind, items) in enumerate(SHOPS):
        card, template = info[pid], TEMPLATES[kind]
        approach = card.get('poi', {}).get('approach')
        if not approach or len(approach) != 3 or not all(isinstance(v, (int, float)) and math.isfinite(v) for v in approach):
            raise SystemExit(f'{pid}: 缺 poi.approach')
        strict = card['summary'] + card['facts'][0]
        allowed = ITEM_SOURCE_EXCEPTIONS.get(pid, {})
        if not 2 <= len(items) <= 4:
            raise SystemExit(f'{pid}: 品項要 2–4 項')
        for item in items:
            if item in strict:
                if item in allowed:
                    raise SystemExit(f'{pid}: 品項「{item}」已在 summary／facts[0]，請從 ITEM_SOURCE_EXCEPTIONS 移除')
                continue
            if item not in allowed:
                raise SystemExit(f'{pid}: 品項「{item}」不在卡片的 summary／facts[0] 裡')
            if item not in card['facts'][allowed[item]]:
                raise SystemExit(f'{pid}: 例外品項「{item}」不在 facts[{allowed[item]}] 裡')
            notes.append(f'{pid}: 「{item}」出自 facts[{allowed[item]}]（已核可的例外）')
        if set(allowed) - set(items):
            raise SystemExit(f'{pid}: ITEM_SOURCE_EXCEPTIONS 有未使用的品項 {sorted(set(allowed) - set(items))}')
        slug = pid.split('-poi-', 1)[1]
        origin = [GRID_ORIGIN[0] + (n % GRID_COLS) * GRID_STEP, FLOOR_Y, GRID_ORIGIN[1] + (n // GRID_COLS) * GRID_STEP]
        eateries.append(dict(
            id=pid, slug=slug, space=f'eatery-{slug}', name=card['name'], short=short, category=card['category'],
            template=kind, templateLabel=template['label'], accent=template['accent'], dineIn=template['dine_in'], items=items,
            door=[r(v) for v in approach], origin=origin, **layout(template)))
    return dict(
        version=1, generatedBy='tools/build_eatery_interiors.py', basis='schematic',
        note='示意室內：依店型套用通用模板，不是實際店面。品項取自 campus-info 卡片文字，不含價格。',
        frame='世界座標 = origin + 區域座標；x 向東、y 向上、z 向南（公尺）。門在南牆，櫃台靠北牆。',
        boxFormat='[中心 x, 中心 y, 中心 z, 寬, 高, 深, 顏色, 是否有碰撞]',
        seatFormat='[腳 x, 腳 z, yaw]；yaw 是角色背後的方向',
        yawFormat='spawnYaw 是進店後的鏡頭 yaw：視線朝 −(sin yaw, cos yaw)，0 即朝北（櫃台）',
        eateries=eateries), notes


def verify(data: dict) -> list[str]:
    errors: list[str] = []
    rooms = data['eateries']
    if len(rooms) != 18:
        errors.append(f'應有 18 間，實際 {len(rooms)}')
    lowest, sea_level = load_terrain()
    waters = [w['polygon'] for w in json.loads(SEA.read_text(encoding='utf-8')).get('waterBodies', [])]
    for i, e in enumerate(rooms):
        (x, y, z), (w, d) = e['origin'], e['size']
        x0, z0, x1, z1 = x - w / 2 - 1, z - d / 2 - 1, x + w / 2 + 1, z + d / 2 + 1
        if not (WORLD_BOUNDS[0] < x0 and x1 < WORLD_BOUNDS[2] and WORLD_BOUNDS[1] < z0 and z1 < WORLD_BOUNDS[3]):
            errors.append(f"{e['id']}: 超出 WORLD_BOUNDS")
        if not (PLAY_BOUNDS[0] < x0 and x1 < PLAY_BOUNDS[2] and PLAY_BOUNDS[1] < z0 and z1 < PLAY_BOUNDS[3]):
            errors.append(f"{e['id']}: 超出 PLAY_BOUNDS")
        if not (-64 < y - 3 and y + e['height'] < -20):
            errors.append(f"{e['id']}: 高度要在多人協定的 y 下限之上、摔落救回線之下")
        # 上方必須是陸地：海岸限制用地表高度判斷，海面下方會被擋住不能走。
        if lowest(x0, z0, x1, z1) < sea_level + 1:
            errors.append(f"{e['id']}: 上方不是陸地")
        if any(inside(c, p) for p in waters for c in ((x0, z0), (x1, z0), (x0, z1), (x1, z1), (x, z))):
            errors.append(f"{e['id']}: 在水域多邊形內")
        for o in rooms[i + 1:]:
            if math.hypot(o['origin'][0] - x, o['origin'][2] - z) < 40 - 1e-6:
                errors.append(f"{e['id']} 與 {o['id']} 相距不到 40 m")
        if len(e['space']) > 64 or not all(ch.isalnum() and ch.isascii() or ch in '_.:-' for ch in e['space']):
            errors.append(f"{e['id']}: space 不合多人協定的識別字規則")
        if e['dineIn'] and len(e['seats']) < 4:
            errors.append(f"{e['id']}: 內用型至少 4 個座位")
        for sx, sz, _ in e['seats']:
            if not (abs(sx) < w / 2 - .2 and abs(sz) < d / 2 - .2):
                errors.append(f"{e['id']}: 座位在牆外")
        for name in ('spawn', 'exit', 'order'):
            px, pz = e[name]
            if not (abs(px) < w / 2 - .4 and abs(pz) < d / 2 - .4):
                errors.append(f"{e['id']}: {name} 在牆外")
            for cx, _, cz, sx, _, sz, _, solid in e['boxes'][6:]:
                if solid and abs(px - cx) < sx / 2 + .35 and abs(pz - cz) < sz / 2 + .35 and name != 'order':
                    errors.append(f"{e['id']}: {name} 被碰撞體擋住")
        # 菜單板前方 0.7 m 內不能有任何東西擋住；門牌前方 0.3 m 亦同。
        for name, depth in (('menu', .7), ('sign', .3)):
            (bx, by, bz), (bw, bh) = e[name]['at'], e[name]['size']
            z_lo, z_hi = (bz, bz + depth) if e[name]['face'] == 'south' else (bz - depth, bz)
            if by + bh / 2 > e['height']:
                errors.append(f"{e['id']}: {name} 超出天花板")
            for cx, cy, cz, sx, sy, sz, _, _ in e['boxes'][6:]:
                if abs(cx - bx) < (sx + bw) / 2 and abs(cy - by) < (sy + bh) / 2 and cz + sz / 2 > z_lo and cz - sz / 2 < z_hi:
                    errors.append(f"{e['id']}: {name} 被 box 擋住（中心 {cx}, {cy}, {cz}）")
    if len({e['space'] for e in rooms}) != len(rooms):
        errors.append('space 重複')
    return errors


def main() -> int:
    parser = argparse.ArgumentParser(description=(__doc__ or '').splitlines()[0])
    parser.add_argument('--check', action='store_true', help='只比對現有檔案，不寫檔')
    args = parser.parse_args()
    data, notes = build()
    errors = verify(data)
    text = json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n'
    for note in notes:
        print('note:', note)
    if errors:
        print('\n'.join(errors), file=sys.stderr)
        return 1
    if args.check:
        if not OUT.exists() or OUT.read_text(encoding='utf-8') != text:
            print(f'{OUT.relative_to(ROOT)} 與產生結果不一致，請重跑 tools/build_eatery_interiors.py', file=sys.stderr)
            return 1
        print(f'ok: {len(data["eateries"])} 間，{OUT.relative_to(ROOT)} 與產生結果一致')
        return 0
    OUT.write_text(text, encoding='utf-8')
    seats = sum(len(e['seats']) for e in data['eateries'])
    print(f'wrote {OUT.relative_to(ROOT)}: {len(data["eateries"])} 間，{seats} 個座位，{len(text.encode())} bytes')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
