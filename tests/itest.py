import json
from playwright.sync_api import sync_playwright
om={"daily_units":{"temperature_2m_max":"°F","precipitation_sum":"inch","wind_speed_10m_mean":"mp/h"},"daily":{"time":["2026-12-03","2026-12-04","2026-12-05","2026-12-06","2026-12-07","2026-12-08","2026-12-09","2026-12-10","2026-12-11","2026-12-12"],"temperature_2m_max":[50,55,71,64,64,54,51,51,50,48],"temperature_2m_min":[40,41,45,50,55,37,36,36,28,28],"precipitation_sum":[0.4,0,0,1.25,0.1,0,0,0,0,0],"precipitation_hours":[5,0,0,20,3,0,0,0,0,0],"relative_humidity_2m_mean":[85,70,70,95,85,60,70,75,65,60],"cloud_cover_mean":[90,30,40,98,60,30,50,60,40,30],"wind_speed_10m_mean":[5,6,5,6,7,6,5,5,6,6]}}
sg={"type":"Feature","properties":{"layers":[{"name":"sand","unit_measure":{"d_factor":10},"depths":[{"label":"0-5cm","values":{"mean":461}}]},{"name":"silt","unit_measure":{"d_factor":10},"depths":[{"label":"0-5cm","values":{"mean":248}}]},{"name":"clay","unit_measure":{"d_factor":10},"depths":[{"label":"0-5cm","values":{"mean":291}}]}]}}
with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={'width':420,'height':900}, device_scale_factor=2)
    errs=[]
    pg.on('console', lambda m: errs.append(m.type+': '+m.text) if m.type in ('error',) else None)
    pg.on('pageerror', lambda e: errs.append('pageerror: '+str(e)))
    pg.goto((__import__('pathlib').Path(__file__).resolve().parent.parent / 'dist' / 'index.html').as_uri()); pg.wait_for_timeout(500)
    pg.fill('#netSearch','paris'); print('search results:', pg.inner_text('#netList').replace('\n',' | '))
    pg.click('#netList button'); print('lat/lon after pick:', pg.input_value('#lat'), pg.input_value('#lon'), 'soil:', pg.input_value('#soil'))
    print('OM link:', pg.get_attribute('#lnkOM','href')[:120])
    pg.fill('#omPaste','not json'); pg.click('#omImport'); print('bad paste ->', pg.inner_text('#omMsg'))
    pg.fill('#omPaste', json.dumps(om)); pg.click('#omImport'); print('import ->', pg.inner_text('#omMsg'))
    print('rows:', pg.locator('#dayTable tbody tr').count(), 'start date:', pg.input_value('#startDate'), 'now day field:', pg.input_value('#nowDay'))
    print('verdict:', pg.inner_text('#vHead'), '|', pg.inner_text('#vModel'), '|', pg.inner_text('#vRule'))
    pg.fill('#sgPaste', json.dumps(sg)); pg.click('#sgImport'); print('soil ->', pg.inner_text('#sgMsg'))
    if pg.locator('#sgApply').count(): pg.click('#sgApply'); print('soil after apply:', pg.input_value('#soil'))
    pg.screenshot(path='shot_live_full.png', full_page=True)
    print('errors:', errs or 'none')
    b.close()
