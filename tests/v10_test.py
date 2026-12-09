# v0.10.0: incline grade (Settings → Advanced → Incline grade, off by default).
# One grade per exercise entry, in degrees or as a numbered setting, pre-filled from last time,
# shown in the workout, the Last 3 sessions panel, the summary and the backup.
import asyncio, functools, http.server, threading, shutil, os, json
from playwright.async_api import async_playwright
SRC = '/home/claude/lift-log'; ROOT = '/tmp/srv10'; SHOTS = '/home/claude/tests/shots10'
shutil.rmtree(ROOT, ignore_errors=True); os.makedirs(ROOT); os.makedirs(SHOTS, exist_ok=True)
shutil.copytree(SRC, ROOT + '/lift-log', ignore=shutil.ignore_patterns('.git', 'tests'), copy_function=shutil.copy)
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 8781), functools.partial(Q, directory=ROOT)); threading.Thread(target=srv.serve_forever, daemon=True).start()
APP = 'http://127.0.0.1:8781/lift-log/'
results = []
def check(name, cond, detail=''):
    results.append(bool(cond)); print(('PASS ' if cond else 'FAIL ') + name + (f'  [{detail}]' if not cond else ''))

T = '2026-01-01T00:00:00.000Z'
def var(id, name): return {'id': id, 'name': name, 'hidden': False, 'createdAt': T, 'updatedAt': T, 'subvariants': [], 'machines': []}
EX = [{'id': 'bench', 'name': 'Bench Press', 'hidden': False, 'createdAt': T, 'updatedAt': T, 'lastUsed': T,
       'variants': [var('v-inc', 'Incline'), var('v-dec', 'Decline'), var('v-flat', 'Flat')]},
      {'id': 'curl', 'name': 'Inclined Curl', 'hidden': False, 'createdAt': T, 'updatedAt': T, 'lastUsed': T, 'variants': []}]
SET = {'id': 's1', 'weight': 135, 'reps': 8, 'types': [], 'rom': None, 'rpe': None, 'drops': [], 'myo': {'target': None, 'minis': []}, 'force': None}
W1 = {'id': 'w1', 'type': 'weights', 'name': '', 'date': '2026-11-01T14:00:00.000Z', 'endedAt': '2026-11-01T15:00:00.000Z', 'createdAt': T, 'updatedAt': T,
      'entries': [{'id': 'e1', 'kind': 'lift', 'exerciseId': 'bench', 'variantId': 'v-inc', 'subvariantId': None, 'machineId': None, 'note': '',
                   'sets': [SET], 'incline': {'value': 30, 'unit': 'deg'}}]}

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await (await b.new_context(viewport={'width': 390, 'height': 844})).new_page()
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        L = lambda js: pg.evaluate(js)
        async def put(store, recs):
            await L("""(async ([s, recs]) => { const o = indexedDB.open('liftlog'); await new Promise(r => o.onsuccess = r); const d = o.result;
              const t = d.transaction([s], 'readwrite'); recs.forEach(e => t.objectStore(s).put(e)); await new Promise(r => t.oncomplete = r); d.close(); })""" + f"({json.dumps([store, recs])})")
        async def nav(h): await L(f"location.hash = '{h}'"); await pg.wait_for_timeout(250)
        async def toggle_setting():
            await nav('#/settings'); await pg.locator('[data-setting="incline"]').click(); await pg.wait_for_timeout(200)
        async def add(exid, vid):
            await pg.locator('[data-act="add-exercise"]').click(); await pg.wait_for_timeout(100)
            await pg.locator(f'.sheet [data-pick="{exid}"]').click(); await pg.wait_for_timeout(100)
            if vid is not None: await pg.locator(f'.sheet [data-lpick="{vid}"]').first.click(); await pg.wait_for_timeout(150)
            while await pg.locator('.sheet[data-picker] [data-lpick=""]').count():  # v0.12.1: levels with no choice made → none
                await pg.locator('.sheet[data-picker] [data-lpick=""]').first.click(); await pg.wait_for_timeout(150)
        cur = lambda: L("(() => { const L = window.__liftlog; return [...L.S.wo.values()].find(w => !w.endedAt); })()")
        rows = lambda: L("document.querySelectorAll('.entry .incline-row').length")

        await pg.goto(APP); await pg.wait_for_timeout(900)
        check('app is v0.12.1', await L('window.__liftlog.APP_VERSION') == 'v0.12.1')
        check('Incline grade is off by default', await L('window.__liftlog.SETTINGS.incline') is False)
        await put('exercises', EX); await put('workouts', [W1])
        await nav('#/'); await pg.reload(); await pg.wait_for_timeout(900)

        # ---------- model ----------
        m = await L("""(async () => { const M = await import('./js/model.js'); const n = M.normalizeIncline;
          return { a: n({ value: 30, unit: 'deg' }), b: n({ value: '4.3', unit: 'setting' }), c: n({ value: 95, unit: 'deg' }), d: n({ value: 95, unit: 'setting' }),
            e: n({ value: 120, unit: 'setting' }), f: n(null), g: n({ value: -5, unit: 'deg' }), h: n({ value: 30, unit: 'bogus' }), i: n('x'),
            j: M.normalizeEntry({ kind: 'lift', exerciseId: 'x', sets: [] }).incline,
            w: ['Incline', 'Inclined bench', 'Low-incline', 'inclines', 'Decline', 'Recline', 'Flat'].map(M.hasInclineWord) }; })()""")
        check('normalize: 30° kept', m['a'] == {'value': 30, 'unit': 'deg'}, m['a'])
        check('normalize: setting 4.3 → 4.5 (nearest half)', m['b'] == {'value': 4.5, 'unit': 'setting'}, m['b'])
        check('normalize: 95° out of range → value null, unit kept', m['c'] == {'value': None, 'unit': 'deg'}, m['c'])
        check('normalize: setting 95 is fine, 120 is not', m['d'] == {'value': 95, 'unit': 'setting'} and m['e'] == {'value': None, 'unit': 'setting'}, (m['d'], m['e']))
        check('normalize: null / junk / negative', m['f'] is None and m['i'] is None and m['g'] == {'value': None, 'unit': 'deg'}, (m['f'], m['g'], m['i']))
        check('normalize: unknown unit dropped', m['h'] is None, m['h'])
        check('older entries get incline: null', m['j'] is None)
        check('name match: incline/inclined/low-incline/inclines yes; decline/recline/flat no', m['w'] == [True, True, True, True, False, False, False], m['w'])

        # ---------- Settings ----------
        await nav('#/settings')
        txt = await pg.locator('main').inner_text()
        check('Settings → Advanced lists "Incline grade"', 'Incline grade' in txt and await pg.locator('[data-setting="incline"]').count() == 1)

        # ---------- off: nothing shown ----------
        await nav('#/workouts'); await pg.locator('[data-act="start-workout"]').first.click(); await pg.locator('.sheet button', has_text='Weights').first.click(); await pg.wait_for_timeout(300)
        wid = (await cur())['id']
        await add('bench', 'v-inc')
        check('setting off: no incline box on an Incline lift', await rows() == 0)
        check('setting off: nothing pre-filled', (await cur())['entries'][0]['incline'] is None)

        # ---------- on ----------
        await toggle_setting()
        check('setting turns on', await L('window.__liftlog.SETTINGS.incline') is True)
        await nav('#/workout/' + wid)
        check('on: incline box appears on the existing Incline entry (empty)', await rows() == 1 and await pg.input_value('.incline-row [data-field="incline"]') == '')
        await add('bench', 'v-inc')
        w = await cur(); e2 = w['entries'][1]
        check('new Incline entry pre-filled from last time (30°)', e2['incline'] == {'value': 30, 'unit': 'deg'}, e2['incline'])
        box2 = f'[data-entry="{e2["id"]}"] .incline-row'
        check('pre-filled box shows 30 with Degrees selected', await pg.input_value(box2 + ' [data-field="incline"]') == '30'
              and await pg.locator(box2 + ' [data-unit="deg"].on').count() == 1)
        await add('bench', 'v-dec')
        await add('bench', 'v-flat')
        await add('curl', None)
        check('Decline and Flat get no box; "Inclined Curl" does', await rows() == 3, await rows())

        e1 = w['entries'][0]['id']; box1 = f'[data-entry="{e1}"] .incline-row [data-field="incline"]'
        await pg.fill(box1, '95'); await pg.wait_for_timeout(150)
        check('95° refused: marked and not saved', (await cur())['entries'][0]['incline']['value'] is None
              and 'missing' in (await pg.get_attribute(box1, 'class')))
        await pg.fill(box1, '45'); await pg.wait_for_timeout(150)
        check('45° saved', (await cur())['entries'][0]['incline'] == {'value': 45, 'unit': 'deg'}, (await cur())['entries'][0]['incline'])
        check('mark cleared once valid', 'missing' not in (await pg.get_attribute(box1, 'class')))
        await pg.locator(f'[data-entry="{e1}"] [data-unit="setting"]').click(); await pg.wait_for_timeout(200)
        check('switching to Setting # keeps the number', (await cur())['entries'][0]['incline'] == {'value': 45, 'unit': 'setting'})
        await pg.fill(box1, '4.3'); await pg.wait_for_timeout(150)
        check('setting 4.3 saved as 4.5', (await cur())['entries'][0]['incline'] == {'value': 4.5, 'unit': 'setting'})
        await pg.locator(f'[data-entry="{e1}"] [data-unit="deg"]').click(); await pg.wait_for_timeout(200)
        await pg.locator(f'[data-entry="{e1}"] [data-unit="setting"]').click(); await pg.wait_for_timeout(200)
        await pg.fill(box1, '4'); await pg.wait_for_timeout(150)
        hist = await pg.locator(f'[data-entry="{e1}"] .history').inner_text()
        check('Last 3 sessions shows the grade used then (30°)', '30°' in hist, hist)
        # typed value survives a redraw
        await pg.locator(f'[data-entry="{e1}"] [data-act="add-set"]').click(); await pg.wait_for_timeout(150)
        check('grade still shown after the card redraws', await pg.input_value(box1) == '4')
        await pg.screenshot(path=SHOTS + '/workout.png', full_page=True)

        # sets so the entries appear in the summary
        for i, sel in enumerate(await L("[...document.querySelectorAll('.entry')].map(x => x.dataset.entry)")):
            await pg.fill(f'[data-entry="{sel}"] [data-field="weight"] >> nth=0', '100'); await pg.fill(f'[data-entry="{sel}"] [data-field="reps"] >> nth=0', '5')
        await pg.wait_for_timeout(200)
        await pg.locator('[data-act="finish"]').click(); await pg.wait_for_timeout(300)
        if await pg.locator('.sheet button', has_text='Finish').count(): await pg.locator('.sheet button', has_text='Finish').first.click(); await pg.wait_for_timeout(300)
        await nav('#/summary/' + wid)
        chips = await L("[...document.querySelectorAll('.sum-inc')].map(x => x.textContent)")
        check('summary shows "Setting 4" and "30°"', 'Setting 4' in chips and '30°' in chips, chips)
        check('summary: no chip on Decline/Flat, Inclined Curl has none logged', len(chips) == 2, chips)
        await pg.screenshot(path=SHOTS + '/summary.png', full_page=True)

        # ---------- backup round trip ----------
        rt = await L("""(async () => { const B = await import('./js/backup.js'); const L = window.__liftlog;
          const st = { exercises: [...L.S.ex.values()], workouts: [...L.S.wo.values()], activities: [], merges: [], weighins: [], settings: L.SETTINGS, prefs: {}, appVersion: L.APP_VERSION };
          const { files } = B.buildExportFiles(st); const enc = new TextEncoder(); const map = {};
          files.forEach(f => map[f.name] = enc.encode(f.data));
          const back = B.fromZipFiles(map); const ents = back.workouts.flatMap(w => w.entries);
          const ec = files.find(f => f.name === 'entries.csv').data.split('\\n')[0]; const fc = files.find(f => f.name === 'all_sets_flat.csv').data.split('\\n')[0];
          // an older backup without the new columns
          const old = {}; files.forEach(f => { let d = f.data; if (f.name === 'entries.csv') { d = d.split('\\n').map(l => l.split(',').slice(0, 13).join(',')).join('\\n'); } old[f.name] = enc.encode(d); });
          let oldIncl = 'err'; try { oldIncl = B.fromZipFiles(old).workouts.flatMap(w => w.entries).map(e => e.incline); } catch (e) { oldIncl = String(e); }
          return { ec, fc, inc: ents.map(e => [e.id, e.incline]), oldIncl }; })()""")
        check('entries.csv has incline + incline_unit', 'incline,incline_unit' in rt['ec'], rt['ec'])
        check('all_sets_flat.csv has incline + incline_unit', 'incline,incline_unit' in rt['fc'], rt['fc'])
        d = dict((k, v) for k, v in rt['inc'])
        check('backup round trip keeps grades', d.get('e1') == {'value': 30, 'unit': 'deg'} and d.get(e1) == {'value': 4, 'unit': 'setting'}, rt['inc'])
        check('older backup (no incline columns) imports with incline null', isinstance(rt['oldIncl'], list) and all(x is None for x in rt['oldIncl']), rt['oldIncl'])

        # ---------- off again: hidden, kept ----------
        await toggle_setting()
        await nav('#/workout/' + wid)
        check('off again: boxes hidden', await rows() == 0)
        await nav('#/summary/' + wid)
        check('off again: summary chips hidden', await pg.locator('.sum-inc').count() == 0)
        check('off again: grades kept', (await cur() or {}) is not None and await L(f"window.__liftlog.S.wo.get('{wid}').entries[0].incline.value") == 4)

        check('no page errors', not errs, errs)
        await b.close()
    print(f'\n{sum(results)}/{len(results)} passed')

asyncio.run(main())
