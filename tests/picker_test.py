# v0.7.3: adding an exercise walks search → variant → subvariant → machine, under every combination
# of the Variants / Subvariants / Machines settings. Also: Back goes up one level, search at each level,
# adding at each level, hidden options, and changing an entry's exercise/variant after it was added.
import asyncio, functools, http.server, threading, shutil, os, json, itertools
from playwright.async_api import async_playwright
SRC = '/home/claude/lift-log'; ROOT = '/tmp/srvp'
shutil.rmtree(ROOT, ignore_errors=True); os.makedirs(ROOT)
shutil.copytree(SRC, ROOT + '/lift-log', ignore=shutil.ignore_patterns('.git', 'tests'), copy_function=shutil.copy)
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 8773), functools.partial(Q, directory=ROOT)); threading.Thread(target=srv.serve_forever, daemon=True).start()
APP = 'http://127.0.0.1:8773/lift-log/'
results = []
def check(name, cond, detail=''):
    results.append(bool(cond)); print(('PASS ' if cond else 'FAIL ') + name + (f'  [{detail}]' if not cond else ''))

def kid(i, n, hidden=False): return {'id': i, 'name': n, 'hidden': hidden, 'createdAt': 'x', 'updatedAt': 'x'}
def var(i, n, subs=(), machs=(), hidden=False): return {**kid(i, n, hidden), 'subvariants': list(subs), 'machines': list(machs)}
def ex(i, n, vs): return {'id': i, 'name': n, 'hidden': False, 'createdAt': 'x', 'updatedAt': 'x', 'lastUsed': None, 'variants': vs}
LIB = [
    ex('ex-b', 'Bench Press', [var('v-bb', 'Barbell', [kid('s-cg', 'Close-Grip')]), var('v-db', 'Dumbbell'),
                               var('v-m', 'Machine', [kid('s-inc', 'Incline')], [kid('m-hs', 'Hammer Strength'), kid('m-cy', 'Cybex', True)]),
                               var('v-old', 'Smith', hidden=True)]),
    ex('ex-sq', 'Squat', []),
    ex('ex-c', 'Curl', [var('v-cab', 'Cable')]),
    ex('ex-p', 'Pull-up', [var('v-am', 'Assisted Machine')]),
]
LIBD = {e['id']: e for e in LIB}

def expected(settings, exid, vid):
    """Levels the picker should show for this exercise when the variant `vid` (or None) is picked."""
    v_on, s_on, m_on = settings
    e = LIBD[exid]
    if not v_on: return []
    vis = [v for v in e['variants'] if not v['hidden']]
    # v0.12.1: the variant level shows even with no variants (to add one on the spot)
    out = ['variant']
    v = next((x for x in vis if x['id'] == vid), None)
    if v and s_on: out.append('subvariant')  # v0.12: shown even with none yet, to add one on the spot
    if v and m_on and 'machine' in v['name'].lower().split(): out.append('machine')
    return out

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await (await b.new_context(viewport={'width': 390, 'height': 844})).new_page()
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        L = lambda js: pg.evaluate(js)
        await pg.goto(APP); await pg.wait_for_timeout(1000)
        await L("""(async (lib) => { const o = indexedDB.open('liftlog'); await new Promise(r => o.onsuccess = r); const d = o.result;
          const t = d.transaction(['exercises'], 'readwrite'); lib.forEach(e => t.objectStore('exercises').put(e)); await new Promise(r => t.oncomplete = r); d.close(); })""" .replace('(async (lib)', '(async (lib)') + f"({json.dumps(LIB)})")
        await pg.reload(); await pg.wait_for_timeout(1000)
        check('app is v0.12.1', await L('window.__liftlog.APP_VERSION') == 'v0.12.1')
        await L("location.hash = '#/'"); await pg.wait_for_timeout(200)
        await pg.locator('[data-act="start-workout"]').click(); await pg.locator('.sheet button', has_text='Weights').first.click(); await pg.wait_for_timeout(300)
        step = lambda: L("(() => { const s = document.querySelector('.sheet[data-picker]'); return s ? (s.dataset.step || 'search') : null; })()")
        last_title = lambda: pg.locator('.entry h2').last.inner_text()
        async def open_and_pick(exid):
            await pg.locator('[data-act="add-exercise"]').click(); await pg.wait_for_timeout(80)
            await pg.locator(f'.sheet [data-pick="{exid}"]').click(); await pg.wait_for_timeout(80)
        async def lpick(i): await pg.locator(f'.sheet [data-lpick="{i}"]').first.click(); await pg.wait_for_timeout(80)

        # ---------- 1. every settings combination × every exercise × every visible variant (+ none) ----------
        for combo in itertools.product([True, False], repeat=3):
            await L(f"Object.assign(window.__liftlog.SETTINGS, {{ variant: {str(combo[0]).lower()}, subvariants: {str(combo[1]).lower()}, machines: {str(combo[2]).lower()} }})")
            tag = 'V%s S%s M%s' % tuple('on' if c else 'off' for c in combo)
            bad = []
            for e in LIB:
                choices = [v['id'] for v in e['variants'] if not v['hidden']] + [None]
                for vid in choices:
                    exp = expected(combo, e['id'], vid)
                    if vid is not None and 'variant' not in exp: continue  # can't pick a variant that isn't offered
                    n0 = await pg.locator('.entry').count()
                    await open_and_pick(e['id'])
                    seen = []
                    while True:
                        s = await step()
                        if s is None: break
                        seen.append(s)
                        if len(seen) > 5: break
                        if s == 'variant': await lpick(vid or '')
                        else: await lpick('')  # none / not specified
                    if seen != exp or await pg.locator('.entry').count() != n0 + 1: bad.append((e['name'], vid, seen, exp))
            check(f'{tag}: levels shown match the rules for every exercise and variant', not bad, bad[:3])

        # ---------- 2. full path with everything on, Back goes up one level ----------
        await L("Object.assign(window.__liftlog.SETTINGS, { variant: true, subvariants: true, machines: true })")
        await pg.locator('[data-act="add-exercise"]').click(); await pg.fill('#pick-q', 'ben'); await pg.wait_for_timeout(80)
        await pg.locator('.sheet [data-pick="ex-b"]').click(); await pg.wait_for_timeout(80)
        names = await pg.locator('#lvl-list [data-lpick]').all_inner_texts()
        check('variant level lists visible variants + "No variant" (hidden Smith left out)', names == ['Barbell', 'Dumbbell', 'Machine', 'No variant'], names)
        await lpick('v-m'); check('Machine → subvariant level', await step() == 'subvariant')
        await lpick('s-inc'); check('Incline → machine level', await step() == 'machine')
        h3 = await pg.locator('.sheet h3').inner_text(); check('machine level title shows the path so far', h3 == 'Incline Machine Bench Press', h3)
        names = await pg.locator('#lvl-list [data-lpick]').all_inner_texts()
        check('machine level hides hidden Cybex', names == ['Hammer Strength', 'Not specified'], names)
        await pg.locator('.sheet [data-back]').click(); await pg.wait_for_timeout(80)
        check('Back from machine → subvariant level (not the search)', await step() == 'subvariant')
        await pg.locator('.sheet [data-back]').click(); await pg.wait_for_timeout(80)
        check('Back from subvariant → variant level', await step() == 'variant')
        await pg.locator('.sheet [data-back]').click(); await pg.wait_for_timeout(80)
        check('Back from variant → search, with "ben" still typed', await step() == 'search' and await pg.input_value('#pick-q') == 'ben')
        await pg.locator('.sheet [data-pick="ex-b"]').click(); await lpick('v-m'); await lpick(''); await lpick('m-hs')
        check('Machine → None → Hammer Strength', await last_title() == 'Machine Hammer Strength Bench Press', await last_title())
        # Back skips levels that were never shown
        await open_and_pick('ex-b'); await lpick('v-db')
        check('v0.12: Dumbbell (no subvariants yet) → subvariant level, to add one on the spot', await step() == 'subvariant')
        await lpick('')
        check('None there adds Dumbbell Bench Press', await step() is None and await last_title() == 'Dumbbell Bench Press')
        await open_and_pick('ex-p'); await lpick('v-am')
        check('Assisted Machine (no subvariants yet) → subvariant level first', await step() == 'subvariant')
        await lpick('')
        check('None → machine level', await step() == 'machine')
        await pg.locator('.sheet [data-back]').click(); await pg.wait_for_timeout(80)
        check('Back from there → subvariant level', await step() == 'subvariant')
        await pg.locator('.sheet [data-back]').click(); await pg.wait_for_timeout(80)
        check('Back again → variant level', await step() == 'variant')
        await pg.locator('.backdrop').click(position={'x': 5, 'y': 830}); await pg.wait_for_timeout(100)
        # add a subvariant on the spot to a variant that had none
        await open_and_pick('ex-b'); await lpick('v-db')
        await pg.fill('#lvl-q', 'Neutral-Grip'); await pg.wait_for_timeout(60)
        await pg.locator('.sheet [data-ladd]').click(); await pg.wait_for_timeout(200)
        check('new subvariant added on the spot and logged', await step() is None and await last_title() == 'Neutral-Grip Dumbbell Bench Press', await last_title())
        check('…and saved in the library under Dumbbell', 'Neutral-Grip' in await L("window.__liftlog.S.ex.get('ex-b').variants.find(v => v.id === 'v-db').subvariants.map(s => s.name)"))

        # ---------- 3. search and add at a level ----------
        await open_and_pick('ex-b')
        await pg.fill('#lvl-q', 'dumb'); await pg.wait_for_timeout(60)
        names = await pg.locator('#lvl-list [data-lpick]').all_inner_texts()
        check('typing filters the variants', names == ['Dumbbell'], names)
        await pg.fill('#lvl-q', 'Cable'); await pg.wait_for_timeout(60)
        check('no match → "+ Add" button', await pg.locator('.sheet [data-ladd]').count() == 1)
        await pg.press('#lvl-q', 'Enter'); await pg.wait_for_timeout(200)
        check('v0.12: a just-added variant goes to the subvariant level', await step() == 'subvariant'); await lpick('')
        vs = await L("window.__liftlog.S.ex.get('ex-b').variants.map(v => v.name)")
        check('Enter adds the new variant and logs it', 'Cable' in vs and await last_title() == 'Cable Bench Press', (vs, await last_title()))
        await open_and_pick('ex-b'); await pg.fill('#lvl-q', 'barbell'); await pg.press('#lvl-q', 'Enter'); await pg.wait_for_timeout(100)
        check('Enter on an exact match picks it (no duplicate)', await step() == 'subvariant' and len(await L("window.__liftlog.S.ex.get('ex-b').variants")) == 5)
        await pg.fill('#lvl-q', 'Wide'); await pg.locator('.sheet [data-ladd]').click(); await pg.wait_for_timeout(200)
        check('subvariant added on the spot', await last_title() == 'Wide Barbell Bench Press', await last_title())
        await open_and_pick('ex-b'); await pg.fill('#lvl-q', 'smith'); await pg.wait_for_timeout(60)
        check('typing a hidden variant offers to unhide it', await pg.locator('.sheet .hidden-pick').count() == 1)
        await pg.locator('.sheet .hidden-pick').click(); await pg.wait_for_timeout(200)
        await lpick('')
        check('unhidden and logged', await last_title() == 'Smith Bench Press' and not await L("window.__liftlog.S.ex.get('ex-b').variants.find(v => v.id === 'v-old').hidden"))
        await open_and_pick('ex-b'); await pg.fill('#lvl-q', 'dumbells'); await pg.wait_for_timeout(60)
        await pg.locator('.sheet [data-ladd]').click(); await pg.wait_for_timeout(200)
        txt = await pg.locator('.sheet').inner_text()
        check('near-duplicate name asks "Did you mean…?"', 'Did you mean' in txt, txt[:100])
        await pg.locator('.sheet button', has_text='Cancel').click(); await pg.wait_for_timeout(200)
        check('Cancel returns to the same level with the text kept', await step() == 'variant' and await pg.input_value('#lvl-q') == 'dumbells' and 'Bench Press' in await pg.locator('.sheet h3').inner_text())
        await pg.fill('#lvl-q', 'dumbells'); await pg.locator('.sheet [data-ladd]').click(); await pg.wait_for_timeout(200)
        await pg.locator('.sheet button', has_text='Use “Dumbbell”').click(); await pg.wait_for_timeout(200)
        await lpick('')
        check('"Use Dumbbell" logs the existing variant', await last_title() == 'Dumbbell Bench Press', await last_title())

        # ---------- 4. new exercise ----------
        await pg.locator('[data-act="add-exercise"]').click(); await pg.fill('#pick-q', 'Lat Pulldown'); await pg.locator('.sheet [data-create]').click(); await pg.wait_for_timeout(200)
        check('new exercise → variant level with a "No variant" choice', await step() == 'variant' and 'Added to your library' in await pg.locator('.sheet').inner_text())
        await pg.fill('#lvl-q', 'Cable Machine'); await pg.press('#lvl-q', 'Enter'); await pg.wait_for_timeout(200)
        check('new machine variant → subvariant level, then machine level', await step() == 'subvariant')
        await lpick(''); check('…machine level', await step() == 'machine')
        await pg.fill('#lvl-q', 'Precor'); await pg.press('#lvl-q', 'Enter'); await pg.wait_for_timeout(200)
        check('whole new path built while logging', await last_title() == 'Cable Machine Precor Lat Pulldown', await last_title())

        # ---------- 5. change an entry after adding it ----------
        await open_and_pick('ex-sq')
        check('v0.12.1: Squat (no variants) → variant level', await step() == 'variant'); await lpick('')
        await pg.locator('.entry [data-field="weight"]').last.fill('225'); await pg.locator('.entry [data-field="reps"]').last.fill('5'); await pg.wait_for_timeout(300)
        await pg.locator('.entry [data-act="entry-menu"]').last.click(); await pg.wait_for_timeout(80)
        check('entry menu has "Change exercise or variant"', await pg.locator('.sheet [data-a="change"]').count() == 1)
        await pg.locator('.sheet [data-a="change"]').click(); await pg.wait_for_timeout(100)
        check('opens at the variant level even for an exercise with no variants', await step() == 'variant' and await pg.locator('.sheet h3').inner_text() == 'Squat')
        await pg.fill('#lvl-q', 'High Bar'); await pg.press('#lvl-q', 'Enter'); await pg.wait_for_timeout(250)
        await lpick(''); await pg.wait_for_timeout(200)
        w = await L("(() => { const w = [...window.__liftlog.S.wo.values()].find(w => !w.endedAt); return w.entries[w.entries.length - 1]; })()")
        n = await pg.locator('.entry').count()
        check('entry changed in place, sets kept', await last_title() == 'High Bar Squat' and w['sets'][0]['weight'] == 225 and w['sets'][0]['reps'] == 5, (await last_title(), w['sets'][0]))
        await pg.locator('.entry [data-act="entry-menu"]').last.click(); await pg.locator('.sheet [data-a="change"]').click(); await pg.wait_for_timeout(100)
        await pg.locator('.sheet [data-back]').click(); await pg.wait_for_timeout(80)
        check('Back → exercise search titled "Change exercise"', await step() == 'search' and await pg.locator('.sheet h3').inner_text() == 'Change exercise')
        await pg.locator('.sheet [data-pick="ex-c"]').click(); await lpick('v-cab'); await lpick(''); await pg.wait_for_timeout(250)
        check('changed to a different exercise; no extra entry', await last_title() == 'Cable Curl' and await pg.locator('.entry').count() == n)
        # switched-off levels are kept when changing
        await open_and_pick('ex-b'); await lpick('v-m'); await lpick('s-inc'); await lpick('m-hs')
        await L("Object.assign(window.__liftlog.SETTINGS, { subvariants: false, machines: false })")
        await pg.locator('.entry [data-act="entry-menu"]').last.click(); await pg.locator('.sheet [data-a="change"]').click(); await lpick('v-m'); await pg.wait_for_timeout(250)
        e = await L("(() => { const w = [...window.__liftlog.S.wo.values()].find(w => !w.endedAt); return w.entries[w.entries.length - 1]; })()")
        check('same variant with Subvariants/Machines off keeps the hidden subvariant + machine', e['subvariantId'] == 's-inc' and e['machineId'] == 'm-hs', e)
        await L("Object.assign(window.__liftlog.SETTINGS, { variant: false })")
        await pg.locator('.entry [data-act="entry-menu"]').last.click(); await pg.wait_for_timeout(80)
        lbl = await pg.locator('.sheet [data-a="change"]').inner_text(); check('menu says "Change exercise" when Variants are off', lbl == 'Change exercise', lbl)
        await pg.locator('.sheet [data-a="change"]').click(); await pg.wait_for_timeout(80)
        check('Variants off: opens on the search', await step() == 'search')
        await pg.locator('.sheet [data-pick="ex-b"]').click(); await pg.wait_for_timeout(250)
        e = await L("(() => { const w = [...window.__liftlog.S.wo.values()].find(w => !w.endedAt); return w.entries[w.entries.length - 1]; })()")
        check('same exercise with Variants off keeps everything logged', e['variantId'] == 'v-m' and e['subvariantId'] == 's-inc' and e['machineId'] == 'm-hs', e)
        await L("Object.assign(window.__liftlog.SETTINGS, { variant: true })")

        # ---------- 6. cardio unaffected ----------
        await pg.locator('[data-act="add-cardio"]').click(); await pg.fill('#pick-q', 'Row'); await pg.locator('.sheet [data-create]').click(); await pg.wait_for_timeout(200)
        check('cardio picker still adds straight away', await step() is None and 'Row' in await last_title())
        await pg.screenshot(path='/tmp/picker-final.png', full_page=True)
        check('no page errors', not errs, errs)
        await b.close()
asyncio.run(main())
print(f'{sum(results)}/{len(results)} passed')
