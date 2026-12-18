// [EXPLORE-1, EXPLORE-2] Run against a test-mode Scry build on Boat.
import {chromium} from "playwright-core";
import assert from "node:assert/strict";
import {mkdir} from "node:fs/promises";
import {readFile} from "node:fs/promises";

const url = new URL("/playground/explore", process.argv[2] || "http://localhost:8080");
const out = process.argv[3];
if (out) await mkdir(out, {recursive:true});
const browser = await chromium.launch({executablePath:process.env.CHROME || "/usr/bin/google-chrome", headless:true});
try {
  for (const width of [1440,390,320]) {
    const mobile = width < 700;
    const context = await browser.newContext({
      viewport:{width, height:mobile ? 844 : 900}, isMobile:mobile, hasTouch:mobile,
      colorScheme:width === 390 ? "dark":"light", reducedMotion:mobile ? "reduce":"no-preference"
    });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror",e=>errors.push(e.message));
    page.on("console",e=>{if(e.type()==="error")errors.push(e.text())});
    page.on("request",r=>{
      const dest = new URL(r.url());
      if(dest.protocol==="blob:")return;
      if(r.method()!=="GET" || dest.origin!==url.origin ||
        !(dest.pathname.startsWith("/static/") || dest.pathname===url.pathname)) errors.push(r.url());
    });
    const q = selector=>page.locator(selector);
    const tap = async selector => mobile ? q(selector).tap() : q(selector).click();
    const go = async i=>{
      await tap("#variants a:nth-child("+i+")");
      await q("body[data-mode="+"abcdef"[i-1]+"]").waitFor();
    };
    const shot = async name=>{
      await page.evaluate(()=>document.fonts.ready);
      await page.waitForTimeout(350);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),name+" overflow at "+width);
      if(out)await page.screenshot({path:out+"/"+width+"-"+name+".png",fullPage:true,animations:"disabled"});
    };
    await page.goto(url.href);
    await q(".sky").waitFor();
    for(let i=1;i<=6;i++){
      if(i!==1) await go(i);
      if(i===5)await q(".plate .printed").waitFor();
      await shot("abcdef"[i-1]);
      for(const f of [0,1,2,-1]){
        await tap('.filters [data-id="'+f+'"]');
        assert.equal(await q(".filters [aria-pressed=true]").getAttribute("data-id"),String(f));
      }
    }
    await go(1);
    if(!mobile){
      for(const [i,group] of [[1,".sky"],[2,".water"],[3,".plant"],[4,".film"]]){
        await go(i);
        const current=q(group+' [tabindex="0"]');
        assert.equal(await current.count(),1);
        const previous=await current.getAttribute("data-id");
        await current.focus();
        await page.keyboard.press("ArrowRight");
        assert.notEqual(await current.getAttribute("data-id"),previous);
        await page.keyboard.press("Tab");
        assert.equal(await page.evaluate(sel=>!!document.activeElement.closest(sel),group),false);
      }
      await go(1);
    }
    const star='.sky [data-action=select][data-id="0"]';
    await q(star).focus();
    await page.keyboard.press("Enter");
    if(!mobile && !(await q("dialog").isVisible()))await tap(".reading [data-action=history]");
    const sheet=q("dialog[open]");
    await sheet.waitFor();
    assert.match(await sheet.innerText(),/Waiting gives me time to forget/);
    assert.match(await sheet.innerText(),/Seeing it makes it feel familiar/);
    await shot("history");
    await page.keyboard.press("Escape");
    await go(2);
    await q("#week").focus();
    await page.keyboard.press("Home");
    assert.match(await q(".river-foot").innerText(),/Still queued/);
    await page.keyboard.press("ArrowRight");
    assert.match(await q(".river-foot").innerText(),/Waiting gives me time to forget/);
    await go(3);
    await tap('.catalogue [data-id="4"]');
    if(!mobile)await tap(".ask");
    await tap("dialog summary");
    assert.match(await sheet.innerText(),/familiar location/);
    await tap(".close");
    await go(4);
    await tap('.filters [data-id="1"]');
    await tap("[data-action=slips]");
    assert.equal(await q(".film .ok").count(),0);
    assert.ok(await q(".film .slip").count()>0);
    await go(5);
    const first = await q(".page h2").innerText();
    await tap(".forks button:first-of-type");
    assert.notEqual(await q(".page h2").innerText(),first);
    await tap(".trail button");
    assert.equal(await q(".page h2").innerText(),first);
    await go(6);
    await tap('.filters [data-id="-1"]');
    const card='article[data-topic="0"]';
    if(!mobile){
      await q(card).dragTo(q('.column[data-mode="1"]'),{targetPosition:{x:12,y:32}});
      await q('.column[data-mode="1"] '+card).waitFor();
      await tap(card+' [data-id="0-0"]');
    }
    await tap(card+' [data-id="0-2"]');
    await page.reload();
    await q('.column[data-mode="2"] '+card).waitFor();
    await tap(card+' [data-id="0-0"]');
    await q('.column[data-mode="0"] '+card).waitFor();
    await tap(card+" .card-title");
    await tap("[data-action=improve]");
    await tap('dialog [data-id="1"][data-action=draft]');
    await tap("dialog [data-action=add]");
    await page.reload();
    await tap("[data-action=queue]");
    assert.match(await sheet.innerText(),/Split a question/);
    const download = page.waitForEvent("download");
    await tap("[data-action=export]");
    const content=await readFile(await (await download).path(),"utf8");
    assert.match(content,/Why hide the answer/);
    await tap(".close");
    await tap("footer [data-action=reset]");
    await tap("#feedback [data-action=undo]");
    await tap("[data-action=queue]");
    assert.match(await sheet.innerText(),/Split a question/);
    await tap(".close");
    await page.keyboard.press("/");
    await q("#search").fill("parallax");
    await tap("#results button");
    assert.match(await sheet.innerText(),/Parallax/);
    await tap("dialog [data-action=see]");
    await go(1);
    await page.reload();
    assert.equal(await q(".reading h2").innerText(),"Parallax");
    assert.deepEqual(errors,[]);
    console.log("PASS",width,"six views, stages, evidence, time, links, pause, restore, export, privacy");
    await context.close();
  }
} finally {await browser.close()}
