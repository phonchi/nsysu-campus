"""v13 M3 browser acceptance: the 3D page hosts a room, `mp_bot.ts --m3` replays the M3 stages.

Env: MP_QA_OUT (fresh dir), CAMPUS_WALK_URL, MP_RELAY, MP_QA_MODE=spawn|shore, MP_BOT_SECONDS.
spawn: stay at 理工長廊, record the actor's party state every 500 ms (bike, water, bus, lift, fitness, away, resume).
shore: stand on the 西子灣 shore facing the sea and screenshot the swim / SUP / kayak stages.
One capped Chromium only; keep each run near three minutes.
"""
import asyncio, json, os, subprocess, tempfile, time
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parents[1]
OUT = Path(os.environ['MP_QA_OUT']); OUT.mkdir(parents=True, exist_ok=True)
BASE = os.environ.get('CAMPUS_WALK_URL', 'http://127.0.0.1:4173/')
RELAY = os.environ.get('MP_RELAY', 'ws://127.0.0.1:8791')
MODE = os.environ.get('MP_QA_MODE', 'spawn')
SECONDS = os.environ.get('MP_BOT_SECONDS', '50')  # mp_bot --m3 accepts 30–50
URL = BASE + '?view=walk&quality=C&qa=1&qaWave=0.5&qaSea=clear#mp'
VIEW = {'width': 960, 'height': 600} if MODE == 'spawn' else {'width': 720, 'height': 450}
ARGS = ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist',
        '--renderer-process-limit=1', '--num-raster-threads=2']
MEMBERS = 'campusWalk.party.members.map(m=>({name:m.name,mode:m.mode,anim:m.anim,epoch:m.epoch,status:m.status,visible:m.visible,destination:m.destination,space:m.space,floor:m.floor,away:m.away,pos:m.position&&m.position.map(v=>Math.round(v*10)/10)}))'


async def shot(page, name, report):
    try:
        await page.screenshot(path=str(OUT / name), timeout=90000, animations='disabled', caret='hide')
        report.setdefault('shots', []).append(name)
    except Exception as e:
        report.setdefault('screenshotErrors', []).append(f'{name}: {type(e).__name__}')


async def main():
    started = time.monotonic()
    report = {'mode': MODE, 'url': URL, 'errors': [], 'timeline': []}
    try:
        async with async_playwright() as p:
            browser = await p.chromium.launch(args=ARGS)
            context = await browser.new_context(viewport=VIEW)
            await context.grant_permissions(['clipboard-read', 'clipboard-write'], origin=BASE.rstrip('/'))
            page = await context.new_page()
            page.on('pageerror', lambda e: report['errors'].append(str(e)))
            chapters = json.loads((ROOT / 'public/data/chapters.json').read_text())['chapters']
            save = {'done': [c['id'] for c in chapters], 'flags': [], 'fired': {c['id']: [s['id'] for s in c['steps']] for c in chapters}, 'sideQuests': []}
            await page.add_init_script('if(!sessionStorage.getItem("qa-seeded")){sessionStorage.setItem("qa-seeded","1");'
                                       'localStorage.setItem("nsysu-story-v3",JSON.stringify(' + json.dumps(save) + '));'
                                       'localStorage.setItem("nsysu-walk-guide-v7","1");'
                                       'localStorage.setItem("nsysu-walk-tips-v8",JSON.stringify(["goal","accept","switch","bike","photo","line"]));}')
            await page.goto(URL, timeout=150000)
            await page.wait_for_function('window.campusWalk?.navReady', timeout=150000)
            await page.locator('[data-action=start]').first.click(); await page.wait_for_timeout(1500)
            if MODE == 'shore':
                report['placed'] = await page.evaluate('campusWalk.qaPlace(-318,96,undefined,[-340,96])')
                await page.wait_for_timeout(1500)
            await page.keyboard.press('Escape'); await page.wait_for_timeout(400)
            await page.locator('.walk-menu-more button', has_text='同行').first.click(); await page.wait_for_timeout(300)
            await page.locator('.walk-party-confirm button[type=submit]').click()
            await page.wait_for_function('campusWalk.party.phase==="joined"', timeout=15000)
            await page.locator('.walk-party-panel button', has_text='複製').first.click(); await page.wait_for_timeout(400)
            invite = await page.evaluate('navigator.clipboard.readText()')
            await page.keyboard.press('Escape'); await page.wait_for_timeout(500)
            with tempfile.NamedTemporaryFile('w', delete=False, suffix='.txt') as f:
                f.write(invite + '\n'); invite_file = f.name
            if MODE == 'spawn':
                cmd = ['nice', '-n', '15', 'node', 'tools/mp_bot.ts', '--m3', '--url', RELAY, '--invite-file', invite_file, '--bots', '3', '--seconds', SECONDS]
            else:
                cmd = ['nice', '-n', '15', 'node', 'tools/mp_hold_bot.ts', '--url', RELAY, '--invite-file', invite_file,
                       '--stages', 'swim sea-swim,SUP sup-loop,kayak kayak-loop', '--hold', '35']
            bot = subprocess.Popen(cmd, cwd=ROOT, stdout=open(OUT / 'bot.json', 'w'), stderr=open(OUT / 'bot.err', 'w'))
            # Screenshots take ~30 s under SwiftShader and would stall state sampling, so spawn mode only samples.
            wanted = set() if MODE == 'spawn' else {'swim', 'sup', 'kayak'}
            shot_modes = set()
            try:
                t0 = time.monotonic()
                while bot.poll() is None and time.monotonic() - t0 < 150:
                    members = await page.evaluate(MEMBERS)
                    report['timeline'].append({'t': round(time.monotonic() - t0, 1), 'members': members})
                    for m in members:
                        key = m['mode'] if m['mode'] != 'watercraft' else (m.get('anim') == 'paddleStand' and 'sup' or 'kayak')
                        if m['visible'] and key in wanted and key not in shot_modes and m['mode'] not in (None,):
                            shot_modes.add(key)
                            if MODE == 'shore' and m.get('pos'):
                                z = m['pos'][2]
                                report.setdefault('placements', []).append(await page.evaluate(f'campusWalk.qaPlace(-320,{z},undefined,[-345,{z}])'))
                                await page.wait_for_timeout(2500)
                            await shot(page, f'{MODE}-{key}.png', report)
                    await page.wait_for_timeout(500)
            finally:
                if bot.poll() is None: bot.kill()
                os.unlink(invite_file)
            report['botExit'] = bot.returncode
            await page.evaluate("[...document.querySelectorAll('.walk-party-panel button')].find(b=>b.textContent.includes('離開'))?.click()")
            await page.wait_for_timeout(1500)
            report['phaseAfterLeave'] = await page.evaluate('campusWalk.party.phase')
            report['resourcesAfterLeave'] = await page.evaluate('campusWalk.party.resources')
            await browser.close()
    except Exception as e:
        report['fatal'] = f'{type(e).__name__}: {str(e)[:300]}'
    report['seconds'] = round(time.monotonic() - started, 1)
    (OUT / 'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=1))
    print(json.dumps({k: report.get(k) for k in ('mode', 'botExit', 'phaseAfterLeave', 'resourcesAfterLeave', 'shots', 'screenshotErrors', 'errors', 'fatal', 'seconds')}, ensure_ascii=False))

asyncio.run(main())
