(() => {
  "use strict";
  const $ = s => document.querySelector(s);
  const csrf = $('[name="csrf"]')?.value;
  const view = $("#view"), notice = $("#notice");
  const initial = () => ({Search:"", Stage:0, Size:Number($("#size")?.value || 0), Moves:{},
    Page:1, TracePage:1, Card:0, Without:false, Topic:0, Concept:0, Group:"", Priority:false, Currents:false, Days:30});
  let q = initial(), result, controller, delay, loading, saving = false, undo, trail = [];
  const fmt = n => n.toLocaleString("en-US");
  const count = (n, noun) => fmt(n)+" "+(n===1?noun:noun==="memory"?"memories":noun+"s");
  const esc = s => String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
  const labels = ["","Queued","Learning","Mastering"];
  const sum = mix => mix.reduce((a,b)=>a+b,0);
  function marks(mix,showCount=true) {
    const n = sum(mix), dots = Math.min(12,n);
    const description = mix.map((x,i)=>x+" "+labels[i+1]).join(", ");
    const parts = Array.from({length:dots},(_,i)=>{
      const j=(i+.5)*n/dots;
      return `<i class="s${j<mix[0]?1:j<mix[0]+mix[1]?2:3}"></i>`;
    }).join("");
    return `<span class="mix" role="img" aria-label="${description}" title="${description}">${parts}${showCount&&n>dots?`<small>${fmt(n)}</small>`:""}</span>`;
  }
  const state = t => t.Paused?"Paused":t.Focus?"In focus":"Active";
  function manage() {
    const groups = result.Groups || [];
    const all = groups.reduce((n,g)=>n+g.Count,0);
    const filters = ["","In focus","Active","Paused"].map(name=>{
      const n = name ? groups.find(g=>g.Name===name)?.Count||0 : all;
      return `<button data-filter="${name}" aria-pressed="${q.Group===name}">${name||"All"}<small>${fmt(n)}</small></button>`;
    }).join("");
    const rows=(result.Rows||[]).map(t=>{
      const action=(key,label)=>`<button data-move="${key}" data-id="${t.ID}" aria-label="${label} · ${esc(t.Name)}">${label}</button>`;
      return `<div class="manage-row">
        <button class="entry" data-topic="${t.ID}"><span>${esc(t.Name)}</span>${marks(t.Mix)}</button>
        <small class="status">${state(t)}</small>
        <div class="moves">${t.Paused?action("resume",t.Focus?"Resume in focus":"Resume"):
          action(t.Focus?"unfocus":"focus",t.Focus?"Remove focus":"Focus")+action("pause","Pause")}</div>
      </div>`;
    }).join("");
    return `<div class="management">
      <div class="manage-head"><div role="group" aria-label="Priority filter">${filters}</div>
      <small>Due reviews and pins come before focused topics.</small></div>
      ${rows||'<p class="empty">No topics match this priority.</p>'}${pages()}</div>`;
  }
  function grid() {
    const rows = result.Rows || [];
    const overview = result.Pages>1 && !q.Group && result.Groups.length>1;
    const groups = q.Group ? result.Groups.filter(g=>g.Name===q.Group) : result.Groups;
    const panels = groups.map(g=>{
      const topics = rows.filter(t=>t.Field===g.Name);
      const headline = `<span><strong>${esc(g.Name)}</strong><small>${count(g.Count,"topic")}</small></span>
        <img class="engraving" data-art="${esc(g.Plate)}" src="/static/atlas/prints/${esc(g.Plate)}.png" width="384" height="344" alt="" loading="lazy">`;
      const heading = q.Group ? "" : `<button class="field" data-group="${esc(g.Name)}">${headline}</button>`;
      const contents = overview ? `<button class="zoom" data-group="${esc(g.Name)}">${count(sum(g.Mix),"concept")}${marks(g.Mix,false)}</button>` :
        topics.map(t=>`<button class="row" data-topic="${t.ID}"><span>${esc(t.Name)}${t.Paused||t.Focus?`<small>${state(t)}</small>`:""}</span>${marks(t.Mix)}</button>`).join("");
      return `<section class="field-block">${heading}<div class="list">${contents}</div></section>`;
    }).join("");
    return `<div class="grid ${groups.length===1?"single":""}">${panels}</div>`+(overview?"":pages());
  }
  function pages(){
    if(result.Pages<2)return "";
    return `<div class="pages"><button data-page="${result.Page-1}" ${result.Page===1?"disabled":""}>Previous</button>
      <label>Page <input type="number" aria-label="Page" min="1" max="${result.Pages}" value="${result.Page}"> of ${fmt(result.Pages)}</label>
      <button data-page="${result.Page+1}" ${result.Page===result.Pages?"disabled":""}>Next</button></div>`;
  }
  function topic(t) {
    const neighbor=result.Neighbor;
    const memory=q.Card&&result.History?.Traces?.[0];
    const title = memory?.Prompt||(q.Concept?t.Concepts[0].Name:t.Name);
    const context = q.Concept ? (memory?.Prompt?memory.Name:t.Name) : count(t.Cards,"memory");
    const btn = (id,name)=>`<button data-move="${id}">${name}</button>`;
    return `<section class="detail">
      <div class="topic"><div><small>${esc(context)} · ${state(t)}</small><h2>${esc(title)}</h2></div>
      ${q.Concept?"":`<div class="actions">${t.Paused?btn("resume","Resume topic"):btn(t.Focus?"unfocus":"focus",t.Focus?"Remove focus":"Focus topic")+btn("pause","Pause topic")}</div>`}</div>
      ${q.Currents?"":`<div class="list">${t.Concepts.map(c=>`<button class="row" data-concept="${c.ID}"><span><i class="s${c.Stage}"></i>${esc(c.Name)}</span><small>${count(c.Cards,"memory")}</small></button>`).join("")}</div>${pages()}`}
      ${neighbor?`<button class="neighbor" data-neighbor="${neighbor.Topic}"><small>Linked to ${esc(neighbor.From)}</small>
        <span>${esc(neighbor.To)}${neighbor.Name===neighbor.To?"":" · "+esc(neighbor.Name)}</span></button>`:""}
      <div class="links">${csrf?`<a href="/library/ideas/${q.Concept||t.ID}">Open in Topics</a>`:""}<button data-view="${q.Currents?q.Priority?"priority":"fields":"time"}">${q.Currents?"Show concepts":"See recall curves"}</button></div>
    </section>`;
  }
  function render(){
    $("#total").textContent = [count(result.Count,"topic"),count(sum(result.Mix),"concept"),count(result.Cards,"memory")].join(" · ");
    const active = q.Currents?"time":q.Priority?"priority":"fields";
    for(const b of document.querySelectorAll("nav button")) b.setAttribute("aria-pressed",b.dataset.view===active);
    for(const b of document.querySelectorAll("[data-stage]")) b.setAttribute("aria-pressed",Number(b.dataset.stage)===q.Stage);
    $("#path").innerHTML = (trail.length?`<button data-back>‹ ${esc(trail.at(-1).title)}</button>`:"")+
      (q.Group&&!q.Topic&&!q.Priority&&!q.Currents?`<h2>${esc(q.Group)}</h2>`:"")+
      (q.Search||q.Stage||q.Group||q.Topic?'<button data-clear>Clear filters</button>':"");
    $("#literal").hidden=!q.Search;
    $("#literal").setAttribute("aria-pressed",String(!!q.Literal));
    const scope=$("#scope");
    scope.hidden=q.Without||!q.Currents||!!q.Topic||(!result.Groups&&!q.Group);
    scope.innerHTML=`<option value="">${q.Priority?"All priorities":"All subjects"}</option>`;
    for(const group of result.Groups||[]) scope.add(new Option(group.Name,group.Name));
    if(q.Group&&!(result.Groups||[]).some(g=>g.Name===q.Group))scope.add(new Option(q.Group,q.Group));
    scope.value=q.Group;
    const t=result.Selected;
    if(q.Priority&&!q.Currents&&!q.Topic&&(result.Count||q.Group))view.innerHTML=manage();
    else if(!result.Count) view.innerHTML = `<p class="empty">${q.Search||q.Stage||q.Topic||q.Group?"No matches in this selection.":'Your Atlas starts with your first topic. <a href="/shelf">Browse starter sets</a>'}</p>`;
    else {
      view.innerHTML = (t?topic(t):"")+(q.Currents?'<section id="chart"></section>':t?"":grid());
      if(q.Currents){
        window.drawCurrents($("#chart"),result.History,q,esc,result.Cards);
        if(q.Concept)$("#chart").append($(".detail .links"));
      }
    }
  }
  async function refresh(focus="",scroll=null) {
    clearTimeout(delay);
    q.Search=$("#find").value.trim();
    controller?.abort();
    const signal = (controller=new AbortController()).signal;
    clearTimeout(loading);
    view.setAttribute("aria-busy","true");
    loading=setTimeout(()=>view.classList.add("waiting"),400);
    try {
      const res=await fetch(location.pathname,{method:"POST",signal,
        headers:{"Content-Type":"application/json",...(csrf?{"X-CSRF-Token":csrf}:{})},body:JSON.stringify(q)});
      if(!res.ok||res.redirected) throw Error();
      const data=await res.json();
      if(signal.aborted)return;
      result=data;
      render();
      if(focus) ($(focus)||view).focus({preventScroll:true});
      if(focus===".traces h3")$(".traces")?.scrollIntoView({block:"start"});
      if(scroll!==null) window.scrollTo(0,scroll);
    } catch(e) {
      if(signal.aborted)return;
      view.innerHTML='<p class="empty">Couldn’t load this selection. <button data-retry>Try again</button></p>';
    } finally {
      if(!signal.aborted){clearTimeout(loading);view.classList.remove("waiting");view.setAttribute("aria-busy","false");}
    }
  }
  function drill(title,change,focus){
    trail.push({q:{...q},scroll:scrollY,focus,title});
    Object.assign(q,change,{Page:1,TracePage:1});
    refresh("#view",0);
  }
  function back(){
    const prev=trail.pop();
    if(!prev)return;
    q={...prev.q,Moves:q.Moves,Days:q.Days};
    $("#find").value=q.Search;
    refresh(prev.focus,prev.scroll);
  }
  const opposite={pause:"resume",resume:"pause",focus:"unfocus",unfocus:"focus"};
  async function move(t,preference,reverse=false) {
    if(saving)return;
    saving=true;
    notice.textContent="Saving…";
    view.inert=true;
    try {
      if(csrf){
        const res=await fetch("/library/topics/"+t.ID+"/priority?view=by-topic",{
          method:"POST",body:new URLSearchParams({csrf,preference})});
        if(!res.ok||new URL(res.url).searchParams.get("changed")!==preference)throw Error();
      }else{
        const flag=(t.Focus?1:0)+(t.Paused?2:0);
        q.Moves[t.ID]=({pause:flag|2,resume:flag&1,focus:flag|1,unfocus:flag&2})[preference];
      }
      const after={...t};
      if(preference==="pause"||preference==="resume")after.Paused=preference==="pause";
      else after.Focus=preference==="focus";
      undo=reverse?null:{topic:after,action:opposite[preference]};
      notice.innerHTML=reverse?"Priority restored.":`<span>${esc(t.Name)} · ${{focus:"In focus",pause:"Paused",resume:"Resumed",unfocus:"Focus removed"}[preference]}</span> <button data-undo>Undo</button>`;
      await refresh();
    } catch {
      notice.textContent="Couldn’t confirm the change. Check Topics and try again.";
    } finally {
      saving=false;view.inert=false;
      ($("#notice button")||$('[data-topic="'+t.ID+'"]')||view).focus({preventScroll:true});
    }
  }
  function reset(full){
    const old=q;
    q=initial();
    if(!full)Object.assign(q,{Moves:old.Moves,Days:old.Days,Currents:old.Currents,Priority:old.Priority});
    trail=[];$("#find").value="";notice.textContent="";undo=null;
    refresh("",0);
  }
  $("#size")?.addEventListener("change",()=>reset(true));
  $("#scope").addEventListener("change",e=>{
    q.Group=e.target.value;q.Page=1;q.TracePage=1;trail=[];
    if(q.Group) trail.push({q:{...q,Group:""},scroll:0,focus:"#scope",title:"All topics"});
    refresh();
  });
  $("#find").addEventListener("input",e=>{
    clearTimeout(delay);
    delay=setTimeout(()=>{q.Search=e.target.value.trim();q.Page=q.TracePage=1;if(!q.Search)q.Literal=false;refresh()},200);
  });
  document.addEventListener("change",e=>{
    if(e.target.matches(".pages input")){q.Page=Math.max(1,Math.min(result.Pages,Math.floor(e.target.valueAsNumber||1)));refresh("#view",0)}
  });
  document.addEventListener("keydown",e=>{
    if(e.target.matches("input,select")||e.altKey||e.metaKey||e.ctrlKey||saving)return;
    if(e.key==="/"){e.preventDefault();$("#find").focus()}
    if(e.key==="Escape")back();
  });
  document.addEventListener("click",e=>{
    const b=e.target.closest("button");
    if(!b||saving)return;
    const d=b.dataset;
    if(d.back!==undefined)return back();
    if(d.clear!==undefined)return reset(false);
    if(d.retry!==undefined)return refresh();
    if(view.contains(b)&&view.getAttribute("aria-busy")==="true")return;
    if(d.undo!==undefined&&undo)return move(undo.topic,undo.action,true);
    notice.textContent="";
    if(d.without!==undefined)return drill("Recall",{Without:true},"[data-without]");
    if(d.traces){q.TracePage=+d.traces;return refresh(".traces h3")}
    if(d.filter!==undefined){
      q.Group=d.filter;q.Page=q.TracePage=1;trail=[];
      return refresh('[data-filter="'+d.filter+'"]');
    }
    if(d.trace===undefined)q.TracePage=1;
    if(b.id==="literal"){q.Literal=!q.Literal;q.Page=1;return refresh()}
    if(d.move)return move(d.id?result.Rows.find(t=>t.ID===+d.id):result.Selected,d.move);
    if(d.view){
      if(q.Without){
        if(d.view==="time")return back();
        q.Without=false;trail.pop();
      }
      if(d.view!=="time"){
        // Top-level navigation always returns to a browsable list. The
        // in-context “Show concepts” control stays with the current topic.
        if(b.closest("nav")&&q.Topic){
          q.Card=q.Concept=q.Topic=0;q.Page=1;trail=[];
        }
        const priority=d.view==="priority";
        if(q.Card){
          q.Card=0;
          if(trail.at(-1)?.q.Topic===q.Topic)trail.pop();
        }
        if(priority!==q.Priority){q.Group="";q.Page=1;trail=[];if(q.Topic)trail.push({q:{...q,Topic:0,Concept:0,Priority:priority,Currents:false},title:"All topics",focus:"#view",scroll:0})}
        q.Priority=priority;
        if(q.Concept&&trail.at(-1)?.q.Topic===q.Topic&&!trail.at(-1).q.Currents)trail.pop();
        q.Concept=0;
      }
      q.Currents=d.view==="time";
      return refresh(view.contains(b)?"#view":"");
    }
    if(d.stage!==undefined){q.Stage=+d.stage;q.Page=1;return refresh()}
    if(d.group)return drill("All topics",{Group:d.group},'[data-group="'+CSS.escape(d.group)+'"]');
    if(d.neighbor){
      $("#find").value="";
      return drill(result.Selected.Name,{...initial(),Topic:+d.neighbor,Days:q.Days,Literal:false},'[data-neighbor="'+d.neighbor+'"]');
    }
    if(d.topic)return drill(q.Group||"All topics",{Topic:+d.topic,Group:""},'[data-topic="'+d.topic+'"]');
    if(d.concept)return drill(result.Selected.Name,{Concept:+d.concept,Currents:true},'[data-concept="'+d.concept+'"]');
    if(d.trace!==undefined){
      const t=result.History.Traces[+d.trace];
      q.TracePage=result.History.TracePage;
      return drill("All curves",{Group:"",Topic:t.Topic,Concept:t.Concept,Card:t.ID,Currents:true},'[data-trace="'+d.trace+'"]');
    }
    if(d.page){q.Page=+d.page;return refresh("#view",0)}
    if(d.days){q.Days=+d.days;return refresh('[data-days="'+d.days+'"]')}
  });
  // A full card is a separate document. Save only navigation state in
  // this history entry, scoped to the session. Refetch the learner's data.
  async function openAtlas(){
    if(!csrf||!crypto.subtle)return refresh();
    const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode("atlas:"+csrf));
    const visit=Array.from(new Uint8Array(digest)).join(".");
    view.addEventListener("click",e=>{
      const link=e.target.closest("a");
      if(!link||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;
      history.replaceState({visit,q,trail,scroll:scrollY,link:link.pathname},"");
    });
    const saved=history.state;
    if(saved?.visit!==visit||performance.getEntriesByType("navigation")[0]?.type!=="back_forward")return refresh();
    q=saved.q;trail=saved.trail;
    $("#find").value=q.Search;
    history.replaceState(null,"");
    return refresh('a[href="'+CSS.escape(saved.link)+'"]',saved.scroll);
  }
  openAtlas();
})();
