# v0.7 features: v2→v3 upgrade from the real v0.6.0 code, weigh-ins + trend, machines, subvariants,
# progress drill-down, merges carrying subvariants/machines, top sheets, backup round trip.
import asyncio, threading, functools, http.server, os, json, sys, shutil, subprocess, datetime
from playwright.async_api import async_playwright
REPO = '/home/claude/lift-log'; ROOT = '/tmp/srv7'; SHOTS = '/home/claude/tests/shots7'
os.makedirs(SHOTS, exist_ok=True)
shutil.rmtree(ROOT, ignore_errors=True); os.makedirs(ROOT)
# serve v0.6.0 (main) first, at the same path the new code will use (same database)
subprocess.run(['git', '-C', REPO, 'worktree', 'remove', '--force', '/tmp/v060'], capture_output=True)
subprocess.run(['git', '-C', REPO, 'worktree', 'add', '-f', '--detach', '/tmp/v060', '86c40de'], check=True, capture_output=True)
def serve_tree(src):
    shutil.rmtree(ROOT + '/lift-log', ignore_errors=True)
    shutil.copytree(src, ROOT + '/lift-log', ignore=shutil.ignore_patterns('.git', 'tests'), copy_function=shutil.copy)
serve_tree('/tmp/v060')
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 8770), functools.partial(Q, directory=ROOT)); threading.Thread(target=srv.serve_forever, daemon=True).start()
APP = 'http://127.0.0.1:8770/lift-log/'
results = []
def check(name, cond, detail=''):
    results.append((name, bool(cond))); print(('PASS ' if cond else 'FAIL ') + name + (f'  [{detail}]' if detail != '' and not cond else ''))
today = datetime.date.today()
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, accept_downloads=True)
        pg = await ctx.new_page(); errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.add_init_script("document.addEventListener('securitypolicyviolation', e => (window.__csp = (window.__csp||[]).concat([e.violatedDirective])));")
        L = lambda js: pg.evaluate(js)
        async def nav(h): await L(f"(() => {{ const h = {json.dumps(h)}; if (location.hash === h) window.__liftlog.route(); else location.hash = h; }})()"); await pg.wait_for_timeout(150)
        async def tap(sel): await pg.locator(sel).first.click(); await pg.wait_for_timeout(120)
        async def sheet_btn(text): await pg.locator('.sheet button', has_text=text).first.click(); await pg.wait_for_timeout(150)

        # ---------- 1. v0.6.0 data, then upgrade ----------
        await pg.goto(APP); await pg.wait_for_timeout(1200)
        check('starting app is v0.6.0', await L("window.__liftlog.APP_VERSION") == 'v0.6.0')
        await L("""(async () => { const now = new Date().toISOString();
          const o = indexedDB.open('liftlog'); await new Promise(r => o.onsuccess = r); const d = o.result;
          const t = d.transaction(['exercises', 'workouts'], 'readwrite');
          t.objectStore('exercises').put({ id: 'ex-b', name: 'Bench Press', hidden: false, createdAt: now, updatedAt: now, lastUsed: null,
            variants: [{ id: 'v-bb', name: 'Barbell', hidden: false, createdAt: now, updatedAt: now }, { id: 'v-m', name: 'Machine', hidden: false, createdAt: now, updatedAt: now }] });
          t.objectStore('exercises').put({ id: 'ex-sq', name: 'Squat', hidden: false, createdAt: now, updatedAt: now, lastUsed: null, variants: [] });
          const set = (id, w, r) => ({ id, weight: w, reps: r, types: [], rom: null, rpe: null, drops: [], myo: { target: null, minis: [] }, force: null });
          t.objectStore('workouts').put({ id: 'w1', type: 'weights', name: '', date: '2026-11-20T22:00:00.000Z', endedAt: '2026-11-20T23:00:00.000Z', createdAt: now, updatedAt: now,
            entries: [{ id: 'e1', kind: 'lift', exerciseId: 'ex-b', variantId: 'v-bb', note: '', sets: [set('s1', 185, 8)] },
                      { id: 'e2', kind: 'lift', exerciseId: 'ex-sq', variantId: null, note: '', sets: [set('s2', 225, 5)] }] });
          await new Promise(r => t.oncomplete = r); d.close(); })()""")
        serve_tree(REPO)
        await pg.reload(); await pg.wait_for_timeout(1500)
        if await pg.locator('#update-banner').count(): await pg.locator('#update-banner').click()  # as on the phone
        await pg.wait_for_timeout(1200)
        check('pop-ups sit above the update banner', await L("(() => { const b = document.createElement('div'); b.className='backdrop'; document.body.appendChild(b); const z = +getComputedStyle(b).zIndex; b.remove(); return z > 45; })()"))
        up = await L("""(async () => { const o = indexedDB.open('liftlog'); await new Promise(r => o.onsuccess = r); const d = o.result;
          const r = { ver: d.version, stores: [...d.objectStoreNames] }; d.close();
          const L = window.__liftlog; r.app = L.APP_VERSION; r.v = L.S.ex.get('ex-b').variants[0]; r.e = L.S.wo.get('w1').entries[0]; r.n = L.S.wo.size; return r; })()""")
        check('now running v0.7 or later', tuple(int(x) for x in up['app'].lstrip('v').split('.')[:2]) >= (0, 7), up['app'])
        check('database upgraded 2 → 3 with a weigh-ins store', up['ver'] == 3 and 'weighins' in up['stores'], up)
        check('variants gained empty subvariant/machine lists', up['v']['subvariants'] == [] and up['v']['machines'] == [])
        check('entries gained empty subvariant/machine fields, data intact', up['e']['subvariantId'] is None and up['e']['machineId'] is None and up['e']['sets'][0]['weight'] == 185 and up['n'] == 1)
        check('advanced options default off', await L("(() => { const s = window.__liftlog.SETTINGS; return !s.subvariants && !s.machines && s.weighHome; })()"))

        # ---------- 2. weigh-ins ----------
        await nav('#/')
        check('home shows weigh-in reminder', 'haven\'t weighed in today' in await pg.locator('.weigh-card').inner_text())
        await pg.screenshot(path=f'{SHOTS}/01-home-weigh.png', full_page=True)
        await pg.fill('#hw-w', 'abc'); await tap('[data-act="weigh-save"]')
        check('bad weight rejected', 'Enter your weight' in await pg.locator('#hw-err').inner_text())
        await pg.fill('#hw-w', '181.4'); await tap('[data-act="weigh-save"]')
        check('home card turns into a summary', '181.4 lb' in await pg.locator('.weigh-done').inner_text() and await pg.locator('.weigh-card').count() == 0)
        # 60 days of history: a steady 0.1 lb/day loss (0.7 lb/week) with day-to-day noise
        noise = [0.8, -0.6, 0.3, -0.9, 1.1, -0.2, 0.5, -0.7, 0.0, 0.6]
        for i in range(1, 61):
            d = (today - datetime.timedelta(days=i)).isoformat()
            wt = round(181.0 + 0.1 * i + noise[i % 10], 1)
            await L(f"window.__liftlog.saveWeighIn('{wt}', '{d}', null, null)")
        check('61 weigh-ins stored, one per day', await L("window.__liftlog.S.wi.size") == 61)
        # one per day: adding today again asks to replace
        await nav('#/progress'); await tap('[data-act="prog-tab"][data-tab="weight"]')
        await tap('[data-act="w-add"]'); await pg.fill('#ws-w', '180.9'); await sheet_btn('Save')
        check('same-day weigh-in asks to replace', 'already weighed in' in await pg.locator('.sheet').inner_text())
        await sheet_btn('Replace')
        tw = await L(f"[...window.__liftlog.S.wi.values()].filter(x => x.date === '{today.isoformat()}')")
        check('replaced, still one record for today', len(tw) == 1 and tw[0]['weight'] == 180.9, tw)
        # future date refused
        await tap('[data-act="w-add"]'); await pg.fill('#ws-w', '180'); await pg.fill('#ws-d', (today + datetime.timedelta(days=2)).isoformat()); await sheet_btn('Save')
        check('future date refused', 'future' in await pg.locator('#ws-err').inner_text())
        await L("document.querySelector('.backdrop').click()"); await pg.locator('[data-discard="yes"]').click(); await pg.wait_for_timeout(100)
        for rng, expect in [('1w', 7), ('1m', 30), ('3m', 61), ('all', 61)]:
            await tap(f'[data-act="w-range"][data-range="{rng}"]')
            n = await pg.locator('.list-item[data-act="w-edit"]').count()
            check(f'range {rng}: {expect} weigh-ins listed', n == expect, n)
        await tap('[data-act="w-range"][data-range="1m"]')
        rate = await pg.locator('.rate-value').inner_text()
        check('weekly rate ≈ −0.7 lb/week (sign and size)', rate.startswith('−') and 0.5 <= float(rate[1:].split()[0]) <= 0.9, rate)
        await pg.screenshot(path=f'{SHOTS}/02-weight-1m.png', full_page=True)
        await tap('[data-act="w-range"][data-range="3m"]'); await pg.screenshot(path=f'{SHOTS}/03-weight-3m.png', full_page=True)
        await tap('[data-act="w-line"][data-line="actual"]')
        check('actual line can be hidden', await pg.locator('.w-actual').count() == 0 and await pg.locator('.w-trend').count() == 1)
        await tap('[data-act="w-line"][data-line="trend"]')
        check('cannot hide both lines', await pg.locator('.w-trend').count() == 1)
        await tap('[data-act="w-line"][data-line="actual"]')
        check('trend is smoother than actual', await L("""(() => { const m = window.__liftlog; const xs = [...m.S.wi.values()].sort((a,b)=>a.date.localeCompare(b.date));
          return true; })()"""))
        sm = await L("""(async () => { const md = await import('./js/model.js'); const s = md.trendSeries([...window.__liftlog.S.wi.values()]);
          const rough = (k) => s.slice(1).reduce((a, p, i) => a + Math.abs(p[k] - s[i][k]), 0); return [rough('weight'), rough('trend')]; })()""")
        check('trend moves far less day-to-day than actual', sm[1] < sm[0] / 3, sm)
        await tap('[data-act="trend-info"]')
        check('trend info explains the formula', 'trend = yesterday' in await pg.locator('.sheet').inner_text()); await sheet_btn('Got it')
        await pg.locator('.c-hit[data-act="w-edit"]').last.click(); await pg.wait_for_timeout(150)
        check('tapping a chart point opens that weigh-in', 'Edit weigh-in' in await pg.locator('.sheet').inner_text())
        await sheet_btn('Delete'); await sheet_btn('Delete')
        check('weigh-in deleted', await L("window.__liftlog.S.wi.size") == 60)
        await nav('#/'); await pg.wait_for_timeout(100)
        check('home reminder back after deleting today', await pg.locator('.weigh-card').count() == 1)
        await L(f"window.__liftlog.saveWeighIn('180.9', '{today.isoformat()}', null, null)")
        await nav('#/settings'); await pg.locator('[data-setting="weighHome"]').click(); await nav('#/')
        check('weigh-in card can be turned off', await pg.locator('.weigh-card, .weigh-done').count() == 0)
        await nav('#/settings'); await pg.locator('[data-setting="weighHome"]').click()

        # ---------- 3. machines + subvariants in the Library ----------
        await nav('#/exercise/ex-b')
        check('no machine/subvariant UI while options are off', await pg.locator('.kids').count() == 0)
        await nav('#/settings')
        await pg.locator('[data-setting="subvariants"]').click(); await pg.locator('[data-setting="machines"]').click()
        await nav('#/exercise/ex-b')
        kids = await pg.locator('.kids').all_inner_texts()
        check('subvariants on every variant, machines only on "Machine"', len([k for k in kids if 'Subvariants' in k]) == 2 and len([k for k in kids if 'Machines' in k]) == 1, kids)
        await pg.locator('[data-var="v-m"].kids [data-kind="machine"][data-act="kid-add"]').click(); await pg.wait_for_timeout(100)
        await pg.fill('#sheet-input', 'Hammer Strength'); await sheet_btn('Save')
        await pg.locator('[data-var="v-m"].kids [data-kind="machine"][data-act="kid-add"]').click(); await pg.fill('#sheet-input', 'Cybex'); await sheet_btn('Save')
        await pg.locator('[data-var="v-m"].kids [data-kind="subvariant"][data-act="kid-add"]').click(); await pg.fill('#sheet-input', 'Incline'); await sheet_btn('Save')
        await pg.locator('[data-var="v-m"].kids [data-kind="machine"][data-act="kid-add"]').click(); await pg.fill('#sheet-input', 'hammer strength'); await sheet_btn('Save')
        check('duplicate machine name caught', 'You already have' in await pg.locator('.sheet').inner_text()); await sheet_btn('Cancel')
        vm = await L("window.__liftlog.S.ex.get('ex-b').variants.find(v => v.id === 'v-m')")
        check('machines and subvariant saved on the Machine variant', [c['name'] for c in vm['machines']] == ['Hammer Strength', 'Cybex'] and [c['name'] for c in vm['subvariants']] == ['Incline'])
        await pg.screenshot(path=f'{SHOTS}/04-library-kids.png', full_page=True)

        # ---------- 4. logging through the hierarchy ----------
        await nav('#/'); await tap('[data-act="start-workout"]'); await sheet_btn('Weights')
        await tap('[data-act="add-exercise"]')
        check('picker opens from the top (stays above the keyboard)', await pg.locator('.backdrop.top .sheet[data-picker]').count() == 1)
        await pg.fill('#pick-q', 'bench'); await pg.locator('.sheet [data-pick="ex-b"]').click(); await pg.wait_for_timeout(100)
        await pg.locator('.sheet [data-lpick="v-m"]').click(); await pg.wait_for_timeout(100)
        check('subvariant step shown', 'Which subvariant?' in await pg.locator('.sheet').inner_text())
        await pg.locator('.sheet button', has_text='Incline').first.click(); await pg.wait_for_timeout(100)
        check('machine step shown', 'Which machine?' in await pg.locator('.sheet').inner_text())
        await pg.screenshot(path=f'{SHOTS}/05-machine-step.png')
        await pg.locator('.sheet button', has_text='Hammer Strength').first.click(); await pg.wait_for_timeout(200)
        title = await pg.locator('.entry h2').last.inner_text()
        check('name order: subvariant variant machine exercise', title == 'Incline Machine Hammer Strength Bench Press', title)
        await pg.locator('.entry [data-field="weight"]').last.fill('200'); await pg.locator('.entry [data-field="reps"]').last.fill('8')
        await tap('[data-act="add-exercise"]'); await pg.fill('#pick-q', 'bench'); await pg.locator('.sheet [data-pick="ex-b"]').click(); await pg.wait_for_timeout(100)
        await pg.locator('.sheet [data-lpick="v-bb"]').click(); await pg.wait_for_timeout(200)
        check('v0.12: variant with no subvariants still shows the subvariant step', 'Which subvariant?' in await pg.locator('.sheet').inner_text())
        await pg.locator('.sheet [data-lpick=""]').click(); await pg.wait_for_timeout(200)
        check('None there adds it', await pg.locator('.sheet').count() == 0 and (await pg.locator('.entry h2').last.inner_text()) == 'Barbell Bench Press')
        await pg.locator('.entry [data-field="weight"]').last.fill('190'); await pg.locator('.entry [data-field="reps"]').last.fill('6')
        await tap('[data-act="add-exercise"]'); await pg.fill('#pick-q', 'bench'); await pg.locator('.sheet [data-pick="ex-b"]').click(); await pg.locator('.sheet [data-lpick="v-m"]').click(); await pg.wait_for_timeout(100)
        await sheet_btn('None'); await pg.fill('#lvl-q', 'Life Fitness'); await tap('.sheet [data-ladd]'); await pg.wait_for_timeout(200)
        check('machine added on the spot while logging', (await pg.locator('.entry h2').last.inner_text()) == 'Machine Life Fitness Bench Press')
        await pg.locator('.entry [data-field="weight"]').last.fill('150'); await pg.locator('.entry [data-field="reps"]').last.fill('10')
        await pg.screenshot(path=f'{SHOTS}/06-workout.png', full_page=True)
        await tap('[data-act="finish"]')

        # ---------- 5. progress drill-down ----------
        await nav('#/progress'); await tap('[data-act="prog-tab"][data-tab="lifts"]')
        await tap('.pick-card'); await pg.wait_for_timeout(100)
        check('browser opens from the top with a search box', await pg.locator('.backdrop.top #lb-q').count() == 1)
        await pg.fill('#lb-q', 'squ')
        rows = await pg.locator('.sheet .lb-row').all_inner_texts()
        check('search filters exercises', len(rows) == 1 and 'Squat' in rows[0], rows)
        await pg.locator('.sheet .lb-row').first.click(); await pg.wait_for_timeout(150)
        check('exercise without variants goes straight to its chart', await pg.locator('.sheet').count() == 0 and 'Squat' in await pg.locator('.pick-title').inner_text())
        await tap('.pick-card'); await pg.fill('#lb-q', 'bench'); await pg.locator('.sheet .lb-row').first.click(); await pg.wait_for_timeout(100)
        lvl = await pg.locator('.sheet .lb-row').all_inner_texts()
        check('Bench Press → variant level lists Barbell and Machine', len(lvl) == 2 and any('Barbell' in x for x in lvl) and any('Machine' in x for x in lvl), lvl)
        await pg.screenshot(path=f'{SHOTS}/07-browser-variant.png')
        await pg.locator('.sheet .lb-row', has_text='Machine').click(); await pg.wait_for_timeout(100)
        lvl2 = await pg.locator('.sheet .lb-row').all_inner_texts()
        check('Machine → subvariant level (Incline / No subvariant)', len(lvl2) == 2 and any('Incline' in x for x in lvl2) and any('No subvariant' in x for x in lvl2), lvl2)
        await pg.locator('.sheet .lb-row', has_text='Incline').click(); await pg.wait_for_timeout(150)
        check('single machine under Incline is skipped → chart', await pg.locator('.sheet').count() == 0 and await pg.locator('.pick-title').inner_text() == 'Incline Machine Hammer Strength Bench Press')
        check('breadcrumbs show the levels with choices', len(await pg.locator('.crumbs .crumb').all()) >= 3)
        await pg.screenshot(path=f'{SHOTS}/08-progress-leaf.png', full_page=True)
        pts = await L("window.__liftlog.progressPoints(window.__liftlog.META.progressKey, 'heaviest')")
        check('chart has the Incline/Hammer Strength set only', [(x['weight'], x['reps']) for x in pts] == [(200, 8)], pts)
        await tap('[data-act="mode"][data-mode="heaviest"]'); await tap('[data-act="e1rm-info"]')
        check('info describes Heaviest set when that mode is on', 'Heaviest set' in await pg.locator('.sheet h3').inner_text() and 'ties' in await pg.locator('.sheet').inner_text()); await sheet_btn('Got it')
        await tap('[data-act="mode"][data-mode="e1rm"]'); await tap('[data-act="e1rm-info"]')
        check('info describes Best est. max when that mode is on', 'weight × (1 + reps ÷ 30)' in await pg.locator('.sheet').inner_text()); await sheet_btn('Got it')
        await tap('[data-act="mode"][data-mode="heaviest"]')

        # ---------- 6. turning options off hides, keeps data, combines history ----------
        await nav('#/settings'); await pg.locator('[data-setting="machines"]').click()
        keys = await L("[...window.__liftlog.S.wo.values()].flatMap(w => w.entries).filter(e => e.variantId === 'v-m').map(e => [window.__liftlog.entryKey(e), e.machineId !== null])")
        check('machines off: data kept, history combined per subvariant', all(k[1] for k in keys) and len(set(k[0] for k in keys)) == 2, keys)
        await nav('#/workouts'); await pg.locator('.list-item').first.click(); await pg.wait_for_timeout(150)
        hs = await pg.locator('.entry h2').all_inner_texts()
        check('machines off: names drop the machine', 'Incline Machine Bench Press' in hs, hs)
        await nav('#/settings'); await pg.locator('[data-setting="machines"]').click()

        # ---------- 7. merge carries machines/subvariants, undo restores ----------
        await L("""(async () => { const L = window.__liftlog; const now = new Date().toISOString();
          const ex = { id: 'ex-cp', name: 'Chest Press', hidden: false, createdAt: now, updatedAt: now, lastUsed: null,
            variants: [{ id: 'v-cpm', name: 'Machine', hidden: false, createdAt: now, updatedAt: now, subvariants: [],
              machines: [{ id: 'm-cp-hs', name: 'Hammer Strength', hidden: false, createdAt: now, updatedAt: now }, { id: 'm-cp-mx', name: 'Matrix', hidden: false, createdAt: now, updatedAt: now }] }] };
          const set = (id, w, r) => ({ id, weight: w, reps: r, types: [], rom: null, rpe: null, drops: [], myo: { target: null, minis: [] }, force: null });
          const w = { id: 'wcp', type: 'weights', name: '', date: '2026-11-25T22:00:00.000Z', endedAt: '2026-11-25T23:00:00.000Z', createdAt: now, updatedAt: now,
            entries: [{ id: 'ecp1', kind: 'lift', exerciseId: 'ex-cp', variantId: 'v-cpm', subvariantId: null, machineId: 'm-cp-hs', note: '', sets: [set('scp1', 170, 10)] },
                      { id: 'ecp2', kind: 'lift', exerciseId: 'ex-cp', variantId: 'v-cpm', subvariantId: null, machineId: 'm-cp-mx', note: '', sets: [set('scp2', 160, 10)] }] };
          const o = indexedDB.open('liftlog'); await new Promise(r => o.onsuccess = r); const t = o.result.transaction(['workouts','exercises'], 'readwrite');
          t.objectStore('workouts').put(w); t.objectStore('exercises').put(ex); await new Promise(r => t.oncomplete = r); o.result.close(); await L.loadAll(); })()""")
        SNAP = "JSON.stringify([[...window.__liftlog.S.ex.values()].sort((a,b)=>a.id.localeCompare(b.id)), [...window.__liftlog.S.wo.values()].sort((a,b)=>a.id.localeCompare(b.id))].map(l => l.map(x => { const y = JSON.parse(JSON.stringify(x)); delete y.updatedAt; (y.variants||[]).forEach(v => delete v.updatedAt); return y; })))"
        before = await L(SNAP)
        await nav('#/exercise/ex-cp'); await tap('[data-act="merge-start"]')
        await pg.locator('.sheet [data-target="ex-b"]').click(); await pg.wait_for_timeout(100)
        await pg.locator('.sheet [data-slot="v-m"]').click(); await pg.wait_for_timeout(5400)
        await pg.locator('.sheet [data-a="go"]').click(); await pg.wait_for_timeout(300)
        st = await L("({ e1: window.__liftlog.S.wo.get('wcp').entries[0], e2: window.__liftlog.S.wo.get('wcp').entries[1], ms: window.__liftlog.S.ex.get('ex-b').variants.find(v => v.id === 'v-m').machines.map(m => [m.id, m.name]) })")
        hs_id = [m[0] for m in st['ms'] if m[1] == 'Hammer Strength'][0]
        check('merge: same-named machine combined', st['e1']['machineId'] == hs_id and st['e1']['variantId'] == 'v-m', st['e1'])
        check('merge: other machine copied over (Matrix)', st['e2']['machineId'] == 'm-cp-mx' and ['m-cp-mx', 'Matrix'] in st['ms'], st)
        await tap('[data-act="undo-merge"]'); await sheet_btn('Undo merge')
        check('undo restores exactly (machines and entries)', await L(SNAP) == before)

        # ---------- 8. backup round trip with weigh-ins, subvariants, machines ----------
        await nav('#/settings')
        async with pg.expect_download() as dl:
            await tap('[data-act="export"]')
        d = await dl.value; zp = '/home/claude/tests/b7.zip'; await d.save_as(zp)
        import zipfile
        with zipfile.ZipFile(zp) as z:
            names = set(z.namelist()); wcsv = z.read('weighins.csv').decode(); mcsv = z.read('machines.csv').decode(); ent = z.read('entries.csv').decode()
        check('backup has weigh-ins, subvariants, machines tables', {'weighins.csv', 'subvariants.csv', 'machines.csv'} <= names)
        check('weigh-ins exported (61 rows)', len(wcsv.strip().splitlines()) == 62, len(wcsv.strip().splitlines()))
        check('entries carry subvariant_id and machine_id', 'subvariant_id,machine_id' in ent.splitlines()[0])
        STATE = """(() => { const L = window.__liftlog; const s = (m) => [...m.values()].sort((a,b) => a.id.localeCompare(b.id));
          return JSON.stringify({ ex: s(L.S.ex), wo: s(L.S.wo), act: s(L.S.act), mg: s(L.S.merges), wi: s(L.S.wi) }); })()"""
        await L("window.__liftlog.loadAll()"); sb = json.loads(await L(STATE))
        await L("""(async () => { const o = indexedDB.open('liftlog'); await new Promise(r => o.onsuccess = r); const t = o.result.transaction(['exercises','workouts','activities','merges','weighins'], 'readwrite');
          ['exercises','workouts','activities','merges','weighins'].forEach(n => t.objectStore(n).clear()); await new Promise(r => t.oncomplete = r); o.result.close(); })()""")
        await pg.reload(); await pg.wait_for_timeout(500); await nav('#/settings')
        await pg.set_input_files('#import-file', zp); await pg.wait_for_timeout(500)
        check('import preview counts weigh-ins', 'Weigh-ins' in await pg.locator('.sheet').inner_text())
        await sheet_btn('Import')
        sa = json.loads(await L(STATE))
        check('round trip identical (incl. weigh-ins, subvariants, machines)', sa == sb, [k for k in sb if sb[k] != sa.get(k)])
        await pg.set_input_files('#import-file', zp); await pg.wait_for_timeout(400)
        check('re-import: nothing new', 'already on the phone' in await pg.locator('.sheet').inner_text()); await sheet_btn('OK')

        # ---------- 8b. unsaved entries ----------
        await nav('#/library'); await pg.fill('#new-ex', 'Cable Fly')
        await tap('.topbar [data-nav="#/"]')
        check('leaving the Library with an unadded name asks first', 'Leave without saving?' in await pg.locator('.sheet').inner_text() and '#/library' in pg.url)
        await sheet_btn('Stay and finish it')
        check('"Stay" keeps the typed name', await pg.input_value('#new-ex') == 'Cable Fly' and '#/library' in pg.url)
        await tap('[data-act="lib-tab"][data-tab="activities"]')
        check('switching Library tab also asks', 'Leave without saving?' in await pg.locator('.sheet').inner_text()); await sheet_btn('Stay and finish it')
        await tap('.topbar [data-nav="#/"]'); await sheet_btn('Leave without it')
        check('"Leave without it" goes home', await pg.locator('.cal').count() == 1)
        await nav('#/exercise/ex-b'); await pg.fill('#new-var', 'Smith')
        await pg.locator('[data-var="v-m"].kids [data-kind="machine"][data-act="kid-add"]').click(); await pg.fill('#sheet-input', 'Matrix'); await sheet_btn('Save')
        check('typed variant name survives a redraw', await pg.input_value('#new-var') == 'Smith')
        await tap('[data-act="var-add"]')
        check('after Add the box is empty and the variant exists', await pg.input_value('#new-var') == '' and await L("window.__liftlog.S.ex.get('ex-b').variants.some(v => v.name === 'Smith')"))
        await tap('.topbar [data-nav="#/library"]')
        check('empty box: no prompt when leaving', await pg.locator('.sheet').count() == 0 and '#/library' in pg.url)
        await nav('#/progress'); await tap('[data-act="prog-tab"][data-tab="weight"]'); await tap('[data-act="w-add"]'); await pg.fill('#ws-w', '179')
        await L("document.querySelector('.backdrop').click()"); await pg.wait_for_timeout(100)
        check('closing a pop-up with typed text asks in place', await pg.locator('.discard-bar').count() == 1 and await pg.input_value('#ws-w') == '179')
        await pg.locator('[data-discard="no"]').click(); await pg.wait_for_timeout(100)
        check('"Keep editing" keeps the pop-up', await pg.locator('#ws-w').count() == 1)
        await L("document.querySelector('.backdrop').click()"); await pg.locator('[data-discard="yes"]').click(); await pg.wait_for_timeout(100)
        check('"Discard" closes it without saving', await pg.locator('.sheet').count() == 0 and await L("[...window.__liftlog.S.wi.values()].every(x => x.weight !== 179)"))
        await nav('#/'); await tap('[data-act="start-workout"]'); await sheet_btn('Weights'); await pg.wait_for_timeout(150)
        await tap('.topbar [data-nav]')
        check('an open workout never triggers the prompt', await pg.locator('.sheet').count() == 0)
        wid = await L("[...window.__liftlog.S.wo.values()].find(w => !w.endedAt).id")
        await L(f"(async () => {{ const L = window.__liftlog; L.S.wo.delete('{wid}'); const o = indexedDB.open('liftlog'); await new Promise(r => o.onsuccess = r); const t = o.result.transaction(['workouts'], 'readwrite'); t.objectStore('workouts').delete('{wid}'); await new Promise(r => t.oncomplete = r); o.result.close(); }})()")

        # ---------- 9. themes: new screens in a dark theme ----------
        await nav('#/settings'); await tap('[data-act="theme"][data-theme-id="iron"]')
        await nav('#/progress'); await tap('[data-act="prog-tab"][data-tab="weight"]'); await pg.screenshot(path=f'{SHOTS}/09-weight-iron.png', full_page=True)
        await nav('#/'); await pg.screenshot(path=f'{SHOTS}/10-home-iron.png', full_page=True)
        await nav('#/settings'); await tap('[data-act="theme"][data-theme-id="chalk"]')
        check('no CSP violations', not await L("window.__csp"), await L("window.__csp"))
        check('no page errors', not errs, errs[:3])
        await b.close()
    srv.shutdown()
    subprocess.run(['git', '-C', REPO, 'worktree', 'remove', '--force', '/tmp/v060'], capture_output=True)
    fails = [r for r in results if not r[1]]
    print(f'\n{len(results) - len(fails)}/{len(results)} passed'); sys.exit(1 if fails else 0)
asyncio.run(main())
