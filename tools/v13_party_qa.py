"""v13 M2 browser acceptance: one capped Chromium + Node bots against a local relay.

Env: MP_QA_OUT (fresh evidence dir), CAMPUS_WALK_URL (vite preview root),
MP_RELAY (ws://127.0.0.1:8791), MP_QA_MODE=party|solo.
Build must have VITE_MP_RELAY_URL set to MP_RELAY. Each mode stays under ~3 minutes.
"""
import asyncio, json, os, subprocess, tempfile, time
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parents[1]
OUT = Path(os.environ['MP_QA_OUT']); OUT.mkdir(parents=True, exist_ok=True)
BASE = os.environ.get('CAMPUS_WALK_URL', 'http://127.0.0.1:4173/')
RELAY = os.environ.get('MP_RELAY', 'ws://127.0.0.1:8791')
MODE = os.environ.get('MP_QA_MODE', 'party')
URL = BASE + '?view=walk&quality=C&qa=1' + ('#mp' if MODE == 'party' else '')
ARGS = ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist',
        '--renderer-process-limit=1', '--num-raster-threads=2']
FRAME_JS = '''ms=>new Promise(r=>{const d=[];let last=performance.now();const end=last+ms;
 function f(t){d.push(t-last);last=t;if(t<end)requestAnimationFrame(f);else{d.sort((a,b)=>a-b);
 r({frames:d.length,median:d[d.length>>1],p95:d[Math.floor(d.length*.95)]});}}requestAnimationFrame(f);})'''
SAVE_KEYS_JS = '()=>Object.fromEntries(Object.keys(localStorage).sort().map(k=>[k,localStorage.getItem(k)]))'


async def shot(page, name, report):
    try:
        await page.screenshot(path=str(OUT / name), timeout=90000, animations='disabled', caret='hide')
    except Exception as e:
        report.setdefault('screenshotErrors', []).append(f'{name}: {type(e).__name__}')


async def main():
    started = time.monotonic()
    report = {'mode': MODE, 'url': URL, 'errors': [], 'requests': [], 'checks': {}}
    try:
      async with async_playwright() as p:
        browser = await p.chromium.launch(args=ARGS)
        context = await browser.new_context(viewport={'width': 960, 'height': 600})
        await context.grant_permissions(['clipboard-read', 'clipboard-write'], origin=BASE.rstrip('/'))
        page = await context.new_page()
        page.on('pageerror', lambda e: report['errors'].append(str(e)))
        page.on('request', lambda r: report['requests'].append(r.url.rsplit('/', 1)[-1]) if r.url.endswith('.js') else None)
        chapters = json.loads((ROOT / 'public/data/chapters.json').read_text())['chapters']
        save = {'done': [c['id'] for c in chapters], 'flags': [], 'fired': {c['id']: [s['id'] for s in c['steps']] for c in chapters}, 'sideQuests': []}
        await page.add_init_script('if(!sessionStorage.getItem("qa-seeded")){sessionStorage.setItem("qa-seeded","1");'
                                   'localStorage.setItem("nsysu-story-v3",JSON.stringify(' + json.dumps(save) + '));'
                                   'localStorage.setItem("nsysu-campus-v4",JSON.stringify({player:{body:"f",palette:2,nickname:"測試學姊"}}));'
                                   'localStorage.setItem("nsysu-walk-guide-v7","1");'
                                   'localStorage.setItem("nsysu-walk-tips-v8",JSON.stringify(["goal","accept","switch","bike","photo","line"]));}')
        await page.goto(URL, timeout=150000)
        await page.wait_for_function('window.campusWalk?.navReady', timeout=150000)
        report['loadSeconds'] = round(time.monotonic() - started, 1)
        await page.locator('[data-action=start]').first.click(); await page.wait_for_timeout(1500)
        saves_before = await page.evaluate(SAVE_KEYS_JS)
        await page.evaluate('window.__qaNoReload=1')
        await page.keyboard.press('Escape'); await page.wait_for_timeout(500)
        entry = page.locator('.walk-menu-more button', has_text='同行')
        report['checks']['entryVisible'] = await entry.count() > 0 and await entry.first.is_visible()
        report['checks']['partyChunkBeforeConfirm'] = any(r.startswith('party-') for r in report['requests'])
        if MODE == 'solo':
            await page.keyboard.press('Escape')
            report['checks']['phase'] = await page.evaluate('campusWalk.party.phase')
            await shot(page, 'solo-menu.png', report)
        else:
            await entry.first.click(); await page.wait_for_timeout(300)
            form = page.locator('.walk-party-confirm')
            report['checks']['prefilledName'] = await form.locator('input').input_value()
            await shot(page, '01-confirm.png', report)
            report['checks']['partyChunkBeforeSubmit'] = any(r.startswith('party-') for r in report['requests'])
            await form.locator('button[type=submit]').click()
            await page.wait_for_function('campusWalk.party.phase==="joined"', timeout=15000)
            report['checks']['partyChunkAfterSubmit'] = any(r.startswith('party-') for r in report['requests'])
            await page.locator('.walk-party-panel button', has_text='複製').first.click(); await page.wait_for_timeout(400)
            invite = await page.evaluate('navigator.clipboard.readText()')
            report['checks']['inviteHasFragment'] = '#' in invite and len(invite.split('#', 1)[1]) > 20
            report['checks']['urlHasNoSecret'] = '#' not in page.url or page.url.endswith('#')
            await shot(page, '02-room.png', report)
            await page.keyboard.press('Escape'); await page.wait_for_timeout(500)
            base_stats = await page.evaluate('campusWalk.renderStats')
            report['soloFrames'] = await page.evaluate(FRAME_JS, 8000)
            with tempfile.NamedTemporaryFile('w', delete=False, suffix='.txt') as f:
                f.write(invite + '\n'); invite_file = f.name
            bot = subprocess.Popen(['nice', '-n', '15', 'node', 'tools/mp_bot.ts', '--url', RELAY, '--invite-file', invite_file,
                                    '--bots', '3', '--seconds', '25'], cwd=ROOT, stdout=open(OUT / 'bot.json', 'w'), stderr=open(OUT / 'bot.err', 'w'))
            try:
                await page.wait_for_function('campusWalk.party.members.length===3', timeout=15000)
                await page.wait_for_timeout(3000)
                report['members'] = await page.evaluate('campusWalk.party.members')
                report['resourcesWithMates'] = await page.evaluate('campusWalk.party.resources')
                await shot(page, '03-mates.png', report)
                report['partyFrames'] = await page.evaluate(FRAME_JS, 8000)
                report['partyStats'] = await page.evaluate('campusWalk.renderStats')
                await page.keyboard.press('k'); await page.wait_for_timeout(1200)
                await shot(page, '04-map.png', report)
                await page.keyboard.press('k'); await page.wait_for_timeout(500)
                bot.wait(timeout=60)
            finally:
                if bot.poll() is None: bot.kill()
                os.unlink(invite_file)
            await page.wait_for_function('campusWalk.party.members.length===0', timeout=10000)
            await page.wait_for_timeout(1500)
            report['afterBotsStats'] = await page.evaluate('campusWalk.renderStats')
            report['baseStats'] = base_stats
            await page.keyboard.press('Escape'); await page.wait_for_timeout(300)
            await page.locator('.walk-party-panel button', has_text='離開').first.click(); await page.wait_for_timeout(800)
            report['checks']['phaseAfterLeave'] = await page.evaluate('campusWalk.party.phase')
            report['resourcesAfterLeave'] = await page.evaluate('campusWalk.party.resources')
            report['checks']['resourcesZeroAfterLeave'] = all(v == 0 for v in report['resourcesAfterLeave'].values())
            await page.keyboard.press('Escape'); await page.wait_for_timeout(1000)
            report['afterLeaveStats'] = await page.evaluate('campusWalk.renderStats')
        saves_after = await page.evaluate(SAVE_KEYS_JS)
        report['checks']['savesUnchanged'] = saves_before == saves_after
        report['saveDiff'] = {k: [str(saves_before.get(k))[:300], str(saves_after.get(k))[:300]] for k in sorted(set(saves_before) | set(saves_after)) if saves_before.get(k) != saves_after.get(k)}
        report['checks']['noReload'] = await page.evaluate('window.__qaNoReload===1')
        await browser.close()
    except Exception as e:
        report['fatal'] = f'{type(e).__name__}: {str(e)[:300]}'
    report['seconds'] = round(time.monotonic() - started, 1)
    report['requests'] = sorted(set(report['requests']))
    (OUT / 'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=1))
    print(json.dumps({k: report[k] for k in ('mode', 'checks', 'errors', 'seconds')}, ensure_ascii=False))

asyncio.run(main())
