# v0.9.0: workout summary after Finish, Progress → Lifetime tab (Settings toggle),
# and Body weight tracking as one switch for the whole app.
import asyncio, functools, http.server, threading, shutil, os, json
from playwright.async_api import async_playwright
SRC = '/home/claude/lift-log'; ROOT = '/tmp/srv9'; SHOTS = '/home/claude/tests/shots9'
shutil.rmtree(ROOT, ignore_errors=True); os.makedirs(ROOT); os.makedirs(SHOTS, exist_ok=True)
shutil.copytree(SRC, ROOT + '/lift-log', ignore=shutil.ignore_patterns('.git', 'tests'), copy_function=shutil.copy)
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 8779), functools.partial(Q, directory=ROOT)); threading.Thread(target=srv.serve_forever, daemon=True).start()
APP = 'http://127.0.0.1:8779/lift-log/'
results = []
def check(name, cond, detail=''):
    results.append(bool(cond)); print(('PASS ' if cond else 'FAIL ') + name + (f'  [{detail}]' if not cond else ''))

def st(i, w, r, types=(), drops=()):
    return {'id': f's{i}', 'weight': w, 'reps': r, 'types': list(types), 'rom': None, 'rpe': None,
            'drops': [{'id': f'd{i}{k}', 'weight': a, 'reps': b} for k, (a, b) in enumerate(drops)], 'myo': {'target': None, 'minis': []}, 'force': None}
def wo(id, day, sets, end_min=60, ended=True, cardio=None):
    start = f'2026-{day}T14:00:00.000Z'
    h, m = divmod(end_min, 60)
    ents = [{'id': 'e' + id, 'kind': 'lift', 'exerciseId': 'bench', 'variantId': None, 'subvariantId': None, 'machineId': None, 'note': '', 'sets': sets}] if sets else []
    if cardio: ents.append({'id': 'c' + id, 'kind': 'cardio', 'activityId': 'run', 'minutes': cardio[0], 'miles': cardio[1], 'calories': cardio[2], 'note': ''})
    return {'id': id, 'type': 'weights', 'name': '', 'date': start, 'endedAt': f'2026-{day}T{14 + h:02d}:{m:02d}:00.000Z' if ended else None, 'createdAt': start, 'updatedAt': start, 'entries': ents}
T = '2026-01-01T00:00:00.000Z'
EX = [{'id': 'bench', 'name': 'Bench Press', 'hidden': False, 'createdAt': T, 'updatedAt': T, 'lastUsed': T, 'variants': []}]
ACT = [{'id': 'run', 'name': 'Run', 'hidden': False, 'createdAt': T, 'updatedAt': T}]
WOS = [wo('w1', '11-01', [st(1, 135, 10, ['Warmup']), st(2, 185, 5), st(3, 175, 8)], 60, cardio=(20, 2, 200)),
       wo('w2', '11-08', [st(4, 190, 5)], 45),
       wo('w3', '11-15', [st(5, 100, 1)], 600),  # 10 h: left out of time totals
       wo('w4', '12-03', [st(6, 95, 10, ['Warmup']), st(7, 200, 5), st(8, 180, 8, ['Drop Set'], drops=[(100, 10)]), st(9, 150, 3)], 0, ended=False)]
WOS[3]['entries'][0]['note'] = 'Felt strong'; WOS[3]['entries'][0]['sets'][1]['rpe'] = 8
WI = [{'id': 'wi1', 'date': '2026-11-01', 'weight': 200, 'createdAt': T, 'updatedAt': T}]

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await (await b.new_context(viewport={'width': 390, 'height': 844})).new_page()
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        L = lambda js: pg.evaluate(js)
        async def put(store, recs):
            await L("""(async ([s, recs]) => { const o = indexedDB.open('liftlog'); await new Promise(r => o.onsuccess = r); const d = o.result;
              const t = d.transaction([s], 'readwrite'); recs.forEach(e => t.objectStore(s).put(e)); await new Promise(r => t.oncomplete = r); d.close(); })""" + f"({json.dumps([store, recs])})")
        async def nav(h): await L(f"location.hash = '{h}'"); await pg.wait_for_timeout(250)
        async def tabs(): return await L("[...document.querySelectorAll('[data-act=prog-tab]')].map(b => b.textContent)")
        await pg.goto(APP); await pg.wait_for_timeout(900)
        check('app is v0.11.1', await L('window.__liftlog.APP_VERSION') == 'v0.11.1')
        check('defaults: body weight tracking on, lifetime totals on', await L("window.__liftlog.SETTINGS.weighHome && window.__liftlog.SETTINGS.lifetime"))
        for s_, r in [('exercises', EX), ('activities', ACT), ('workouts', WOS), ('weighins', WI)]: await put(s_, r)
        await nav('#/'); await pg.reload(); await pg.wait_for_timeout(900)

        # ---------- Settings wording ----------
        await nav('#/settings')
        txt = await pg.locator('main').inner_text()
        check('Settings: "Body weight tracking" (old "Weigh-in on home screen" gone)', 'Body weight tracking' in txt and 'Weigh-in on home screen' not in txt)
        check('Settings: hint says on/off across the app, data kept', 'on or off across the app' in txt and 'kept' in txt)
        check('Settings: Lifetime totals toggle', await pg.locator('[data-setting="lifetime"]').count() == 1)

        # ---------- Progress tabs ----------
        await nav('#/progress')
        check('Progress tabs: Lifts / Body weight / Lifetime', await tabs() == ['Lifts', 'Body weight', 'Lifetime'], await tabs())
        await pg.locator('[data-tab="lifetime"]').click(); await pg.wait_for_timeout(200)
        lt = await L('window.__liftlog.lifetimeTotals()')
        # finished: w1 (135x10 wu, 185x5, 175x8 = 1350+925+1400 = 3675), w2 950, w3 100 -> 4725; in-progress w4 not counted
        check('lifetime weight = finished workouts, every rep', lt['volume'] == 4725, lt['volume'])
        check('lifetime reps / sets / workouts', (lt['reps'], lt['sets'], lt['workouts']) == (29, 5, 3), (lt['reps'], lt['sets'], lt['workouts']))
        check('lifetime time leaves out the 10-hour session', lt['minutes'] == 105, lt['minutes'])
        check('lifetime cardio', (lt['cardioMin'], lt['miles'], lt['calories']) == (20, 2, 200))
        body = await pg.locator('main').inner_text()
        check('Lifetime tab shows weight, heaviest set and most-trained', '4,725 lb' in body and 'Heaviest set' in body and '190 × 5' in body and 'Bench Press' in body, body[:300])
        check('Lifetime shows weigh-ins while tracking is on', 'Weigh-ins' in body)
        check('Lifetime: weight lifted is a regular tile, not a headline', await pg.locator('.sum-hero').count() == 0
              and await L("[...document.querySelectorAll('.stat')].some(s => s.innerText.includes('Weight lifted') && s.innerText.includes('4,725 lb'))"))
        await pg.screenshot(path=f'{SHOTS}/lifetime.png', full_page=True)
        await pg.locator('.stat', has_text='Workouts').click(); await pg.wait_for_timeout(200)
        check('tap Workouts tile → workout list', await L('location.hash') == '#/workouts')

        # ---------- Lifetime toggle ----------
        await nav('#/settings'); await pg.locator('[data-setting="lifetime"]').click(); await pg.wait_for_timeout(150)
        await nav('#/progress')
        check('Lifetime off: tab gone', await tabs() == ['Lifts', 'Body weight'], await tabs())
        check('Lifetime off while it was the open tab: falls back to Lifts', await pg.locator('.pick-card').count() == 1)
        await nav('#/settings'); await pg.locator('[data-setting="lifetime"]').click(); await pg.wait_for_timeout(150)

        # ---------- Body weight tracking off ----------
        await nav('#/progress'); await pg.locator('[data-tab="weight"]').click(); await pg.wait_for_timeout(150)
        await nav('#/settings'); await pg.locator('[data-setting="weighHome"]').click(); await pg.wait_for_timeout(150)
        await nav('#/')
        check('weight off: no weigh-in card on home', await pg.locator('.weigh-card, .weigh-done').count() == 0)
        await nav('#/progress')
        check('weight off: Body weight tab gone, opens Lifts', await tabs() == ['Lifts', 'Lifetime'] and await pg.locator('.pick-card').count() == 1, await tabs())
        await pg.locator('[data-tab="lifetime"]').click(); await pg.wait_for_timeout(150)
        check('weight off: no weigh-ins on Lifetime', 'Weigh-ins' not in await pg.locator('main').inner_text())
        await nav('#/settings'); await pg.locator('[data-setting="lifetime"]').click(); await pg.wait_for_timeout(150)
        await nav('#/progress')
        check('only Lifts left: no tab bar at all', await tabs() == [])
        check('weigh-ins kept while off', await L('window.__liftlog.S.wi.size') == 1)
        await nav('#/settings'); await pg.locator('[data-setting="weighHome"]').click(); await pg.locator('[data-setting="lifetime"]').click(); await pg.wait_for_timeout(150)
        await nav('#/progress')
        check('back on: tabs return, weigh-in still there', await tabs() == ['Lifts', 'Body weight', 'Lifetime'] and await L('window.__liftlog.S.wi.size') == 1)

        # ---------- Workout summary ----------
        await nav('#/workout/w4'); await pg.locator('[data-act="finish"]').click(); await pg.wait_for_timeout(700)
        check('Finish opens the summary', (await L('location.hash')).startswith('#/summary/w4'), await L('location.hash'))
        sm = await pg.locator('main').inner_text()
        check('summary: no weight-lifted total', 'Weight lifted' not in sm and '4,840' not in sm and await pg.locator('.sum-hero, .stats').count() == 0, sm[:300])
        dur = await pg.locator('.sum-time b').inner_text()
        check('summary: duration from start to Finish', bool(__import__('re').fullmatch(r'(\d+h )?\d+m', dur)), dur)
        check('summary: start – end times', ' – ' in await pg.locator('.sum-time span').inner_text())
        check('summary: facts line', '1 exercise · 4 sets · 2 PRs' in sm, sm[:300])
        heads = await L("[...document.querySelectorAll('.sum-table')[0].querySelectorAll('th')].map(t => t.textContent)")
        check('table columns: Set / lb / Reps / Type / RPE (no ROM, none logged)', heads == ['Set', 'lb', 'Reps', 'Type', 'RPE'], heads)
        rows = await L("[...document.querySelectorAll('.sum-table')[0].querySelectorAll('tbody tr')].map(r => [...r.cells].map(c => c.innerText.trim()).join('|'))")
        check('table rows: warmup, PRs, drop row, set types, RPE', rows == ['W|95|10|Warmup|–', '1|200|5|PR|8', '2|180|8|Drop PR|–', '↳|100|10|Drop|', '3|150|3||–'], rows)
        check('summary: exercise note shown', 'Felt strong' in sm)
        await pg.screenshot(path=f'{SHOTS}/summary.png', full_page=True)
        await pg.locator('button', has_text='Done').click(); await pg.wait_for_timeout(200)
        check('Done → Workouts', await L('location.hash') == '#/workouts')
        await nav('#/workout/w1')
        await pg.locator('button', has_text='View summary').click(); await pg.wait_for_timeout(200)
        sm1 = await pg.locator('main').inner_text()
        check('View summary from a finished workout; first workout has no PRs; cardio listed', 'PR' not in sm1 and 'Run\t20\t2\t200' in sm1, sm1)
        await pg.locator('.topbar button, .topbar a').first.click(); await pg.wait_for_timeout(200)
        check('Back from summary returns to that workout', (await L('location.hash')).startswith('#/workout/w1'), await L('location.hash'))
        check('no page errors', not errs, errs)
        await b.close()
asyncio.run(main())
print(f'{sum(results)}/{len(results)} passed')
