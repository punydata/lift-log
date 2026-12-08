# v0.8.0/v0.8.1: the golden plaque, a hidden unlock. On while every rep in history adds up to 1,000,000 lb
# (weight × reps: warmups, drops, myo-rep mini-sets and forced reps all count); off again if it drops below.
import asyncio, functools, http.server, threading, shutil, os, json
from playwright.async_api import async_playwright
SRC = '/home/claude/lift-log'; ROOT = '/tmp/srvp'; SHOTS = '/home/claude/tests/shots8'
shutil.rmtree(ROOT, ignore_errors=True); os.makedirs(ROOT); os.makedirs(SHOTS, exist_ok=True)
shutil.copytree(SRC, ROOT + '/lift-log', ignore=shutil.ignore_patterns('.git', 'tests'), copy_function=shutil.copy)
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 8773), functools.partial(Q, directory=ROOT)); threading.Thread(target=srv.serve_forever, daemon=True).start()
APP = 'http://127.0.0.1:8773/lift-log/'
results = []
def check(name, cond, detail=''):
    results.append(bool(cond)); print(('PASS ' if cond else 'FAIL ') + name + (f'  [{detail}]' if not cond else ''))

T = '2026-11-01T10:00:00.000Z'
EX = {'id': 'ex1', 'name': 'Bench Press', 'hidden': False, 'createdAt': T, 'updatedAt': T, 'lastUsed': T, 'variants': []}
def st(i, w, r, types=(), drops=(), minis=(), force=None):
    return {'id': f's{i}', 'weight': w, 'reps': r, 'types': list(types), 'rom': None, 'rpe': None,
            'drops': [{'id': f'd{i}{k}', 'weight': a, 'reps': b} for k, (a, b) in enumerate(drops)],
            'myo': {'target': None, 'minis': [{'id': f'm{i}{k}', 'reps': x} for k, x in enumerate(minis)]},
            'force': {'id': f'f{i}', 'reps': force} if force is not None else None}
def big(drop_reps=50):
    # 990,000 base + 100×drop_reps drop + 1000×3 myo + 1000×1 forced + 99×10 warmup; bodyweight and cardio add nothing
    sets = [st(1, 1000, 990, ['Drop Set', 'Myo-rep Match', 'Force Reps'], drops=[(100, drop_reps)], minis=[2, 1], force=1),
            st(2, 99, 10, ['Warmup']), st(3, None, 20)]
    return {'id': 'w1', 'type': 'weights', 'name': '', 'date': T, 'endedAt': T, 'createdAt': T, 'updatedAt': T,
            'entries': [{'id': 'e1', 'kind': 'lift', 'exerciseId': 'ex1', 'variantId': None, 'subvariantId': None, 'machineId': None, 'note': '', 'sets': sets},
                        {'id': 'c1', 'kind': 'cardio', 'activityId': 'a1', 'minutes': 30, 'miles': 3, 'calories': 300, 'note': ''}]}
OPEN = {'id': 'w2', 'type': 'weights', 'name': '', 'date': '2026-12-02T15:00:00.000Z', 'endedAt': None, 'createdAt': T, 'updatedAt': T,
        'entries': [{'id': 'e2', 'kind': 'lift', 'exerciseId': 'ex1', 'variantId': None, 'subvariantId': None, 'machineId': None, 'note': '', 'sets': [st(9, 5, 2)]}]}
THEMES = ['chalk', 'oat-milk', 'sage', 'varsity', 'iron', 'blackout', 'ember', 'deep-end', 'afterhours']

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await (await b.new_context(viewport={'width': 390, 'height': 844})).new_page()
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        L = lambda js: pg.evaluate(js)
        async def put(store, recs):
            await L("""(async ([s, recs]) => { const o = indexedDB.open('liftlog'); await new Promise(r => o.onsuccess = r); const d = o.result;
              const t = d.transaction([s], 'readwrite'); recs.forEach(e => t.objectStore(s).put(e)); await new Promise(r => t.oncomplete = r); d.close(); })""" + f"({json.dumps([store, recs])})")
        sheet_title = lambda: L("(() => { const h = document.querySelector('.sheet h3'); return h ? h.textContent : null; })()")
        await pg.goto(APP); await pg.wait_for_timeout(1000)
        check('app is v0.10.0', await L('window.__liftlog.APP_VERSION') == 'v0.10.0')
        check('fresh app: no plaque on home', await pg.locator('.plaque').count() == 0)
        await L("location.hash = '#/settings'"); await pg.wait_for_timeout(200)
        check('fresh app: Settings never mentions it', 'plaque' not in (await pg.locator('main').inner_text()).lower())

        await put('exercises', [EX]); await put('activities', [{'id': 'a1', 'name': 'Run', 'hidden': False, 'createdAt': T, 'updatedAt': T}])
        await put('workouts', [big(), OPEN])
        await L("location.hash = '#/'"); await pg.reload(); await pg.wait_for_timeout(900)
        check('total counts every rep (base, drops, myo, forced, warmups; not bodyweight or cardio)', await L('window.__liftlog.liftedTotal()') == 999990, await L('window.__liftlog.liftedTotal()'))
        check('just under 1,000,000: still locked, no plaque, no pop-up', await pg.locator('.plaque').count() == 0 and await sheet_title() is None)

        # finishing a workout that pushes it over shows the one-time reveal
        await L("location.hash = '#/workout/w2'"); await pg.wait_for_timeout(300)
        await pg.locator('[data-act="finish"]').click(); await pg.wait_for_timeout(700)
        check('finishing the workout over 1,000,000 reveals the plaque', await sheet_title() == 'Golden plaque unlocked', await sheet_title())
        body = await pg.locator('.sheet').inner_text()
        check('reveal message with reps it took', "You've lifted 1,000,000 lb across 1,056 reps. You're an animal." in body, body)
        check('reps counted rep by rep up to the crossing', await L('window.__liftlog.repsToPlaque()') == 1056)
        note = pg.locator('.sheet .reveal-note')
        check('small italic note below', await note.inner_text() == "It's on your home screen now. You can turn it off in Settings."
              and await note.evaluate("el => getComputedStyle(el).fontStyle") == 'italic'
              and float((await note.evaluate("el => getComputedStyle(el).fontSize"))[:-2]) < float((await pg.locator('.sheet .sheet-body').evaluate("el => getComputedStyle(el).fontSize"))[:-2]))
        await pg.screenshot(path=f'{SHOTS}/reveal.png')
        await pg.locator('.sheet button', has_text='Nice').click()
        await L("location.hash = '#/'"); await pg.wait_for_timeout(300)
        check('plaque on the home screen', await pg.locator('.home-head .plaque .metal').count() == 1)
        await pg.reload(); await pg.wait_for_timeout(900)
        check('no second reveal after reloading', await sheet_title() is None and await pg.locator('.plaque').count() == 1)

        # settings toggle
        await L("location.hash = '#/settings'"); await pg.wait_for_timeout(200)
        tog = pg.locator('[data-pref="plaqueOn"]')
        check('Settings shows the Golden plaque toggle, on', await tog.count() == 1 and await tog.is_checked())
        await tog.evaluate('el => el.click()'); await pg.wait_for_timeout(200)
        await L("location.hash = '#/'"); await pg.wait_for_timeout(200)
        check('toggle off hides the plaque', await pg.locator('.plaque').count() == 0 and await pg.locator('.home-head h1').inner_text() == 'Lift Log')
        await L("location.hash = '#/settings'"); await pg.wait_for_timeout(200)
        await pg.locator('[data-pref="plaqueOn"]').evaluate('el => el.click()'); await pg.wait_for_timeout(200)
        await L("location.hash = '#/'"); await pg.wait_for_timeout(200)
        check('toggle on brings it back', await pg.locator('.plaque').count() == 1)

        # every theme: plaque stays gold, lettering takes the theme's metal
        seen = set()
        for t in THEMES:
            await L(f"document.documentElement.dataset.theme = '{t}'"); await pg.wait_for_timeout(100)
            bg = await L("getComputedStyle(document.querySelector('.plaque')).backgroundImage")
            m = await L("getComputedStyle(document.querySelector('.metal')).backgroundImage")
            seen.add(m)
            check(f'{t}: gold plaque', '138, 100, 20' in bg, bg[:60])
            await pg.locator('.home-head').screenshot(path=f'{SHOTS}/head-{t}.png')
        check('each theme has its own metal colour', len(seen) == 9, len(seen))
        await L("document.documentElement.dataset.theme = 'chalk'")

        # cleaning up data takes it away again, and earning it back shows the reveal again
        await put('workouts', [big(drop_reps=0)])
        await pg.reload(); await pg.wait_for_timeout(900)
        check('deleting data below 1,000,000 removes the plaque', await pg.locator('.plaque').count() == 0 and await sheet_title() is None)
        await L("location.hash = '#/settings'"); await pg.wait_for_timeout(200)
        check('... and the Settings toggle', await pg.locator('[data-pref="plaqueOn"]').count() == 0)
        await put('workouts', [big()])
        await L("location.hash = '#/'"); await pg.reload(); await pg.wait_for_timeout(900)
        check('earning it back shows the reveal again', await sheet_title() == 'Golden plaque unlocked')
        check('no page errors', not errs, errs)
        await b.close()
asyncio.run(main())
print(f'{sum(results)}/{len(results)} passed')
