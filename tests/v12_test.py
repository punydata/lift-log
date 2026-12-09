# v0.12.0: subvariants can be added on the spot (the subvariant step shows even when a variant has none yet),
# and a workout's start time can be cleared (old workouts typed in from a paper log): no time → no duration.
import asyncio, functools, http.server, threading, shutil, os, json
from playwright.async_api import async_playwright
SRC = '/home/claude/lift-log'; ROOT = '/tmp/srv12'; SHOTS = '/home/claude/tests/shots12'
shutil.rmtree(ROOT, ignore_errors=True); os.makedirs(ROOT); os.makedirs(SHOTS, exist_ok=True)
shutil.copytree(SRC, ROOT + '/lift-log', ignore=shutil.ignore_patterns('.git', 'tests'), copy_function=shutil.copy)
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 8782), functools.partial(Q, directory=ROOT)); threading.Thread(target=srv.serve_forever, daemon=True).start()
APP = 'http://127.0.0.1:8782/lift-log/'
results = []
def check(name, cond, detail=''):
    results.append(bool(cond)); print(('PASS ' if cond else 'FAIL ') + name + (f'  [{detail}]' if not cond else ''))

T = '2026-01-01T00:00:00.000Z'
def var(id, name): return {'id': id, 'name': name, 'hidden': False, 'createdAt': T, 'updatedAt': T, 'subvariants': [], 'machines': []}
EX = [{'id': 'bench', 'name': 'Bench Press', 'hidden': False, 'createdAt': T, 'updatedAt': T, 'lastUsed': T,
       'variants': [var('v-bb', 'Barbell'), var('v-db', 'Dumbbell')]}]
SET = {'id': 's1', 'weight': 135, 'reps': 8, 'types': [], 'rom': None, 'rpe': None, 'drops': [], 'myo': {'target': None, 'minis': []}, 'force': None}
# an old workout with a time and a real 60-minute duration, for Lifetime
W1 = {'id': 'w1', 'type': 'weights', 'name': '', 'date': '2026-11-01T14:00:00.000Z', 'endedAt': '2026-11-01T15:00:00.000Z', 'createdAt': T, 'updatedAt': T,
      'entries': [{'id': 'e1', 'kind': 'lift', 'exerciseId': 'bench', 'variantId': 'v-bb', 'subvariantId': None, 'machineId': None, 'note': '', 'sets': [SET], 'incline': None}]}

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await (await b.new_context(viewport={'width': 390, 'height': 844}, timezone_id='America/New_York')).new_page()
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        L = lambda js: pg.evaluate(js)
        async def put(store, recs):
            await L("""(async ([s, recs]) => { const o = indexedDB.open('liftlog'); await new Promise(r => o.onsuccess = r); const d = o.result;
              const t = d.transaction([s], 'readwrite'); recs.forEach(e => t.objectStore(s).put(e)); await new Promise(r => t.oncomplete = r); d.close(); })""" + f"({json.dumps([store, recs])})")
        async def nav(h): await L(f"location.hash = '{h}'"); await pg.wait_for_timeout(250)
        step = lambda: L("(() => { const s = document.querySelector('.sheet[data-picker]'); return s ? (s.dataset.step || 'search') : null; })()")
        async def lpick(i): await pg.locator(f'.sheet [data-lpick="{i}"]').first.click(); await pg.wait_for_timeout(120)
        cur = lambda: L("(() => [...window.__liftlog.S.wo.values()].find(w => !w.endedAt))()")
        last_title = lambda: pg.locator('.entry h2').last.inner_text()

        await pg.goto(APP); await pg.wait_for_timeout(900)
        check('app is v0.12.1', await L('window.__liftlog.APP_VERSION') == 'v0.12.1')
        await put('exercises', EX); await put('workouts', [W1])
        await nav('#/'); await pg.reload(); await pg.wait_for_timeout(900)
        await L("Object.assign(window.__liftlog.SETTINGS, { variant: true, subvariants: true, machines: false })")

        # ---------- 1. subvariants on the spot ----------
        await pg.locator('[data-act="start"], button:has-text("Start workout")').first.click(); await pg.wait_for_timeout(250)
        if await pg.locator('.sheet button', has_text='Weights').count(): await pg.locator('.sheet button', has_text='Weights').first.click(); await pg.wait_for_timeout(300)
        w = await cur(); check('a workout started', w is not None)
        check('new workout has a start time', w['noTime'] is False and await pg.input_value('[data-wfield="time"]') != '')
        await pg.locator('[data-act="add-exercise"]').click(); await pg.wait_for_timeout(100)
        await pg.locator('.sheet [data-pick="bench"]').click(); await pg.wait_for_timeout(100)
        await lpick('v-bb')
        check('variant with no subvariants yet → subvariant step', await step() == 'subvariant')
        txt = await pg.locator('.sheet').inner_text()
        check('…says none yet and offers None', 'No subvariants yet' in txt and await pg.locator('.sheet [data-lpick=""]').count() == 1, txt[:120])
        await pg.fill('#lvl-q', 'Close-Grip'); await pg.wait_for_timeout(60)
        await pg.screenshot(path=f'{SHOTS}/01-add-subvariant.png')
        await pg.locator('.sheet [data-ladd]').click(); await pg.wait_for_timeout(250)
        check('added and logged as Close-Grip Barbell Bench Press', await last_title() == 'Close-Grip Barbell Bench Press', await last_title())
        subs = await L("window.__liftlog.S.ex.get('bench').variants.find(v => v.id === 'v-bb').subvariants.map(s => s.name)")
        check('saved in the library under Barbell', subs == ['Close-Grip'], subs)
        await pg.locator('[data-act="add-exercise"]').click(); await pg.locator('.sheet [data-pick="bench"]').click(); await pg.wait_for_timeout(80)
        await lpick('v-bb')
        names = await pg.locator('#lvl-list [data-lpick]').all_inner_texts()
        check('next time it is offered', names == ['Close-Grip', 'None'], names)
        await lpick('')
        check('None logs plain Barbell Bench Press', await last_title() == 'Barbell Bench Press')
        await pg.locator('[data-act="add-exercise"]').click(); await pg.locator('.sheet [data-pick="bench"]').click(); await pg.wait_for_timeout(80)
        await lpick('')
        check('"No variant" still adds straight away (no subvariant step)', await step() is None and await last_title() == 'Bench Press')
        # v0.12.1: an exercise with no variants still shows the variant step (add one on the spot)
        await pg.locator('[data-act="add-exercise"]').click(); await pg.fill('#pick-q', 'Pull Up'); await pg.locator('.sheet [data-create]').click(); await pg.wait_for_timeout(200)
        await lpick(''); await pg.wait_for_timeout(100)
        await pg.locator('[data-act="add-exercise"]').click(); await pg.locator('.sheet [data-pick]', has_text='Pull Up').click(); await pg.wait_for_timeout(100)
        check('v0.12.1: exercise with no variants → variant step', await step() == 'variant')
        await pg.fill('#lvl-q', 'Weighted'); await pg.locator('.sheet [data-ladd]').click(); await pg.wait_for_timeout(200)
        check('…new variant added → subvariant step', await step() == 'subvariant')
        await lpick('')
        check('…logged as Weighted Pull Up', await last_title() == 'Weighted Pull Up', await last_title())
        await L("window.__liftlog.SETTINGS.variant = false")
        await pg.locator('[data-act="add-exercise"]').click(); await pg.locator('.sheet [data-pick]', has_text='Pull Up').click(); await pg.wait_for_timeout(150)
        check('Variants off: adds straight away', await step() is None and await last_title() == 'Pull Up', await last_title())
        await L("window.__liftlog.SETTINGS.variant = true")
        await L("window.__liftlog.SETTINGS.subvariants = false")
        await pg.locator('[data-act="add-exercise"]').click(); await pg.locator('.sheet [data-pick="bench"]').click(); await pg.wait_for_timeout(80)
        await lpick('v-db')
        check('Subvariants off: no subvariant step', await step() is None and await last_title() == 'Dumbbell Bench Press')
        await L("window.__liftlog.SETTINGS.subvariants = true")
        # fill sets so Finish keeps the entries
        for i in range(await pg.locator('.entry').count()):
            await pg.locator('.entry').nth(i).locator('[data-field="weight"]').first.fill('100')
            await pg.locator('.entry').nth(i).locator('[data-field="reps"]').first.fill('5')
        await pg.wait_for_timeout(200)

        # ---------- 2. clearing the start time ----------
        check('Clear button next to Start time', await pg.locator('[data-act="clear-time"]').count() == 1)
        await pg.fill('[data-wfield="date"]', '2025-03-14'); await pg.wait_for_timeout(200)
        await pg.locator('[data-act="clear-time"]').click(); await pg.wait_for_timeout(250)
        w = await cur()
        check('cleared: noTime saved, time box empty, Clear hidden', w['noTime'] is True and await pg.input_value('[data-wfield="time"]') == '' and await pg.locator('[data-act="clear-time"]').count() == 0)
        local = await L("(() => { const d = new Date([...window.__liftlog.S.wo.values()].find(w => !w.endedAt).date); return [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours()]; })()")
        check('date kept (Mar 14, 2025), held at local noon', local == [2025, 3, 14, 12], local)
        await pg.screenshot(path=f'{SHOTS}/02-time-cleared.png')
        await pg.fill('[data-wfield="date"]', '2025-03-15'); await pg.wait_for_timeout(200)
        local = await L("(() => { const w = [...window.__liftlog.S.wo.values()].find(w => !w.endedAt); const d = new Date(w.date); return [w.noTime, d.getDate(), d.getHours()]; })()")
        check('changing the date keeps no time', local == [True, 15, 12], local)
        await nav('#/workouts'); await pg.wait_for_timeout(200)
        banner = await pg.locator('.banner').first.inner_text()
        check('Continue banner shows the date, no time', 'started' in banner and ' at ' not in banner, repr(banner))
        await pg.locator('.banner').first.click(); await pg.wait_for_timeout(300)
        check('reopened workout still has no time', await pg.input_value('[data-wfield="time"]') == '' and await pg.locator('[data-act="clear-time"]').count() == 0)
        # typing a time brings it (and Clear) back, then clearing via the box itself (iPhone's own reset) works too
        await pg.fill('[data-wfield="time"]', '07:30'); await pg.wait_for_timeout(200)
        w = await cur(); local = await L("(() => { const d = new Date([...window.__liftlog.S.wo.values()].find(w => !w.endedAt).date); return [d.getDate(), d.getHours(), d.getMinutes()]; })()")
        check('typing a time sets it back', w['noTime'] is False and local == [15, 7, 30] and await pg.locator('[data-act="clear-time"]').count() == 1, local)
        await pg.fill('[data-wfield="time"]', ''); await pg.wait_for_timeout(200)
        w = await cur()
        check('emptying the time box also means no time', w['noTime'] is True and await pg.locator('[data-act="clear-time"]').count() == 0)
        await pg.locator('[data-act="finish"]').click(); await pg.wait_for_timeout(600)

        # ---------- 3. summary, lists and Lifetime ----------
        check('Finish opens the summary', '#/summary/' in await L('location.hash'))
        sw = await L("(() => [...window.__liftlog.S.wo.values()].find(w => w.id !== 'w1'))()")
        check('finished workout keeps noTime', sw['noTime'] is True and sw['endedAt'])
        head = await pg.locator('.sum-head').inner_text()
        check('summary: no start–end line and no duration', await pg.locator('.sum-time').count() == 0 and 'min' not in head and 'hr' not in head, head)
        await pg.screenshot(path=f'{SHOTS}/03-summary.png', full_page=True)
        tot = await L("window.__liftlog.lifetimeTotals()")
        check('Lifetime time counts only the timed workout (60 min, 1 timed)', tot['minutes'] == 60 and tot['timed'] == 1 and tot['workouts'] == 2, {k: tot[k] for k in ('minutes', 'timed', 'workouts')})
        await nav('#/workouts'); await pg.wait_for_timeout(200)
        rows = await pg.locator('.list-item .sub').all_inner_texts()
        r = [x for x in rows if '2025' in x]
        check('workout list: date and exercises, no time', r and 'AM' not in r[0] and 'PM' not in r[0] and ' ·  · ' not in r[0] and 'Bench Press' in r[0], rows)
        t1 = [x for x in rows if '2026' in x]
        check('timed workout still shows its time', t1 and ('AM' in t1[0] or 'PM' in t1[0]), rows)

        # ---------- 4. backup round trip keeps "no time" ----------
        res = await L("""(async () => {
          const B = await import('./js/backup.js');
          const { files } = B.buildExportFiles(window.__liftlog.backupState());
          const enc = new TextEncoder(); const bytes = Object.fromEntries(files.map((f) => [f.name, enc.encode(f.data)]));
          const back = B.fromZipFiles(bytes);
          const get = (n) => files.find((f) => f.name === n).data;
          return { header: get('workouts.csv').split(/\\r?\\n/)[0], flat: get('all_sets_flat.csv'), ws: back.workouts.map(w => [w.id, w.noTime]) };
        })()""")
        check('workouts.csv has a no_time column', res['header'].endswith('no_time'), res['header'])
        check('flat file shows the timeless workout as a date only', '2025-03-15,' in res['flat'] and '2025-03-15 ' not in res['flat'])
        nt = dict((a, b) for a, b in res['ws'])
        check('import reads no_time back (and old workout stays timed)', nt.get('w1') is False and True in nt.values(), res['ws'])
        old = await L("""(async () => { const B = await import('./js/backup.js');
          const csv = 'workout_id,type,name,start_time,start_local,ended_at,created_at,updated_at\\nwx,weights,,2026-01-02T10:00:00.000Z,,2026-01-02T11:00:00.000Z,,\\n';
          const enc = new TextEncoder(); const back = B.fromZipFiles({ 'manifest.json': enc.encode('{"app":"Lift Log","schema_version":3}'), 'workouts.csv': enc.encode(csv) });
          return back.workouts[0].noTime; })()""")
        check('an older backup without the column imports as timed', old is False, old)
        check('no page errors', not errs, errs)
        await b.close()
    print(f'{sum(results)}/{len(results)} passed')

asyncio.run(main())
