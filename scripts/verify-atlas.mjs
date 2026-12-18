// [ATLAS-1, ATLAS-2] Run on a disposable seeded Scry server.
import {chromium} from "playwright-core";
import assert from "node:assert/strict";
import {mkdir} from "node:fs/promises";

const base = new URL(process.argv[2] || "http://127.0.0.1:8080");
const out = process.argv[3];
const live = process.argv.includes("--public-only");
if (!live && !["127.0.0.1","localhost"].includes(base.hostname)) throw Error("Use a disposable local test server.");
if(out)await mkdir(out,{recursive:true});
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME||"/usr/bin/google-chrome"});
try{
  for(const width of live?[390]:[1440,390,320]){
    const context=await browser.newContext({baseURL:base.href,viewport:{width,height:width<700?844:960},
      isMobile:width<700,hasTouch:width<700,colorScheme:width===390?"dark":"light",reducedMotion:width===320?"reduce":"no-preference"});
    const p=await context.newPage();
    p.setDefaultTimeout(7000);
    const errors=[], calls=[];
    p.on("pageerror",e=>errors.push(p.url()+" "+e.message));
    p.on("console",e=>{if(e.type()==="error")errors.push(e.text())});
    p.on("request",r=>{if(r.method()==="POST")calls.push(new URL(r.url()).pathname)});
    const el=s=>p.locator(s);
    async function settled(){
      await el('#view[aria-busy="false"]').waitFor();
      assert.equal(await el("[data-retry]").count(),0);
      assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    }
    async function snap(name){
      await settled();
      if(!out)return;
      await p.evaluate(()=>document.fonts.ready);
      await p.waitForTimeout(350);
      await p.screenshot({path:`${out}/${name}-${width}.png`});
    }
    async function change(selector,value){
      const response=p.waitForResponse(r=>r.request().method()==="POST"&&r.url().endsWith("/atlas"));
      if(value!==undefined)await el(selector).selectOption(value);
      else if(width<700)await el(selector).tap();
      else await el(selector).click();
      const res=await response;
      assert.ok(res.ok(),res.url());
      const data=await res.json();
      await settled();
      return data;
    }
    await p.goto("/playground/atlas");
    await snap("subjects");
    assert.equal(await el("[data-topic]").count(),24);
    await change('[data-group="Sky & navigation"]');
    await change('[data-stage="1"]');
    assert.ok((await el('[data-topic]').count())>0);
    await change('[data-topic="6"]');
    await change('[data-move="focus"]');
    await el('[data-move="unfocus"]').waitFor();
    await change("[data-undo]");
    await change("[data-clear]");
    await change('[data-view="priority"]');
    await snap("priority");
    await change("nav [data-view=time]");
    await snap("currents");
    const full=await change("[data-days='0']");
    assert.equal(full.History.End-full.History.Start,120*86400);
    const second=await change("[data-traces='2']");
    assert.notEqual(second.History.Traces[0].ID,full.History.Traces[0].ID);
    const subset=await change("#scope","Paused");
    assert.ok(subset.Count>0&&subset.Count<24);
    await change("[data-clear]");
    await change("nav [data-view=fields]");
    await p.keyboard.press("/");
    await el("#find").fill("Polaris");
    await el("#literal").waitFor();
    const exact=await change("#literal");
    assert.equal(exact.Count,1);
    await change('[data-topic="5"]');
    const one=await change("[data-concept]");
    assert.equal(one.History.Traces.length,1);
    await snap("selected");
    const single=await change("#size","1");
    assert.equal(single.Cards,1);
    const singleTime=await change("nav [data-view=time]");
    assert.equal(singleTime.History.Count[0],0);
    await snap("single");
    await el(".plot input").press("Home");
    assert.match(await el("#reading").innerText(),/0 memories/);
    await el(".plot input").press("End");
    assert.match(await el("#reading").innerText(),/1 memory/);
    await change('[data-stage="1"]');
    await change("#size","10000");
    const big=await change("#size","1000000");
    assert.equal(big.Cards,1000000);
    assert.equal(big.Count,2000);
    await snap("million");
    await change(".field-block:first-child .field");
    const next=await change("button[data-page='2']");
    assert.equal(next.Page,2);
    const queued=await change('[data-stage="1"]');
    assert.ok(queued.Cards>0);
    await change("nav [data-view=time]");
    await el(".no-data").waitFor();
    await snap("untested");
    assert.ok(calls.every(x=>x==="/playground/atlas"));
    console.log(width,"example, scope, exact, scale and timeline passed");
    if(!live){
      const login=await context.request.post("/signin",{form:{email:"phaedrus@example.com",password:"know-thyself"}});
      assert.ok(login.ok());
      await p.goto("/library?view=by-topic");
      const a=el(".topic-views a[href='/library/atlas']");
      assert.ok(await a.evaluate(e=>{const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))}));
      await a.click();
      await snap("member");
      await change(".field-block:first-child .row:first-child");
      const topic=await el(".topic h2").innerText();
      await change('[data-move="focus"]');
      await el("[data-move=unfocus]").waitFor();
      await change('[data-move="pause"]');
      await el("[data-move=resume]").waitFor();
      await change("[data-undo]");
      await el("[data-move=unfocus]").waitFor();
      await p.reload();
      await settled();
      await change("nav [data-view=priority]");
      assert.ok((await el(".field-block").first().innerText()).includes(topic));
      await change(".field-block:first-child .row:first-child");
      await change("[data-move=unfocus]");
      await change("[data-clear]");
      const history=await change("nav [data-view=time]");
      assert.ok(history.History.Count[120]>0);
      await snap("member-history");
      console.log(width,"signed-in navigation, focus, pause, undo, persisted priority and history passed");
    }
    assert.deepEqual(errors,[]);
    await context.close();
  }
}finally{await browser.close()}
