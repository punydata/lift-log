# v0.7.2: Back buttons stay visible. The top bar sticks while the page scrolls,
# and the Back/Cancel row of a long pop-up stays pinned to its bottom.
import asyncio, functools, http.server, threading, shutil, os
from playwright.async_api import async_playwright
SRC = '/home/claude/lift-log'; ROOT = '/tmp/srvb'
shutil.rmtree(ROOT, ignore_errors=True); os.makedirs(ROOT)
shutil.copytree(SRC, ROOT + '/lift-log', ignore=shutil.ignore_patterns('.git', 'tests'), copy_function=shutil.copy)
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 8772), functools.partial(Q, directory=ROOT)); threading.Thread(target=srv.serve_forever, daemon=True).start()
APP = 'http://127.0.0.1:8772/lift-log/'
results = []
def check(name, cond, detail=''):
    results.append(bool(cond)); print(('PASS ' if cond else 'FAIL ') + name + (f'  [{detail}]' if not cond else ''))
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await (await b.new_context(viewport={'width': 390, 'height': 500})).new_page()
        for h in ['#/settings', '#/library', '#/progress', '#/workouts']:
            await pg.goto(APP + h); await pg.wait_for_timeout(800)
            await pg.evaluate("document.querySelector('main').style.minHeight = '3000px'; window.scrollTo(0, 2000)"); await pg.wait_for_timeout(100)
            y, top = await pg.evaluate("[scrollY, document.querySelector('.topbar').getBoundingClientRect().top]")
            check(f'{h}: top bar (Back) stays at the top after scrolling', y > 1000 and top == 0, (y, top))
        await pg.evaluate("""(() => { const d = document.createElement('div'); d.className = 'backdrop';
          d.innerHTML = '<div class="sheet"><h3>X</h3><div class="variant-grid">' + Array.from({length: 40}, (_, i) => '<button>V' + i + '</button>').join('') + '</div><div class="actions"><button data-back="1">‹ Back</button></div></div>';
          document.body.appendChild(d); })()""")
        r = await pg.evaluate("(() => { const s = document.querySelector('.sheet'), a = s.querySelector('.actions'); return [s.scrollHeight > s.clientHeight, a.getBoundingClientRect().bottom <= s.getBoundingClientRect().bottom + 0.5, a.getBoundingClientRect().top < s.getBoundingClientRect().bottom]; })()")
        check('long pop-up: Back row visible without scrolling', all(r), r)
        await b.close()
asyncio.run(main())
print(f'{sum(results)}/{len(results)} passed')
