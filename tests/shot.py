import sys
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={'width':420,'height':900}, device_scale_factor=2)
    errs = []
    pg.on('console', lambda m: errs.append(m.type+': '+m.text) if m.type in ('error','warning') else None)
    pg.on('pageerror', lambda e: errs.append('pageerror: '+str(e)))
    pg.goto((__import__('pathlib').Path(__file__).resolve().parent.parent / 'dist' / 'index.html').as_uri())
    pg.wait_for_timeout(800)
    pg.screenshot(path='shot_mobile_top.png', full_page=False)
    pg.set_viewport_size({'width':1000,'height':900})
    pg.wait_for_timeout(300)
    el = pg.locator('#chartsec')
    el.screenshot(path='shot_chart.png')
    pg.screenshot(path='shot_full.png', full_page=True)
    print('\n'.join(errs) or 'no console errors')
    print(pg.inner_text('#vHead'), '|', pg.inner_text('#vModel'), '|', pg.inner_text('#vRule'), '|', pg.inner_text('#vPlan'))
    b.close()
