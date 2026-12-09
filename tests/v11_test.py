# v0.11.0: release notes and the update banner (See the release notes / Dismiss).
# v0.11.1: Settings has a Release notes button that opens the full list on its own screen.
import asyncio, functools, http.server, threading, shutil, os, json
from playwright.async_api import async_playwright
SRC = '/home/claude/lift-log'; ROOT = '/tmp/srv11'; SHOTS = '/home/claude/tests/shots11'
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
EX = [{'id': 'bench', 'name': 'Bench Press', 'hidden': False, 'createdAt': T, 'updatedAt': T, 'lastUsed': T, 'variants': []}]

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await (await b.new_context(viewport={'width': 390, 'height': 844})).new_page()
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        L = lambda js: pg.evaluate(js)
        async def put(store, recs):
            await L("""(async ([s, recs]) => { const o = indexedDB.open('liftlog'); await new Promise(r => o.onsuccess = r); const d = o.result;
              const t = d.transaction([s], 'readwrite'); recs.forEach(e => t.objectStore(s).put(e)); await new Promise(r => t.oncomplete = r); d.close(); })""" + f"({json.dumps([store, recs])})")
        async def nav(h): await L(f"location.hash = '{h}'"); await pg.wait_for_timeout(250)
        async def set_last(v):  # what the phone was running before
            await L(f"(async () => {{ window.__liftlog.META.lastVersion = {json.dumps(v)}; await window.__liftlog.saveMeta(); }})()")
        async def reload(): await pg.reload(); await pg.wait_for_timeout(900)
        banner = lambda: pg.locator('#update-banner').count()
        sheet_text = lambda: L("(document.querySelector('.sheet') || {}).innerText || ''")
        heads = lambda sel: L(f"[...document.querySelectorAll('{sel} .rn-head b')].map(x => x.textContent)")

        await pg.goto(APP); await pg.wait_for_timeout(900)
        check('app is v0.12.1', await L('window.__liftlog.APP_VERSION') == 'v0.12.1')
        cv = await L("(() => { const c = window.__liftlog.cmpVer; return [c('v0.10.0','v0.9.2') > 0, c('v0.7.3','v0.7.10') < 0, c('v0.11.0','v0.11.0') === 0]; })()")
        check('versions compare as numbers (v0.10 > v0.9, v0.7.3 < v0.7.10)', all(cv), cv)
        notes = await L('window.__liftlog.RELEASE_NOTES.map(n => n.v)')
        check('release notes are newest first and start at this version', notes[0] == 'v0.12.1' and notes == sorted(notes, key=lambda v: [int(x) for x in v[1:].split('.')], reverse=True), notes)

        # ---------- brand-new user ----------
        check('new user: no update banner', await banner() == 0)
        check('new user: current version remembered', await L('window.__liftlog.META.lastVersion') == 'v0.12.1')

        # ---------- Settings → Release notes ----------
        await nav('#/settings')
        check('Settings: no open list of notes any more', await pg.locator('main .notes-card').count() == 0)
        btn = pg.locator('#release-notes')
        check('Settings: a Release notes button near the bottom (above the version line)', await btn.count() == 1
              and await L("document.getElementById('release-notes').nextElementSibling.tagName") == 'P', await btn.count())
        check('button says Release notes and the latest version', 'Release notes' in await btn.inner_text() and 'v0.12.1' in await btn.inner_text())
        await pg.screenshot(path=SHOTS + '/settings_button.png')
        await btn.click(); await pg.wait_for_timeout(300)
        check('button opens the Release notes screen', await L('location.hash') == '#/notes' and await L("document.querySelector('.topbar h1').textContent") == 'Release notes')
        check('…opened at the top', await L('window.scrollY') == 0)
        hs = await heads('.notes-card')
        check('every version listed, v0.12.1 to v0.5.3', hs == notes, hs)
        await pg.screenshot(path=SHOTS + '/notes_page.png')
        txt = (await pg.locator('.notes-card').inner_text()).lower()
        check('notes mention incline, summary, cardio, weigh-ins', all(k in txt for k in ['incline', 'summary', 'cardio', 'weigh-in']))
        check('hidden unlock not mentioned before it is earned', 'plaque' not in txt and '1,000,000' not in txt)
        await pg.locator('.topbar [data-nav]').click(); await pg.wait_for_timeout(250)
        check('‹ Settings goes back to Settings', await L('location.hash') == '#/settings')

        # ---------- existing user, first time on a version with notes (came from v0.10.0) ----------
        await put('exercises', EX); await set_last(None); await reload()
        check('existing user: banner appears', await banner() == 1)
        btxt = await pg.locator('#update-banner').inner_text()
        check('banner has "See the release notes" and "Dismiss"', 'See the release notes' in btxt and 'Dismiss' in btxt, btxt)
        order = await L("[...document.querySelectorAll('#update-banner [data-ub]')].map(b => b.dataset.ub)")
        check('v0.12.1: Dismiss is the top button', order == ['dismiss', 'notes'], order)
        bg = await L("(() => { const g = (s) => getComputedStyle(document.querySelector(s)).backgroundColor; return [g('#update-banner [data-ub=dismiss]'), g('#update-banner [data-ub=notes]')]; })()")
        check('v0.12.1: Dismiss highlighted, release notes button not', bg[0] not in ('rgba(0, 0, 0, 0)', 'transparent') and bg[1] in ('rgba(0, 0, 0, 0)', 'transparent'), bg)
        await pg.screenshot(path=SHOTS + '/banner.png')
        await pg.locator('[data-ub="notes"]').click(); await pg.wait_for_timeout(300)
        check('banner closes', await banner() == 0)
        hs = await heads('.sheet')
        check('notes shown only for what is new since v0.10.0 (v0.12.1, v0.12.0, v0.11.1, v0.11.0)', hs == ['v0.12.1', 'v0.12.0', 'v0.11.1', 'v0.11.0'], hs)
        st = await sheet_text()
        check('sheet offers "See all release notes" and "Dismiss"', 'See all release notes' in st and 'Dismiss' in st)
        wn = await L("[...document.querySelectorAll('.sheet [data-wn]')].map(b => [b.dataset.wn, b.classList.contains('primary')])")
        check('v0.12.1: What\'s new sheet: Dismiss first and highlighted, See all plain', wn == [['dismiss', True], ['all', False]], wn)
        await pg.screenshot(path=SHOTS + '/whats_new.png')
        await pg.locator('[data-wn="all"]').click(); await pg.wait_for_timeout(400)
        check('See all release notes opens the Release notes screen', await L('location.hash') == '#/notes' and len(await heads('.notes-card')) == len(notes))
        await reload()
        check('after that, no banner on the next launch', await banner() == 0)

        # ---------- several versions behind, Dismiss ----------
        await nav('#/'); await set_last('v0.7.3'); await reload()
        check('v0.7.3 → banner', await banner() == 1)
        await pg.locator('[data-ub="dismiss"]').click(); await pg.wait_for_timeout(200)
        check('Dismiss closes the banner, no notes', await banner() == 0 and await sheet_text() == '')
        check('version remembered', await L('window.__liftlog.META.lastVersion') == 'v0.12.1')
        await set_last('v0.7.3'); await reload()
        await pg.locator('[data-ub="notes"]').click(); await pg.wait_for_timeout(300)
        hs = await heads('.sheet')
        check('notes since v0.7.3: v0.12.1 … v0.8.0, not v0.7.3', hs == ['v0.12.1', 'v0.12.0', 'v0.11.1', 'v0.11.0', 'v0.10.0', 'v0.9.2', 'v0.8.1', 'v0.8.0'], hs)
        await pg.locator('[data-wn="dismiss"]').click(); await pg.wait_for_timeout(200)
        check('Dismiss closes the notes and stays put', await sheet_text() == '' and await L('location.hash') == '#/')

        # ---------- update arrives while the app is open (old copy's banner reloads) ----------
        await nav('#/workouts')
        await set_last('v0.9.2')
        await L('window.__liftlog.showUpdateBanner()'); await pg.wait_for_timeout(100)
        async with pg.expect_navigation(): await pg.locator('[data-ub="notes"]').click()
        await pg.wait_for_timeout(1000)
        hs = await heads('.sheet')
        check('"See the release notes" reloads, then shows notes since v0.9.2', hs == ['v0.12.1', 'v0.12.0', 'v0.11.1', 'v0.11.0', 'v0.10.0'], hs)
        check('…on the same screen as before', (await L('location.hash')) == '#/workouts')
        check('…and no extra banner', await banner() == 0)
        await pg.locator('[data-wn="dismiss"]').click()
        await set_last('v0.9.2')
        await L('window.__liftlog.showUpdateBanner()'); await pg.wait_for_timeout(100)
        async with pg.expect_navigation(): await pg.locator('[data-ub="dismiss"]').click()
        await pg.wait_for_timeout(1000)
        check('"Dismiss" reloads quietly: no notes, no banner', await sheet_text() == '' and await banner() == 0)
        check('…version remembered', await L('window.__liftlog.META.lastVersion') == 'v0.12.1')

        # ---------- never lose typed text ----------
        await nav('#/library'); await pg.fill('#new-ex', 'Squat')
        await L('window.__liftlog.showUpdateBanner()'); await pg.wait_for_timeout(100)
        await pg.locator('[data-ub="dismiss"]').click(); await pg.wait_for_timeout(300)
        st = await sheet_text()
        check('typed-but-unsaved text: asks "Leave without saving?" before reloading', 'Leave without saving?' in st, st)
        await pg.locator('.sheet button', has_text='Stay').click(); await pg.wait_for_timeout(200)
        check('Stay keeps the text and the banner', await pg.input_value('#new-ex') == 'Squat' and await banner() == 1)

        # ---------- the service worker reports its version ----------
        await pg.fill('#new-ex', ''); await reload(); await reload()
        v = await L("""(async () => { const sw = navigator.serviceWorker.controller; if (!sw) return 'no controller';
            const ch = new MessageChannel(); const p = new Promise(r => ch.port1.onmessage = e => r(e.data.version)); sw.postMessage({ type: 'version' }, [ch.port2]);
            return await Promise.race([p, new Promise(r => setTimeout(() => r('timeout'), 2000))]); })()""")
        check('service worker answers with its version (so an already-fresh page shows no reload banner)', v == 'v0.12.1', v)

        # ---------- golden plaque notes only once earned ----------
        big = [{'id': 'wbig', 'type': 'weights', 'name': '', 'date': '2026-11-01T14:00:00.000Z', 'endedAt': '2026-11-01T15:00:00.000Z', 'createdAt': T, 'updatedAt': T,
                'entries': [{'id': 'ebig', 'kind': 'lift', 'exerciseId': 'bench', 'variantId': None, 'subvariantId': None, 'machineId': None, 'note': '',
                             'sets': [{'id': 'sbig', 'weight': 1000000, 'reps': 1, 'types': [], 'rom': None, 'rpe': None, 'drops': [], 'myo': {'target': None, 'minis': []}, 'force': None}]}]}]
        await put('workouts', big); await reload()
        if await pg.locator('.sheet button', has_text='Nice').count(): await pg.locator('.sheet button', has_text='Nice').click(); await pg.wait_for_timeout(200)
        await nav('#/notes')
        txt = (await pg.locator('.notes-card').inner_text()).lower()
        check('once earned, the plaque appears in the v0.8.0 notes', 'golden plaque' in txt)

        check('no page errors', not errs, errs)
        await b.close()
    print(f'\n{sum(results)}/{len(results)} passed')

asyncio.run(main())
