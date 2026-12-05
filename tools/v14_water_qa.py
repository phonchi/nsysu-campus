"""v14 water browser acceptance, one capped Chromium per segment (~3 min).

Env: V14_QA_OUT (dir), CAMPUS_WALK_URL (preview, default http://127.0.0.1:4173/), V14_QA_SEG = sail|race|shore|quiz|party|leave.
leave: start the sail race, check 結束本次活動 needs a second E within 4 s and the race is offered again at once.
sail : rent the Laser at the beach rack (E list), HUD + wind, move the craft (qaCraftPlace) to the west edge and the
       south lookout, screenshot day views, open the minimap, one-tap return, check old save keys unchanged.
shore: sail-view regatta day and sunset (spec §6 M4).
quiz : qaWave=1.2, lifeguard chair, start the sea-state quiz.
"""
import asyncio, json, os, subprocess, tempfile, time
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parents[1]
OUT = Path(os.environ['V14_QA_OUT']); OUT.mkdir(parents=True, exist_ok=True)
BASE = os.environ.get('CAMPUS_WALK_URL', 'http://127.0.0.1:4173/')
SEG = os.environ.get('V14_QA_SEG', 'sail')
WAVE = '1.2' if SEG == 'quiz' else '0.5'
URL = BASE + f'?view=walk&quality=C&qa=1&qaWave={WAVE}&qaSea=clear&qaWind=0' + ('#mp' if SEG == 'party' else '')
RELAY = os.environ.get('MP_RELAY', 'ws://127.0.0.1:8787')
ARGS = ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist',
        '--renderer-process-limit=1', '--num-raster-threads=2']
ROWS = '[...document.querySelectorAll("[data-interaction]")].map(b=>({id:b.dataset.interaction,label:b.textContent,pressed:b.getAttribute("aria-pressed")}))'


async def shot(page, name, report):
    try:
        await page.screenshot(path=str(OUT / name), timeout=90000, animations='disabled', caret='hide')
        report['shots'].append(name)
    except Exception as e:
        report['errors'].append(f'shot {name}: {type(e).__name__}')


async def rows(page):
    return await page.evaluate(ROWS)


async def launch_sail(page):
    """Rent at the rack, walk to the sail launch and press E (qaPlace would reset the rental)."""
    await page.evaluate('campusWalk.qaPlace(-306,57,undefined,[-327.7,52])')
    await page.wait_for_function('document.querySelector("[data-interaction=\'v12:rent-sail\']")', timeout=30000)
    await page.locator('[data-interaction="v12:rent-sail"]').click(); await page.wait_for_timeout(1500)
    await page.evaluate('document.activeElement?.blur()')
    await page.keyboard.down('ArrowUp')
    try:
        await page.wait_for_function('(([x,,z])=>Math.hypot(x+327.7,z-52)<1.6)(campusWalk.position)', timeout=60000, polling=100)
    finally:
        await page.keyboard.up('ArrowUp')
    await page.wait_for_timeout(1500); await page.keyboard.press('e')
    await page.wait_for_function('campusWalk.qaWaterHud?.craft==="sail"', timeout=30000); await page.wait_for_timeout(1500)


async def aim(page, yaw):
    """Drag the follow camera to a world yaw (input is camera-relative)."""
    import math
    async def drag(dx):
        await page.mouse.move(480, 300); await page.mouse.down(); await page.mouse.move(480 + dx, 300, steps=8); await page.mouse.up(); await page.wait_for_timeout(600)
    y0 = (await page.evaluate('campusWalk.camera'))['yaw']; await drag(120); y1 = (await page.evaluate('campusWalk.camera'))['yaw']
    if abs(y1 - y0) > 1e-3:
        delta = (yaw - y1 + math.pi) % (2 * math.pi) - math.pi
        await drag(max(-900, min(900, delta / ((y1 - y0) / 120))))
    await page.wait_for_timeout(1500)


async def main():
    report = {}
    try:
        await run(report)
    except Exception as e:
        import traceback
        report.setdefault('errors', []).append('fatal: ' + traceback.format_exc(limit=3)[-600:])
    (OUT / f'report-{SEG}.json').write_text(json.dumps(report, ensure_ascii=False, indent=1))
    print(json.dumps({k: report.get(k) for k in ('segment', 'seconds', 'errors', 'shots')}, ensure_ascii=False))


async def run(report):
    t0 = time.monotonic()
    report.update({'segment': SEG, 'url': URL, 'errors': [], 'shots': [], 'steps': []})
    step = lambda name, **kv: report['steps'].append({'t': round(time.monotonic() - t0, 1), 'step': name, **kv})
    async with async_playwright() as p:
        browser = await p.chromium.launch(args=ARGS)
        context = await browser.new_context(viewport={'width': 960, 'height': 600})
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
        keys_before = await page.evaluate('Object.keys(localStorage).sort()')
        story_before = await page.evaluate('localStorage.getItem("nsysu-story-v3")')
        step('loaded', issues=await page.evaluate('campusWalk.dataIssues'))
        if SEG == 'sail':
            # Face the sail launch (-327.7,52): qaPlace resets v12 (and rentals), so walk there after renting.
            step('place-rack', ok=await page.evaluate('campusWalk.qaPlace(-306,57,undefined,[-327.7,52])'))
            await page.wait_for_function('document.querySelector("[data-interaction=\'v12:rent-sail\']")', timeout=30000)
            r = await rows(page); step('rack-rows', rows=r)
            sail = next((x for x in r if '帆' in x['label']), None)
            if sail:
                await page.locator(f'[data-interaction="{sail["id"]}"]').click()
                await page.wait_for_timeout(1500)
                # Renting at the rack books the boat; launching is the route's own action at its launch point.
                launch = next((x for x in await rows(page) if '帆船下水' in x['label']), None)
                if not launch:
                    await page.evaluate('document.activeElement?.blur()')
                    await page.keyboard.down('ArrowUp')
                    try:
                        await page.wait_for_function('(([x,,z])=>Math.hypot(x+327.7,z-52)<1.6)(campusWalk.position)', timeout=60000, polling=100)
                    finally:
                        await page.keyboard.up('ArrowUp')
                    await page.wait_for_timeout(1500)
                # A single nearby action is shown as a prompt, not a list: E runs it.
                prompt = await page.evaluate('document.body.innerText.split("\\n").filter(l=>l.includes("下水")).slice(0,3)')
                step('launch-prompt', prompt=prompt, pos=await page.evaluate('campusWalk.position'))
                if launch: await page.locator(f'[data-interaction="{launch["id"]}"]').click()
                else: await page.keyboard.press('e')
                await page.wait_for_function('campusWalk.qaWaterHud?.craft==="sail"', timeout=30000); await page.wait_for_timeout(2000)
            step('rented', hud=await page.evaluate('campusWalk.qaWaterHud'), motion=await page.evaluate('campusWalk.motion'))
            await shot(page, '01-sail-launch.png', report)
            await page.keyboard.down('ArrowUp'); await page.wait_for_timeout(2500); await page.keyboard.up('ArrowUp')
            step('sailed', pos=await page.evaluate('campusWalk.position'), hud=await page.evaluate('campusWalk.qaWaterHud'))
            # West edge, facing west (open sea, no visible world edge expected).
            import math
            step('west', ok=await page.evaluate(f'campusWalk.qaCraftPlace(-860,100,{math.atan2(1,0)})'))
            await page.wait_for_timeout(2500); await shot(page, '02-west-edge.png', report)
            step('west-pos', pos=await page.evaluate('campusWalk.position'), hud=await page.evaluate('campusWalk.qaWaterHud'))
            # South lookout facing the far landmarks (hill + lighthouse at (-580,580)).
            h = math.atan2(-(-580 + 720), -(580 - 310))
            await page.evaluate(f'campusWalk.qaCraftPlace(-720,310,{h})'); await page.wait_for_timeout(1500)
            # Input is camera-relative: drag the view toward the landmarks (calibrate px per radian first).
            async def drag(dx):
                await page.mouse.move(480, 300); await page.mouse.down(); await page.mouse.move(480 + dx, 300, steps=8); await page.mouse.up(); await page.wait_for_timeout(600)
            y0 = (await page.evaluate('campusWalk.camera'))['yaw']; await drag(120); y1 = (await page.evaluate('campusWalk.camera'))['yaw']
            per = (y1 - y0) / 120 if abs(y1 - y0) > 1e-3 else None
            if per:
                want = h; delta = (want - y1 + math.pi) % (2 * math.pi) - math.pi
                await drag(max(-900, min(900, delta / per)))
            await page.wait_for_timeout(2000)
            step('lookout', heading=h, camera=await page.evaluate('campusWalk.camera'), pos=await page.evaluate('campusWalk.position'))
            await shot(page, '03-south-lookout-landmarks.png', report)
            await page.keyboard.press('k'); await page.wait_for_timeout(2500)
            await shot(page, '04-big-map.png', report); await page.keyboard.press('Escape'); await page.wait_for_timeout(800)
            await page.keyboard.press('e')  # the only action at sea: one-tap return
            await page.wait_for_function('campusWalk.motion.kind==="walk"', timeout=40000); await page.wait_for_timeout(1500)
            step('returned', pos=await page.evaluate('campusWalk.position'), motion=await page.evaluate('campusWalk.motion'))
            await shot(page, '05-returned.png', report)
        elif SEG == 'race':
            import math
            await launch_sail(page)
            await page.evaluate('campusWalk.qaCraftPlace(-800,-232,0)'); await page.wait_for_timeout(1500)
            await aim(page, 0)
            try: await page.wait_for_function('document.body.innerText.includes("繞標")', timeout=20000)
            except Exception: pass
            step('race-offer', rows=await rows(page), prompt=await page.evaluate('document.body.innerText.split("\\n").filter(l=>l.includes("繞標")||l.includes("E ")).slice(0,6)'))
            await shot(page, '09-race-offer.png', report)
            start = next((x for x in await rows(page) if 'start-we-buoy-race-sail' in x['id']), None)
            if start: await page.locator(f'[data-interaction="{start["id"]}"]').click()
            else: await page.keyboard.press('e')
            await page.wait_for_timeout(2500)
            step('race-started', hud=await page.evaluate('campusWalk.qaWaterHud'))
            await shot(page, '10-race-gates.png', report)
            # Lighthouse close-up: from the port lookout, crop the far hill.
            await page.evaluate('campusWalk.qaCraftPlace(-720,310,0)'); await page.wait_for_timeout(1000)
            await aim(page, math.atan2(-(-580 + 720), -(580 - 310))); await page.wait_for_timeout(1500)
            step('race-after-move', hud=await page.evaluate('campusWalk.qaWaterHud'))
            await page.screenshot(path=str(OUT / '11-lighthouse-crop.png'), clip={'x': 300, 'y': 120, 'width': 360, 'height': 140}); report['shots'].append('11-lighthouse-crop.png')
        elif SEG == 'leave':
            # 3df6e95: mid-race E defaults to 結束本次活動; it must need a second press within 4 s, and a
            # player-started (POI) race must be offered again at once (no 600 s cooldown).
            await launch_sail(page)
            await page.evaluate('campusWalk.qaCraftPlace(-800,-232,0)'); await page.wait_for_timeout(1500)
            await aim(page, 0)
            await page.wait_for_function('[...document.querySelectorAll("[data-interaction]")].some(b=>b.dataset.interaction.includes("start-we-buoy-race-sail"))', timeout=30000)
            start = next(x for x in await rows(page) if 'start-we-buoy-race-sail' in x['id'])
            await page.locator(f'[data-interaction="{start["id"]}"]').click(); await page.wait_for_timeout(2500)
            await page.evaluate('document.activeElement?.blur()')
            leave_row = lambda rs: next((x for x in rs if x['id'].endswith('-leave')), None)
            # Rows render the key hint first ("E結束本次活動"), so compare the label without it.
            label = lambda r: (r or {}).get('label', '').removeprefix('E')
            text = lambda: page.evaluate('document.body.innerText.split("\\n").filter(l=>/結束|再按一次|繞標|取消/.test(l)).slice(0,8)')
            r0 = await rows(page)
            step('race-running', leave=leave_row(r0), top=r0[:3], hud=await page.evaluate('campusWalk.qaWaterHud'))
            await shot(page, '14-race-running.png', report)
            await page.keyboard.press('e'); await page.wait_for_timeout(800)
            r1 = await rows(page)
            step('first-e', leave=leave_row(r1), text=await text())
            await shot(page, '15-leave-armed.png', report)
            await page.wait_for_timeout(4600)
            r2 = await rows(page)
            step('after-4s', leave=leave_row(r2))
            await page.keyboard.press('e'); await page.wait_for_timeout(800)
            r3 = await rows(page)
            step('e-after-timeout', leave=leave_row(r3), text=await text())
            await page.keyboard.press('e'); await page.wait_for_timeout(1500)
            r4 = await rows(page)
            step('second-e', leave=leave_row(r4), start=[x for x in r4 if 'start-we-buoy-race-sail' in x['id']], text=await text(), hud=await page.evaluate('campusWalk.qaWaterHud'))
            await shot(page, '16-left-and-offered.png', report)
            report['verdict'] = {
                'running_has_leave': label(leave_row(r0)) == '結束本次活動',
                'first_e_arms_not_ends': label(leave_row(r1)) == '再按一次確認結束',
                'arm_expires_after_4s': label(leave_row(r2)) == '結束本次活動',
                'e_after_expiry_rearms': label(leave_row(r3)) == '再按一次確認結束',
                'second_e_ends': leave_row(r4) is None,
                'race_offered_again_at_once': any('start-we-buoy-race-sail' in x['id'] for x in r4),
            }
        elif SEG == 'party':
            # Remote Laser rendering (v3 'sail'): host a room, a hold bot sits on the offshore sail stage.
            import math
            await page.keyboard.press('Escape'); await page.wait_for_timeout(400)
            await page.locator('.walk-menu-more button', has_text='同行').first.click(); await page.wait_for_timeout(300)
            await page.locator('.walk-party-confirm button[type=submit]').click()
            await page.wait_for_function('campusWalk.party.phase==="joined"', timeout=15000)
            await page.locator('.walk-party-panel button', has_text='複製').first.click(); await page.wait_for_timeout(400)
            invite = await page.evaluate('navigator.clipboard.readText()')
            await page.keyboard.press('Escape'); await page.wait_for_timeout(500)
            with tempfile.NamedTemporaryFile('w', delete=False, suffix='.txt') as f:
                f.write(invite + '\n'); invite_file = f.name
            bot = subprocess.Popen(['nice', '-n', '15', 'node', 'tools/mp_hold_bot.ts', '--url', RELAY, '--invite-file', invite_file,
                                    '--stages', 'sail offshore', '--hold', '150'], cwd=ROOT, stdout=open(OUT / 'party-bot.json', 'w'), stderr=open(OUT / 'party-bot.err', 'w'))
            try:
                await launch_sail(page)
                await page.evaluate(f'campusWalk.qaCraftPlace(-846,106,{math.pi/2})'); await page.wait_for_timeout(1000)
                await aim(page, math.pi / 2)
                await page.wait_for_function('campusWalk.party.members.some(m=>m.mode==="sail"&&m.visible)', timeout=40000)
                step('remote', members=await page.evaluate('campusWalk.party.members.map(m=>({mode:m.mode,anim:m.anim,visible:m.visible,pos:m.position}))'), resources=await page.evaluate('campusWalk.party.resources'))
                await page.wait_for_timeout(2000)
                await shot(page, '12-remote-sail.png', report)
                await page.evaluate(f'campusWalk.qaCraftPlace(-853,112,{math.pi*3/4})'); await page.wait_for_timeout(1000); await aim(page, math.atan2(-(-859+853), -(105-112)))
                await shot(page, '13-remote-sail-close.png', report)
            finally:
                if bot.poll() is None: bot.kill()
                os.unlink(invite_file)
        elif SEG == 'shore':
            await page.evaluate('campusWalk.qaPlace(-316,296,undefined,[-575,235])'); await page.wait_for_timeout(3000)
            await shot(page, '06-sail-view-day.png', report)
            await page.keyboard.press('n'); await page.wait_for_timeout(2500)
            await shot(page, '07-sail-view-sunset.png', report)
            step('shore', hud=await page.evaluate('campusWalk.qaWaterHud'))
        elif SEG == 'quiz':
            await page.evaluate('campusWalk.qaPlace(-317,163,undefined,[-330,163])'); await page.wait_for_timeout(2000)
            try: await page.wait_for_function('document.querySelector("[data-interaction]")', timeout=30000)
            except Exception: pass
            r = await rows(page); step('chair-rows', rows=r, water=await page.evaluate('campusWalk.water'))
            q = next((x for x in r if '問答' in x['label']), None)
            if q:
                await page.locator(f'[data-interaction="{q["id"]}"]').click()
                try: await page.wait_for_function('document.querySelector("[data-interaction*=\'-answer-\']")', timeout=20000)
                except Exception: report['errors'].append('quiz answers did not appear within 20 s')
            step('quiz', rows=await rows(page), hud=await page.evaluate('campusWalk.qaWaterHud'))
            await shot(page, '08-wave-quiz.png', report)
        keys_after = await page.evaluate('Object.keys(localStorage)')
        report['oldKeysKept'] = all(k in keys_after for k in keys_before)
        report['storyUnchanged'] = story_before == await page.evaluate('localStorage.getItem("nsysu-story-v3")')
        report['newKeys'] = sorted(set(keys_after) - set(keys_before))
        await browser.close()
    report['seconds'] = round(time.monotonic() - t0, 1)

asyncio.run(main())
