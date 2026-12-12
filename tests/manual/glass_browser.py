"""Optional browser QA: Python Playwright + installed Edge; no app dependency.

Run from any directory: python tests/manual/glass_browser.py
Uses generated candles for deterministic chart interaction, not live-market validation.
Screenshots are written to the directory supplied by BILAN_QA_OUTPUT (if set).
"""
from pathlib import Path
import json
import os
from playwright.sync_api import sync_playwright

url = (Path(__file__).resolve().parents[2] / "index.html").as_uri() + "#/settings"
output = os.environ.get("BILAN_QA_OUTPUT")

with sync_playwright() as p:
    browser = p.chromium.launch(channel="msedge", args=["--allow-file-access-from-files"])
    page = browser.new_page(viewport={"width": 360, "height": 780})
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.add_init_script("""window.draws=0;const draw=WebGL2RenderingContext.prototype.drawArrays;
      WebGL2RenderingContext.prototype.drawArrays=function(...args){window.draws++;return draw.apply(this,args)};""")
    page.goto(url)
    page.wait_for_selector(".glass-enhanced")
    for width in [360, 390, 780]:
        page.set_viewport_size({"width": width, "height": 780 if width < 500 else 390})
        page.wait_for_timeout(200)
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
        assert page.locator(".app-nav [aria-current]").bounding_box()["height"] >= 44
    page.set_viewport_size({"width": 390, "height": 844})
    page.wait_for_timeout(200)
    if output:
        Path(output).mkdir(parents=True, exist_ok=True)
        page.screenshot(path=str(Path(output) / "bilan-glass-settings.png"))
    before = page.evaluate("draws")
    page.wait_for_timeout(1000)
    assert page.evaluate("draws") == before, "idle redraw"
    page.get_by_role("button", name="经典深色", exact=True).click()
    page.reload()
    assert page.evaluate("document.documentElement.dataset.appearance") == "classic"
    assert page.locator(".glass-lens").count() == 0
    page.get_by_role("button", name="液态玻璃", exact=True).click()
    page.wait_for_selector(".glass-enhanced")
    page.evaluate("() => { AlertsUI.openEditor(document.body,'BTCUSDT'); }")
    page.wait_for_selector(".alert-primary.glass-enhanced")
    page.evaluate("() => {window.submits=0;Alerts.add=async()=>{submits++;throw Error('QA failure')};}")
    page.locator('input[placeholder="USDT"]').fill("100")
    page.get_by_role("button", name="保存提醒", exact=True).click()
    page.wait_for_timeout(100)
    assert page.evaluate("submits") == 1
    assert page.locator("dialog[open]").count() == 1
    page.get_by_role("button", name="关闭提醒设置", exact=True).click()
    page.wait_for_selector(".app-nav .glass-enhanced")
    page.evaluate("""window.ext=document.querySelector('.glass-lens').getContext('webgl2')
      .getExtension('WEBGL_lose_context');ext.loseContext()""")
    page.wait_for_timeout(150)
    assert page.locator(".glass-enhanced").count() == 0
    page.evaluate("ext.restoreContext()")
    page.wait_for_selector(".glass-enhanced")
    page.emulate_media(reduced_motion="reduce")
    page.evaluate("""() => {
      window.historyPages=0;
      API.fetchKlines=async(sym,itv,limit,start,end)=>{
        if(end)historyPages++;
        const step=({'1m':60,'15m':900,'1h':3600,'4h':14400,'1d':86400,'1w':604800,'1M':2592000})[itv]||3600;
        const stop=Math.floor((end||Date.now())/1000/step)*step;
        const candles=Array.from({length:limit},(_,i)=>{
          const open=90000+Math.sin(i*.23)*250+i*2;
          return {time:stop-(limit-1-i)*step,open,high:open+150,low:open-100,close:open+Math.cos(i)*70};
        });
        return {candles,volumes:candles.map(c=>({time:c.time,value:40,color:'#63758c'}))};
      };
    }""")
    page.evaluate("ROUTE.go('#/kline/BTCUSDT')")
    page.wait_for_selector(".kl-itv.active.glass-enhanced")
    page.evaluate("for(const b of document.querySelectorAll('.kl-itv:not(.kl-more)'))b.click()")
    page.wait_for_timeout(200)
    assert page.locator(".kl-itv.active.glass-enhanced").count() == 1
    for position in ["last", "first"]:
        page.locator(".kl-more").click()
        getattr(page.locator(".kl-itv-pop"), position).click()
        page.wait_for_timeout(200)
        assert page.locator(".kl-more.active.glass-enhanced canvas").count() == 1, "more label detached lens"
    page.locator(".kl-itv").first.click()
    page.wait_for_timeout(200)
    page.evaluate("""() => {const c=document.querySelector('#view-root canvas:not(.glass-lens)');
      for(let i=0;i<20;i++)c.dispatchEvent(new WheelEvent('wheel',{deltaX:-900,bubbles:true,cancelable:true}));}""")
    page.wait_for_function("historyPages>0")
    if output:
        page.screenshot(path=str(Path(output) / "bilan-glass-kline.png"))
    assert not errors, errors
    fallback = browser.new_page()
    fallback.add_init_script("""const get=HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext=function(t,...args){return t==='webgl2'?null:get.call(this,t,...args)}""")
    fallback.goto(url)
    fallback.wait_for_selector(".st-appearance")
    assert fallback.locator(".glass-enhanced").count() == 0
    assert fallback.evaluate("STORE.get('appearance')") == "glass"
    print(json.dumps({"pass": True, "pageErrors": errors, "widths": [360, 390, 780],
                      "historyPages": page.evaluate("historyPages"),
                      "checks": "idle, preferences, dialog failure, context restore, reduced motion, more periods, fallback"}))
    browser.close()
