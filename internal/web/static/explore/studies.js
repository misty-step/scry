(() => {
  const {topics,dates,stages,concepts,threads,fixes}=collection;
  const $=s=>document.querySelector(s);
  const narrow=matchMedia("(max-width:700px)");
  const view=$("#view"), sheet=$("#sheet");
  const names=["Stars","Currents","Herbarium","Rewind","Wander","Sort"];
  const desc=[
    "Pick a star to see what you remember.",
    "Trace one memory through six weeks of practice.",
    "Open a specimen. Each bloom is a concept.",
    "Go back to the moment something clicked.",
    "Follow a question into another subject.",
    "Move a topic to change what comes next."
  ];
  const modes=["In focus","Active","Paused"];
  const requests=["Consolidate","Split a question","Improve clarity"];
  const defaults=()=>({modes:[0,1,1,2,1,1],resume:[0,1,1,1,1,1],work:[]});
  const key="scry.explore.v1";
  let state=defaults(), stored=true;
  try {
    const saved=JSON.parse(localStorage.getItem(key));
    const valid=a=>Array.isArray(a)&&a.length===6&&a.every(i=>[0,1,2].includes(i));
    if(saved && valid(saved.modes)&&valid(saved.resume)&&Array.isArray(saved.work)&&
      saved.work.every(i=>Number.isInteger(i)&&i>=0&&i<18)) state=saved;
  }catch{stored=false}
  let variant=0,id=0,filter=-1,day=5,trail=[],undo,toastTimer,source,slips=false;
  const index=i=>"abcdef"[i];
  const now=()=>concepts[id];
  const family=t=>concepts.filter(c=>c.topic===t);
  const matches=c=>filter===-1||c.stage===filter;
  const icons={
    find:'<circle cx="10.5" cy="10.5" r="6.8"/><path d="m16 16 5 5"/>',
    queue:'<path d="M3 13h5l2 3h4l2-3h5M3 13l4-8h10l4 8v6H3Z"/>',
    help:'<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.6 2.6 0 1 1 4.2 2c-1 .8-1.7 1-1.7 2.5M12 17v.15"/>',
    tune:'<path d="M3 7h4m4 0h10M3 17h10m4 0h4"/><circle cx="9" cy="7" r="2"/><circle cx="15" cy="17" r="2"/>',
    close:'<path d="m6 6 12 12M6 18 18 6"/>',
    star:'<path d="m12 2 3 6.5 7 1-5 5 1 7-6-3.5-6 3.5 1-7-5-5 7-1Z"/>',
    pause:'<path d="M8 5v14M16 5v14" stroke-width="3"/>',
    active:'<path d="M6 4v16l14-8Z"/>',
    book:'<path d="M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5q-6-2-10 1v14"/>',
    wander:'<path d="M10 3Q10 12 2 12Q10 12 10 21Q10 12 18 12Q10 12 10 3ZM19 2v6m-3-3h6"/>',
    drag:'<path stroke-width="3" d="M8 5h.1M16 5h.1M8 12h.1M16 12h.1M8 19h.1M16 19h.1"/>'
  };
  const icon=k=>`<svg aria-hidden="true" class="icon" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${icons[k]}</svg>`;
  const btn=(action,label,value="",cls="",attr="")=>`<button data-action="${action}" data-id="${value}" class="${cls}" ${attr}>${label}</button>`;
  const pressed=b=>'aria-pressed="'+b+'"';
  const dot=i=>`<i class="phase s${i}" aria-hidden="true"></i>`;
  const stage=i=>`<span class="stage">${dot(i)}${stages[i]}</span>`;
  const part=c=>`<span class="eyebrow">${topics[c.topic]} · ${modes[state.modes[c.topic]]}</span>`;
  function manage(t){
    return btn("manage",icon("tune")+"Manage "+topics[t],t,"solid");
  }
  function meter(c){
    return `<span class="marks" aria-label="${c.events.length} attempts">${c.levels.map((s,d)=>{
      const e=c.events.find(e=>e.day===d);
      return `<i class="${e?e.right?'correct':'incorrect':'empty'}" title="${dates[d]} · ${e?e.verdict:'No attempt'}"></i>`;
    }).join("")}</span>`;
  }
  function summary(c){
    const last=c.events.at(-1);
    return last ? `<div class="summary">${meter(c)}<span>${last.verdict} · ${dates[last.day]}</span></div>` :
      '<p class="summary">No recall attempts yet</p>';
  }
  function reading(c,link){
    return `<aside class="reading">${part(c)}<h2>${c.name}</h2>${stage(c.stage)}
      <p class="question">${c.question}</p>${summary(c)}
      <div class="actions">${btn("history",icon("book")+(c.events.length?"See answers":"Preview"),c.id,"outline")}${manage(c.topic)}</div>
      ${link?btn("follow",`<span>Follow · ${link[0].name}</span>${link[1]}`,link[0].id,"connection"):""}
    </aside>`;
  }
  function stars(){
    const links=neighbors(id).filter(([c])=>matches(c));
    const link=links.find(([c])=>c.topic!==now().topic&&c.id!==trail.at(-1))||links.find(([c])=>c.id!==trail.at(-1))||links[0];
    return `<div class="star-layout"><div class="sky-box">${prints.sky(id,filter,narrow.matches,link)}
      <span class="coordinate" aria-hidden="true">N</span><output id="identified"></output></div>${reading(now(),link)}</div>`;
  }
  function record(c,d){
    const e=c.events.find(e=>e.day===d);
    if(!e)return `<p class="muted">${c.events.some(e=>e.day<d)?'No attempt in this session.':'Still queued at this point.'}</p>`;
    const lesson=c.id===0?"Waiting lets the answer fade. Hiding it makes you try to retrieve it from the cue. That attempt is what tells you whether you can recall it.":c.answer;
    return `<div class="moment"><span class="eyebrow">${dates[d]} · ${e.verdict}</span>
      <blockquote>“${e.said}”</blockquote>${e.right?"":`<span class="eyebrow">What was missing</span><p>${lesson}</p>`}</div>`;
  }
  function currents(){
    const c=now();
    return `<div class="river">
      <div class="week"><label for="week">${dates[day]}</label>
        <input aria-label="Session" type="range" min="0" max="5" value="${day}" id="week" aria-valuetext="${dates[day]}">
        <div class="counts">${stages.map((s,i)=>`<span>${dot(i)}${concepts.filter(c=>c.levels[day]===i).length} <small>${s}</small></span>`).join("")}</div>
      </div>
      ${prints.flow(id,filter,day,narrow.matches)}
      <div class="river-foot"><div>${part(c)}<h2>${c.name}</h2>${stage(c.levels[day])} on ${dates[day]}</div>
      <div>${record(c,day)}</div><div class="actions">${btn("history",icon("book")+"Full history",id,"outline")}${manage(c.topic)}</div></div>
    </div>`;
  }
  function herbarium(){
    const c=now();
    return `<div class="specimens">
      <div class="index"><div class="eyebrow">Specimens</div>
      ${topics.map((t,i)=>btn("plant",`<span>0${i+1}</span>${t}`,i,"",pressed(c.topic===i))).join("")}</div>
      <figure>${prints.herb(id,filter)}
        <figcaption>Fig. 0${c.topic+1} &nbsp; <em>${topics[c.topic]}</em></figcaption>
      </figure>
      <div class="catalogue"><div class="eyebrow">Bud · Flower · Full bloom</div>
        ${family(c.topic).map((a,i)=>btn("select",`<span>${i+1}</span>${a.name}${dot(a.stage)}`,a.id,matches(a)?"":"faint",pressed(id===a.id))).join("")}
        <div class="excerpt">${btn("history",c.question,id,"ask")}${summary(c)}
        <div class="actions">${btn("history",c.events.length?"See answers":"Preview",id,"outline")}${manage(c.topic)}</div></div>
      </div>
    </div>`;
  }
  function replay(){
    const c=now();
    const events=concepts.filter(matches).flatMap(con=>con.events.filter(e=>!slips||!e.right)
      .map(e=>({...e,c:con}))).sort((a,b)=>a.day-b.day);
    const at=events.findIndex(e=>e.c.id===id&&e.day===day);
    const selected=events[at];
    const next=events.find(e=>e.c.id===id&&e.day>day);
    const preview=!selected && c.stage===0;
    return `<div class="replay">
      <div class="reel-head"><div class="eyebrow">${events.length} attempts <span>· Nov 12 – Dec 17</span></div>
        ${btn("slips","Missed or almost",0,"outline",pressed(slips)+(filter===0?' disabled':''))}</div>
      ${events.length?`<div class="film">${events.map((e,i)=>btn("frame",
        `<i></i>${!i||e.day!==events[i-1].day?'<small>'+dates[e.day]+'</small>':''}`,
        e.c.id+"-"+e.day,(e.right?"ok":"slip")+(i===at?" here":""),
        'aria-label="'+dates[e.day]+' · '+e.c.name+' · '+e.verdict+'" '+pressed(i===at))).join("")}</div>`:""}
      <div class="replay-main"><div>${part(c)}<h2>${c.name}</h2><p class="question">${c.question}</p>
        ${stage(c.stage)} today</div>
        <div>${preview?'<h3>No attempt yet</h3><p>You saved this for later.</p>':selected?
          record(c,day)+(next?btn("frame","Next attempt · "+dates[next.day],id+"-"+next.day,"link"):""):
          '<p>No misses in this selection.</p>'}</div></div>
      <div class="transport">
        ${btn("frame","Previous",at>0?events[at-1].c.id+"-"+events[at-1].day:"","outline",at<=0?"disabled":"")}
        ${btn("frame","Next",events[at+1]?events[at+1].c.id+"-"+events[at+1].day:"","outline",events[at+1]?"":"disabled")}
        ${btn("history",preview?"Preview":"Full history",id,"link")}${manage(c.topic)}
      </div>
      ${preview?`<div class="awaiting">${concepts.filter(x=>!x.stage).map(x=>btn("select",x.name,x.id,"",pressed(x.id===id))).join("")}</div>`:""}
    </div>`;
  }
  const neighbors=i=>threads.filter(([a,b])=>a===i||b===i).map(([a,b,why])=>[concepts[a===i?b:a],why]);
  function wander(){
    const c=now();
    const plate=["sappho","atlas","delphi","globe","frieze","owl"][c.topic];
    const past=trail.at(-1);
    const reason=neighbors(id).find(([n])=>n.id===past)?.[1];
    return `<div class="walk">
      <div class="cover"><div class="page">
        ${part(c)}<h2>${c.question}</h2>
        <div class="actions">${btn("history",icon("book")+(c.stage?"My answers":"Open idea"),id,"outline")}${manage(c.topic)}</div>
      </div><div class="plate"><img alt="" src="/static/playground/${plate}.jpg"><canvas aria-hidden="true" data-plate="${plate}"></canvas></div></div>
      <div class="route"><div class="trail">
        ${trail.length?btn("back","Back to "+concepts[past].name,"","link"):'<span class="eyebrow">Start here</span>'}
        <h3>${c.name}</h3>${stage(c.stage)}
        ${reason?`<p>${reason}</p>`:""}
      </div>
      <div class="forks"><span class="eyebrow">Follow a connection</span>
        ${neighbors(id).sort(([a],[b])=>Number(b.id!==past)-Number(a.id!==past)).map(([n,why])=>
          btn("follow",`<span>${dot(n.stage)} ${n.name}</span><span>${why}</span>`,n.id,matches(n)?"":"different-stage")).join("")}
      </div></div>
    </div>`;
  }
  function sortBoard(){
    return `<div class="board">${modes.map((name,i)=>{
      const items=topics.map((t,tidx)=>[t,tidx]).filter(([,t])=>state.modes[t]===i);
      return `<section class="column" data-mode="${i}"><h2>${name} <small>${items.length}</small></h2>
        ${items.map(([t,k])=>`<article draggable="true" data-topic="${k}" class="${k===now().topic?'chosen':''}">
          ${btn("manage",icon("drag")+t+icon("tune"),k,"card-title",'aria-label="Manage '+t+'"')}
          <div class="stamps">${family(k).map(c=>btn("history",dot(c.stage),c.id,matches(c)?"":"faint",'aria-label="'+c.name+' · '+stages[c.stage]+'" title="'+c.name+'"')).join("")}</div>
          <div class="card-foot">${btn("topic",family(k).filter(matches).length+" "+(filter===-1?"concepts":stages[filter].toLowerCase()),k,"link")}
          ${btn("mode",i===2?"Resume":i===0?"Unfocus":"Focus",k+"-"+(i===2?state.resume[k]:i===0?1:0),"link")}
          ${i!==2?btn("mode","Pause",k+"-2","link"):""}</div>
        </article>`).join("")||'<p class="vacant">Move a topic here</p>'}
      </section>`;
    }).join("")}</div>`;
  }
  const layouts=[stars,currents,herbarium,replay,wander,sortBoard];
  function sync(){
    const frag="#"+index(variant)+"/"+id+"/"+day+"/"+(filter+1);
    history.replaceState(null,"",frag);
    document.title=names[variant]+" · Scry";
    $("#variants").querySelectorAll("a").forEach((a,i)=>{
      a.href="#"+index(i)+frag.slice(2);
      a.setAttribute("aria-label",index(i).toUpperCase()+" · "+names[i]);
      if(variant===i)a.setAttribute("aria-current","page");
      else a.removeAttribute("aria-current");
    });
  }
  function enter(){
    const [mode,concept,week,scope]=location.hash.slice(1).split("/");
    variant=Math.max(0,"abcdef".indexOf(mode[0]));
    id=concepts[+concept]?.id??0;
    day=dates[+week]?+week:now().events.at(-1)?.day??5;
    filter=stages[scope-1]?scope-1:-1;
    if(!matches(now()))filter=-1;
    if(variant===3&&now().stage&&!now().events.some(e=>e.day===day))day=now().events.at(-1).day;
    trail=[];slips=false;
    if(sheet.open)sheet.close();
    render();
    window.scrollTo(0,0);
  }
  function render(focusSelector){
    document.body.dataset.mode=index(variant);
    sync();
    $("#controls").innerHTML=`<div class="heading"><h1>${names[variant]}</h1><p>${desc[variant]}</p></div>
      <div class="filters" role="group" aria-label="Current stage">${["All",...stages].map((s,i)=>
        btn("filter",(i?dot(i-1):"")+s,i-1,"",pressed(filter===i-1))).join("")}
        ${btn("random",icon("wander")+"<span>Surprise me</span>","","random",'aria-label="Surprise me"')}</div>`;
    $("#utilities").querySelectorAll("button").forEach(b=>{
      const n=state.work.length;
      b.innerHTML=icon(b.dataset.action)+(b.dataset.action==="queue"&&n?`<sup>${n}</sup>`:"");
    });
    view.innerHTML=layouts[variant]();
    enableNavigation();
    window.printPlates?.();
    if(variant===3){
      const frame=$(".here");
      if(frame)frame.parentElement.scrollLeft=frame.offsetLeft-frame.parentElement.clientWidth/2;
    }
    if(focusSelector)$(focusSelector)?.focus({preventScroll:true});
  }
  function setConcept(n){
    id=n;
    if(!matches(now()))filter=-1;
    day=now().events.at(-1)?.day??5;
    slips=false;
  }
  function persist(){
    try{localStorage.setItem(key,JSON.stringify(state))}catch{stored=false}
  }
  function notify(text,undoable=false){
    clearTimeout(toastTimer);
    const feedback=$("#feedback");
    feedback.innerHTML=text+(stored?"":" · This tab only")+(undoable?btn("undo","Undo","","link"):"");
    toastTimer=setTimeout(()=>feedback.replaceChildren(),6000);
  }
  function change(update,message){
    undo=structuredClone(state);
    update();
    persist();
    dismiss();
    render();
    if(source)$(source)?.focus({preventScroll:true});
    notify(message,true);
  }
  function move(t,m){
    if(state.modes[t]===m)return;
    change(()=>{
      if(m===2)state.resume[t]=state.modes[t];
      state.modes[t]=m;
    },topics[t]+" · "+modes[m]);
    if(variant===5){
      const card=$('article[data-topic="'+t+'"]');
      card.scrollIntoView({block:"nearest"});
      card.querySelector(".card-title").focus({preventScroll:true});
    }
  }
  function dismiss(){
    if(!sheet.open)return;
    sheet.close();
    const old=source;

    if(old)$(old)?.focus({preventScroll:true});
  }
  function list(items){
    return items.map(c=>btn("history",`<span>${c.name}<small>${topics[c.topic]}</small></span>${stage(c.stage)}`,c.id,"row")).join("");
  }
  function workText(k){
    const t=Math.floor(k/3), kind=k%3, [old,a,b]=fixes[t];
    const sample=family(t)[0];
    return [
      "Look for overlapping questions in "+topics[t]+". Group only those testing the same fact. Show the originals and a proposed replacement. Keep each distinct recall target and its history.",
      "Check this draft for two independent facts.\n“"+old+"”\n\nSuggested prompts\n1. "+a+"\n2. "+b,
      "Check whether this question asks for one clear idea.\n“"+old+"”\n\nTry a more direct prompt\n“"+sample.question+"”\n\nKeep the remaining material separate and flag any missing context."
    ][kind];
  }
  function dialog(title,body,kind){
    sheet.dataset.screen=kind;
    sheet.innerHTML=`<div class="sheet-head"><h2 id="sheet-title" tabindex="-1">${title}</h2>
      ${btn("close",icon("close"),"","close",'aria-label="Close"')}</div>${body}`;
    if(!sheet.open)sheet.showModal();
    sheet.scrollTop=0;
    $("#sheet-title").focus({preventScroll:true});
  }
  function showHistory(n){
    if(n!==id)setConcept(n);
    render();
    const c=now();
    dialog(c.name,`<div class="info">${part(c)}${stage(c.stage)}</div>
      <p class="question">${c.question}</p>
      ${c.events.length ? [...c.events].reverse().map(e=>record(c,e.day)).join("") :
      `<p class="muted">Queued · No attempt yet</p><details><summary>Preview answer</summary><p>${c.answer}</p></details>`}
      <div class="actions">${manage(c.topic)}${btn("see","Find in "+names[variant],id,"outline")}</div>
      <h3>Connected ideas</h3>${neighbors(id).map(([n,why])=>btn("history",`<span>${n.name}<small>${why}</small></span>${dot(n.stage)}`,n.id,"row")).join("")}`,"history");
  }
  function showTopic(t){
    if(t!==now().topic)setConcept((family(t).find(matches)||family(t)[0]).id);
    render();
    const m=state.modes[t];
    const set=(i,label)=>btn("mode",icon(["star","active","pause"][i])+label,t+"-"+i,"outline",pressed(i===m));
    dialog(topics[t],`<p class="eyebrow">Whole topic · ${modes[m]}</p>
      <div class="actions">${m===2?set(state.resume[t],"Resume"+(state.resume[t]===0?" in focus":"")):
        set(m===0?1:0,m===0?"Remove focus":"Focus")+set(2,"Pause")}</div>
      <p class="muted">${m===2?"Skipped in mixed study until you resume.":m===0?"Pinned concepts go first, then topics in focus.":"Eligible for mixed study. Focus gives this topic priority."}</p>
      <h3>Concepts</h3>${list(family(t))}
      <div class="actions">${btn("improve","Improve topic",t,"solid")}${btn("see","Find in "+names[variant],id,"outline")}</div>`,"topic");
  }
  function improve(t){
    dialog("Improve "+topics[t],`<p>Prepare a request for an agent. You can review it before sharing.</p>`+
      requests.map((r,i)=>btn("draft",`<span>${r}<small>${["Check for duplicate recall targets","Separate independent facts","Tighten a prompt"][i]}</small></span>${state.work.includes(3*t+i)?"Saved":""}`,3*t+i,"row")).join("")+
      btn("manage","Back to topic",t,"link"),"improve");
  }
  function draft(k){
    const saved=state.work.includes(k);
    dialog(requests[k%3],`<p class="eyebrow">${topics[Math.floor(k/3)]} · Example brief</p>
      <div class="draft">${workText(k)}</div><p class="muted">Saved locally. No agent runs and no cards change.</p>
      <div class="actions">${saved?btn("queue","View requests","","solid")+btn("remove","Remove",k,"outline"):btn("add","Save request",k,"solid")}
      ${btn("improve","Other options",Math.floor(k/3),"link")}</div>`,"draft");
  }
  function queue(){
    dialog("Review requests",`<p>${state.work.length?"Download these briefs to share with an agent. Nothing has been sent.":"Choose Improve topic under any topic to prepare a brief."}</p>`+
      state.work.map(k=>btn("draft",`<span>${topics[Math.floor(k/3)]}<small>${requests[k%3]}</small></span>Review`,k,"row")).join("")+
      '<div class="actions">'+(state.work.length?btn("export","Download briefs","","solid"):"")+manage(now().topic)+'</div>',"queue");
  }
  function find(){
    dialog("Find in your library",'<input id="search" type="search" aria-label="Search" placeholder="Topic, concept or question"><div id="results">'+list(concepts)+'</div>',"find");
    const field=$("#search");
    field.focus();
    field.oninput=()=>{
      const q=field.value.toLowerCase().trim();
      const found=concepts.filter(c=>[topics[c.topic],c.name,c.question].join(" ").toLowerCase().includes(q));
      $("#results").innerHTML=list(found)||"<p>No matches. Try another word.</p>";
    };
  }
  function help(){
    dialog("Six ways to explore",`<p>These designs share one fictional library. Switch with A–F above or press 1–6. Use / to find a memory.</p>
      <p>Try finding a missed answer, following a connection, then pausing a whole topic. Your place travels with you.</p>
      <div class="guide">${names.map((n,i)=>btn("variant",`<span>${index(i).toUpperCase()} · ${n}<small>${desc[i]}</small></span>`,i,"row")).join("")}</div>
      <p>Topic choices and requests stay in this browser. They have no effect on Study.</p>
      <div class="actions"><a href="/storyboard">Storyboard</a>${btn("reset","Reset changes","","link")}</div>`,"help");
  }
  function chooseVariant(i){
    dismiss();
    const link=$("#variants").children[i];
    if(i!==variant)location.hash=link.hash;
  }
  function select(n,_,target){
    const d=day;
    if(id===n&&target?.closest(".sky,.water,.plant")&&!narrow.matches){showHistory(n);return}
    setConcept(n);
    if(variant===1)day=target?.dataset.day===undefined?d:+target.dataset.day;
    render('#view [data-action="select"][data-id="'+n+'"]');
    if(narrow.matches && (variant===0||target?.closest(".plant,.catalogue")))showHistory(n);
  }
  function showFrame(v){
    const [n,d]=v.split("-").map(Number);
    id=n;day=d;
    if(now().events.find(e=>e.day===day)?.right)slips=false;
    render(".here");
  }
  function random(){
    const candidates=concepts.filter(c=>c.id!==id&&matches(c));
    const n=candidates[Math.floor(Math.random()*candidates.length)];
    if(!n)return;
    if(variant===4)trail.push(id);
    setConcept(n.id);
    render('[data-action="random"]');
    if(variant===5 || (narrow.matches && [0,2].includes(variant)))showHistory(id);
  }
  function setFilter(f){
    filter=f;
    if(!matches(now()))setConcept(concepts.find(matches).id);
    slips=false;
    render('[data-action="filter"][data-id="'+f+'"]');
  }
  const commands={
    select, random, filter:setFilter, history:showHistory, manage:showTopic, topic:showTopic,
    plant(t){select((family(t).find(matches)||family(t)[0]).id)},
    mode(_,raw){move(...raw.split("-").map(Number))},
    frame(_,raw){showFrame(raw)},
    slips(){
      slips=!slips;
      const options=concepts.filter(matches).flatMap(c=>c.events.filter(e=>!e.right).map(e=>[c.id,e.day]));
      if(slips&&options.length){
        const a=options.find(([n])=>n===id)||options[0];id=a[0];day=a[1];
      }
      render('[data-action="slips"]');
    },
    follow(n){trail.push(id);setConcept(n);render();window.scrollTo(0,0)},
    back(){if(trail.length){setConcept(trail.pop());render();window.scrollTo(0,0)}},
    see(){
      dismiss();
      const el=$(".cluster [aria-pressed=true][data-action=select],.water [aria-pressed=true],.catalogue [aria-pressed=true],.here,.cover,.chosen");
      el?.scrollIntoView({block:"nearest"});
    },
    variant:chooseVariant, queue, draft, improve, find, help, close:dismiss,
    add(k){change(()=>state.work.push(k),"Request saved locally")},
    remove(k){change(()=>state.work=state.work.filter(j=>j!==k),"Request removed")},
    export(){
      const briefs=state.work.map(k=>topics[Math.floor(k/3)]+" · "+requests[k%3]+"\n"+workText(k));
      const text="Scry · Example library\nDrafts for review only. Preserve original cards, sources and schedules.\n\n"+briefs.join("\n\n");
      const link=document.createElement("a");
      link.href=URL.createObjectURL(new Blob([text],{type:"text/plain"}));
      link.download="scry-requests.txt";
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),1000);
    },
    reset(){change(()=>{state=defaults()},"Example library restored")},
    undo(){if(undo){state=undo;undo=null;persist();render();notify("Change undone")}}
  };
  document.addEventListener("click",event=>{
    const target=event.target.closest("[data-action]");
    if(target){
      if(!sheet.open){
        const prefix=target.closest("#view")?"#view ":target.closest("#utilities")?"#utilities ":"";
        source=prefix+'[data-action="'+target.dataset.action+'"]'+(target.dataset.id?'[data-id="'+target.dataset.id+'"]':'');
      }
      commands[target.dataset.action](Number(target.dataset.id),target.dataset.id,event.target);
    }else if(event.target===sheet){
      const rect=sheet.getBoundingClientRect();
      if(event.clientX<rect.left||event.clientY<rect.top||event.clientX>rect.right||event.clientY>rect.bottom)dismiss();
    }
  });
  sheet.addEventListener("cancel",event=>{event.preventDefault();dismiss()});
  // One tab stop per visual group. Arrow keys explore before committing.
  const groups=".sky,.water,.plant,.film,.stamps";
  function enableNavigation(){
    view.querySelectorAll(groups).forEach(group=>{
      const targets=group.querySelectorAll("[role=button],button");
      const current=group.querySelector('[aria-pressed="true"]:not([data-action=topic]),[data-action=history][data-id="'+id+'"]')||targets[0];
      for(const mark of targets)mark.setAttribute("tabindex",mark===current?"0":"-1");
      group.setAttribute("aria-describedby","key-help");
    });
  }
  document.addEventListener("keydown",event=>{
    if(event.altKey||event.metaKey||event.ctrlKey||event.target.matches("input,textarea"))return;
    const group=event.target.closest(groups);
    if(group&&["ArrowLeft","ArrowRight","ArrowDown","ArrowUp","Home","End"].includes(event.key)){
      event.preventDefault();
      const marks=Array.from(group.querySelectorAll("[role=button],button"));
      const step=["ArrowLeft","ArrowUp"].includes(event.key)?-1:1;
      const next=event.key==="Home"?0:event.key==="End"?marks.length-1:(marks.indexOf(event.target)+step+marks.length)%marks.length;
      event.target.setAttribute("tabindex","-1");
      marks[next].setAttribute("tabindex","0");
      marks[next].focus();
      return;
    }
    if(event.target.matches("g[role=button]")&&["Enter"," "].includes(event.key)){
      event.preventDefault();event.target.dispatchEvent(new MouseEvent("click",{bubbles:true}));return;
    }
    if(sheet.open)return;
    if(event.key==="/"){event.preventDefault();find()}
    if(/^[1-6]$/.test(event.key))chooseVariant(+event.key-1);
  });
  // Keep the range control mounted during a drag.
  view.addEventListener("input",e=>{
    if(e.target.id!=="week")return;
    day=+e.target.value;sync();
    const tmp=document.createElement("div");
    tmp.innerHTML=currents();
    for(const s of [".week label",".counts",".water",".river-foot"])$(s).replaceWith(tmp.querySelector(s));
    e.target.setAttribute("aria-valuetext",dates[day]);
    enableNavigation();
  });
  view.addEventListener("focusin",e=>{
    const out=$("#identified");
    const el=e.target.closest(".sky [data-action=select]");
    if(out)out.textContent=el?concepts[+el.dataset.id].name:"";
  });
  view.addEventListener("pointerover",e=>{
    const el=e.target.closest(".sky [data-action=select]");
    const out=$("#identified");
    if(out)out.textContent=el?concepts[+el.dataset.id].name:"";
  });
  let dragging=null;
  view.addEventListener("dragstart",e=>{
    const card=e.target.closest("article");
    if(!card)return;
    dragging=+card.dataset.topic;
    e.dataTransfer.setData("text/plain",topics[dragging]);
  });
  function clearDrag(){view.querySelectorAll(".over").forEach(col=>col.classList.remove("over"))}
  view.addEventListener("dragover",e=>{
    if(dragging===null)return;
    const col=e.target.closest(".column");
    clearDrag();
    if(col){e.preventDefault();col.classList.add("over")}
  });
  view.addEventListener("drop",e=>{
    const col=e.target.closest(".column");
    if(dragging!==null&&col){
      e.preventDefault();
      const t=dragging;
      dragging=null;clearDrag();
      move(t,+col.dataset.mode);
    }
  });
  view.addEventListener("dragend",()=>{dragging=null;clearDrag()});
  narrow.addEventListener("change",()=>render());
  window.addEventListener("hashchange",enter);
  enter();
})();
