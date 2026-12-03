import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadV12Data, parseV12 } from '../src/walk/v12-data';
import { dailyWindDirection, DEFAULT_SPEEDS, parseSeaExtras } from '../src/walk/water-v14-data';

const file = readFileSync('public/data/sea.json', 'utf8');
const data = () => JSON.parse(file);

describe('v14 水域資料逐筆載入', () => {
  it('讀取產生器實際輸出，並保留泳口、各自的碼頭、返航圖與來源', () => {
    const sea = data(), extras = parseSeaExtras(sea);
    expect(extras.issues).toEqual([]);
    expect(extras.swim?.transfers.map(t => t.water[2])).toEqual([115, 160, 180]);
    expect(extras.swim?.buoys).toHaveLength(61);
    expect(extras.routes.map(r => r.craft)).toEqual(['sup', 'kayak', 'sail']);
    const sail = extras.routes.find(r => r.craft === 'sail');
    expect(sail).toEqual(extras.sailRoute);
    expect(sail?.dock.water).toEqual([-346, -.6, 52]);
    expect(extras.craftRack?.crafts).toEqual(['sup', 'kayak', 'sail']);
    expect(extras.pois.find(p => p.id === 'poi-recycle-raft')?.kind).toBe('drop');
    expect(extras.pois.find(p => p.id === 'poi-north-reef')?.sourceIds).toContain('S19');
    expect(extras.hazards.map(h => h.id)).toEqual(['north-breakwater']);
    expect(extras.farLandmarks).toHaveLength(sea.farLandmarks.length);
    const tower = extras.farLandmarks.find(l => l.kind === 'lighthouse')!;
    const hill = extras.farLandmarks.find(l => l.kind === 'hill')!;
    expect(tower.placement).toEqual({anchor: hill.id, heightMode: 'model-top'});
    expect(tower.position).toEqual(hill.position);
    expect(extras.decorBoats).toHaveLength(5);
    expect(extras.speeds).toEqual(DEFAULT_SPEEDS);
    expect(extras.signboard.wind).toContain('{d}');
    expect(extras.lines.returnHome).toBe(sea.seaV14.lines.returnHome.text);
    expect(extras.returnGraph?.nodes).toHaveLength(sea.returnGraph.nodes.length);
    for (const domain of extras.returnGraph!.domains) {
      const nodes = new Map(domain.nodes.map(n => [n.id, n]));
      for (const node of nodes.values()) {
        if (node.next !== null) expect(nodes.get(node.next)!.dist).toBeLessThan(node.dist);
        else expect(node.landing).toHaveLength(3);
      }
    }
  });

  it('正常入口共用一次海域回應，壞掉的 v14 POI 不影響舊版活動或其他資料', async () => {
    const sea = data();
    sea.waterPois.push({ id: 'bad', position: null });
    let requests = 0;
    const world = await loadV12Data(path => '/campus/' + path, async path => {
      if (path !== '/campus/data/sea.json') return new Response(null, { status: 404 });
      requests++;
      return Response.json(sea);
    });
    expect(requests).toBe(1);
    expect(world.sea).toEqual(parseV12('sea', sea));
    expect(world.seaExtras?.pois).toHaveLength(sea.waterPois.length - 1);
    expect(world.seaExtras?.issues).toHaveLength(1);
    expect(world.seaExtras?.issues[0]).toContain('waterPois');
    expect(world.issues).toEqual(['sea.json: ' + world.seaExtras!.issues[0]]);
  });

  it('只有舊欄位的快取檔不報缺少 v14 資料', async () => {
    const src = data();
    const legacy = {waterBodies: src.waterBodies, waterRoutes: src.waterRoutes, hazards: src.hazards};
    const world = await loadV12Data(path => path, async path =>
      path === 'data/sea.json' ? Response.json(legacy) : new Response(null, {status: 404}));
    expect(world.sea?.routes).toHaveLength(2);
    expect(world.issues).toEqual([]);
  });

  it('來源代號接受新的數字編號，格式錯誤才捨棄該筆', () => {
    const src = data(), row = src.waterPois[0];
    src.waterPois = ['S21','S148','S-21','S2a','21'].map((source, i) => ({
      ...row, id: 'probe-' + i, sourceIds: [source],
    }));
    const extras = parseSeaExtras(src);
    expect(extras.pois.map(p => p.sourceIds)).toEqual([['S21'],['S148']]);
    expect(extras.issues).toHaveLength(3);
  });

  it('燈塔需要有效的山形錨點，壞位置資料不影響其他遠景', () => {
    for (const placement of [null, {anchor:'missing',heightMode:'model-top'}, {anchor:'far-cijin-hill',heightMode:'fixed'}]) {
      const src = data();
      src.farLandmarks.find((l: {kind:string}) => l.kind === 'lighthouse').placement = placement;
      const extras = parseSeaExtras(src);
      expect(extras.farLandmarks).toHaveLength(src.farLandmarks.length-1);
      expect(extras.farLandmarks.some(l => l.kind === 'lighthouse')).toBe(false);
      expect(extras.issues[0]).toContain('farLandmarks');
    }
  });

  it.each(['seaV14', 'sailRoute', 'softZones', 'waterPois', 'returnGraph', 'speeds', 'wind', 'farLandmarks', 'decorBoats'])(
    '缺少或破損的 %s 會記錄 issues，舊 loader 結果維持一致', key => {
      const sea = data(), legacy = parseV12('sea', sea);
      for (const kind of ['missing', 'malformed']) {
        if (kind === 'missing') delete sea[key];
        else sea[key] = 42;
        const attrs = parseSeaExtras(sea);
        expect(attrs.issues.join(' ')).toContain(key);
        expect(parseV12('sea', sea)).toEqual(legacy);
      }
    });

  it('只捨棄各陣列的壞項目與重複 ID，其餘位置仍有效', () => {
    const sea = data();
    const [first, second] = sea.waterPois;
    sea.waterPois = [first, { ...first }, { ...second, position: [NaN, 0, 0] }, second, null];
    sea.softZones.push({ id: 'bad' });
    sea.farLandmarks.push({ ...sea.farLandmarks[0], id: 'bad', motion: { path: null } });
    sea.decorBoats.push({ ...sea.decorBoats[0], id: 'bad', r: 0 });
    const badRoute = sea.seaV14.routes[1];
    badRoute.corridor[0] = [-880, -699];
    sea.seaV14.swim.transfers[1].water = 'bad';
    sea.seaV14.swim.buoys.push(null);
    sea.seaV14.lines.softZone = 7;
    sea.seaV14.signboard.gameNote = [];
    const extras = parseSeaExtras(sea);
    expect(extras.pois.map(p => p.id)).toEqual([first.id, second.id]);
    expect(extras.softZones).toHaveLength(sea.softZones.length - 1);
    expect(extras.farLandmarks).toHaveLength(sea.farLandmarks.length - 1);
    expect(extras.decorBoats).toHaveLength(5);
    expect(extras.routes.map(r => r.craft)).toEqual(['sup', 'sail']);
    expect(extras.swim?.transfers).toHaveLength(2);
    expect(extras.swim?.buoys).toHaveLength(61);
    expect(extras.lines.softZone).toBeUndefined();
    expect(extras.signboard.gameNote).toBeUndefined();
    const issues = extras.issues.join(' ');
    for (const key of ['waterPois', 'softZones', 'farLandmarks', 'decorBoats', 'routes', 'transfers', 'buoys', 'softZone', 'gameNote']) {
      expect(issues).toContain(key);
    }
  });

  it('破損返航節點與依賴該節點的鏈不交給 runtime', () => {
    const sea = data();
    const broken = sea.returnGraph.domains.find((d: {id: string}) => d.id === 'sup');
    for (const node of broken.nodes) if (node.next === null) node.next = node.id;
    const graph = parseSeaExtras(sea).returnGraph!;
    expect(graph.domains.map(d => d.id)).toEqual(['swim', 'kayak', 'sail']);
    expect(graph.nodes.some(n => n.id === broken.nodes[0].id)).toBe(false);
  });

  it('泳池不能衝刺；任一速度不合法即整組採用預設值', () => {
    for (const patch of [{ swimPool: { cruise: 1.65, sprint: 3 } }, { rescue: { min: 2.5, max: 15, targetS: 12, fadeAfterS: 10 } }]) {
      const sea = data();
      Object.assign(sea.speeds, patch);
      const extras = parseSeaExtras(sea);
      expect(extras.speeds).toEqual(DEFAULT_SPEEDS);
      expect(extras.issues).toHaveLength(1);
    }
    for (const raw of [null, [], 0, 'v13', {}, { seaV14: null }]) {
      const extras = parseSeaExtras(raw);
      expect(extras.routes).toEqual([]);
      expect(extras.speeds.swimPool.cruise).toBe(1.65);
      expect(extras.issues.length).toBeGreaterThan(0);
    }
  });
});

describe('每日遊戲風向', () => {
  it('依臺北日期及資料種子決定，同一個日子不隨裝置時區改變', () => {
    const spec = parseSeaExtras(data()).wind!;
    expect(dailyWindDirection(20240101, spec)).toBe(180);
    expect(dailyWindDirection('20241231', spec)).toBe(225);
    expect(dailyWindDirection(new Date('2026-12-02T16:00:00.000Z'), spec)).toBe(0);
    expect(dailyWindDirection(new Date('2026-12-03T15:59:59.999Z'), spec)).toBe(dailyWindDirection(20261203, spec));
    expect(() => dailyWindDirection(20230229, spec)).toThrow();
    const directions = new Set<number>();
    for (let i = 0; i < 365; i++) {
      const day = new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10).replaceAll('-', '');
      directions.add(dailyWindDirection(day, spec));
    }
    expect([...directions].sort((a, b) => a - b)).toEqual(spec.fromDeg);
  });
});
