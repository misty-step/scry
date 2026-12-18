// The aggregate comes from srs.Retrievability. Draw an individual curve
// between the exact timestamps of direct reviews with the same FSRS formula.
window.drawCurrents = (root,h,q,esc,cards) => {
  const $=s=>root.querySelector(s);
  const fmt=n=>n.toLocaleString("en-US");
  const quantity=(n,word)=>fmt(n)+" "+(n===1?word:word==="memory"?"memories":word+"s");
  const last=h.Count.length-1, span=h.End-h.Start;
  const at=i=>h.Start+Math.floor(span*i/last);
  const date=(t,short=false)=>new Date(t*1000).toLocaleDateString("en-US",{
    day:"numeric",month:"short",year:short&&span<31536000?undefined:"numeric"});
  const time=t=>new Date(t*1000).toLocaleTimeString("en-US",{hour:"numeric",minute:"2-digit"});
  const stamp=t=>date(t)+" · "+time(t);
  const traces=h.Traces||[], single=h.TotalTraces===1;
  const total=h.Reviews.reduce((a,b)=>a+b,0);
  const verdicts={right:"Correct",close:"Almost",missed:"Missed"};
  const periods=[[7,"Week"],[30,"Month"],[0,"All time"]];
  const rate=r=>Math.round(r*100)+"%";
  const label=t=>t.Prompt||t.Name;
  function point(t,reviews){
    const v=reviews.findLast(e=>e.At<=t);
    return v?.Stability>0?Math.pow(1+19/81*(t-v.At)/86400/v.Stability,-.5):null;
  }
  function tracePages(){
    return h.TracePages>1?`<div class="pages">
      <button data-traces="${h.TracePage-1}" ${h.TracePage===1?"disabled":""}>Previous</button>
      <span>${h.TracePage} of ${h.TracePages}</span>
      <button data-traces="${h.TracePage+1}" ${h.TracePage===h.TracePages?"disabled":""}>Next</button></div>`:"";
  }
  if(q.Without){
    const rows=traces.map(t=>{
      const title=`<span>${esc(label(t))}${t.Prompt?`<small>${esc(t.Name)}</small>`:""}</span>`;
      return `<div class="gap-row">${q.Size?title:`<a href="/library/items/${t.ID}">${title}</a>`}
        <small>${t.Unreviewed?"No scored review":"Missing review data"}</small></div>`;
    }).join("");
    root.innerHTML=`<section class="traces exclusions"><h3 tabindex="-1">No estimate now</h3>
      ${rows||"<p>No missing estimates in this selection.</p>"}${tracePages()}</section>`;
    return;
  }
  const missing=cards-h.Count[last];
  function memories(){
    if(!traces.length)return "";
    if(q.Card){
      const t=traces[0], events=t.Events.filter(v=>v.At>=h.Start);
      return `<section class="traces"><h3>Scored reviews</h3>
        ${t.Truncated?"<small>Showing the last 128 reviews</small>":""}
        ${events.reverse().map(v=>`<div class="event"><span>${stamp(v.At)}</span><strong>${verdicts[v.Verdict]||"Reviewed"}</strong></div>`).join("")||"<small>No reviews during this period.</small>"}
      </section>`;
    }
    const groups=new Map();
    traces.forEach((t,i)=>{
      if(!groups.has(t.Concept))groups.set(t.Concept,[]);
      groups.get(t.Concept).push(i);
    });
    const lists=[...groups.values()].map(ids=>{
      const t=traces[ids[0]];
      const heading=t.Prompt&&!q.Concept?`<h4>${esc(t.Name)}</h4>`:"";
      return `${heading}<div class="list">${ids.map(i=>{
        const tr=traces[i], title=label(tr);
        const duplicate=traces.some(other=>other!==tr&&label(other)===title);
        return `<button class="row" data-trace="${i}"><span>${esc(title)}${duplicate?" · #"+tr.ID:""}</span><small></small></button>`;
      }).join("")}</div>`;
    }).join("");
    return `<section class="traces"><div class="trace-head"><h3 tabindex="-1">Memories</h3><small id="asof"></small></div>
      ${lists}${tracePages()}</section>`;
  }
  root.innerHTML=`<div class="chart-head"><div><small>${single?"Estimated recall":"Average estimated recall"}</small><div id="reading"><b></b><div><span></span>
    ${missing>0&&!q.Card?`<button data-without>${fmt(missing)} without ${missing===1?"an estimate":"estimates"} now</button>`:""}</div></div></div>
    <div class="period">${periods.map(([n,label])=>`<button data-days="${n}" aria-pressed="${n===q.Days}">${label}</button>`).join("")}</div></div>
    <div class="plot"><canvas aria-hidden="true"></canvas>
    <input type="range" min="0" max="${last}" value="${last}" aria-label="Explore recall by date" aria-describedby="chart-help">
    <div class="tip" hidden></div>
    ${!traces.length?'<p class="no-data">No recall estimate yet.<br><small>Curves begin with a scored review.</small></p>':""}</div>
    <div class="caption"><div class="legend">
    ${traces.length?`<span class="key-line">${single?"Recall":"Average"}</span>
    ${single?'<span class="key-dot">Review</span>':'<span class="key-band">Darker = more memories</span>'}`:""}
    <span class="key-bar">Concepts added</span></div>
    <span>${quantity(total,"scored review")}</span></div>
    <small id="chart-help">Drag to explore. Use left and right for dates, up and down for marks.</small>
    ${h.Missing?`<p class="gap">${fmt(h.Missing)} review${h.Missing===1?" has":"s have"} no recorded stability. The curve stops at each gap.</p>`:""}
    ${memories()}`;
  // The key should be in view before the reader encounters the first mark.
  $(".plot").before($(".caption"));
  const canvas=$("canvas"), range=$("input"), plot=$(".plot"), tip=$(".tip"), ctx=canvas.getContext("2d");
  const buttons=[...root.querySelectorAll("[data-trace]")];
  let active=-1, cursor=null, keyIndex=0, keyMode=false, pinned=last;
  const low=h.TotalTraces>0&&h.Density.every(b=>b.slice(0,30).every(n=>!n)) ? .75 :
    h.TotalTraces>0&&h.Density.every(b=>b.slice(0,20).every(n=>!n)) ? .5 : 0;
  const maxBins=Math.max(...h.Arrivals,1);
  const snap=(v,min,max)=>Math.max(min,Math.min(v,max));
  function draw(){
    const W=canvas.clientWidth,H=canvas.clientHeight,ratio=Math.min(2,devicePixelRatio);
    if(!W||!H)return;
    canvas.width=W*ratio;canvas.height=H*ratio;ctx.scale(ratio,ratio);
    const color=getComputedStyle(canvas).color, ink=getComputedStyle(root).color;
    const x0=40,x1=W-12,w=x1-x0,top=16,bottom=H-82;
    const x=t=>x0+(t-h.Start)/span*w, y=r=>bottom-(Math.max(low,r)-low)/(1-low)*(bottom-top);
    const n=+range.value, t=at(n), px=x(t);
    const count=h.Count[n], mean=count?h.Sum[n]/count:null;
    const r=count?rate(mean):"—";
    const moment=n===last?"Now":stamp(t);
    const population=count===cards?quantity(count,"memory"):!count?"0 memories estimated":fmt(count)+" of "+quantity(cards,"memory");
    $("#reading b").textContent=r;
    $("#reading span").innerHTML=`${population}<small>${moment}</small>`;
    if($("#asof"))$("#asof").textContent=n===last?"Recall now":"Recall · "+stamp(t);
    ctx.font="12px Ledger,monospace";
    function line(a,b,c,d,stroke,alpha=1,size=1){
      ctx.beginPath();ctx.strokeStyle=stroke;ctx.globalAlpha=alpha;ctx.lineWidth=size;
      ctx.moveTo(a,b);ctx.lineTo(c,d);ctx.stroke();
    }
    function dot(xx,yy,radius){
      ctx.globalAlpha=1;ctx.fillStyle=color;ctx.beginPath();ctx.arc(xx,yy,radius,0,2*Math.PI);ctx.fill();
    }
    ctx.textAlign="right";ctx.fillStyle=ink;
    const ticks=low===.75?[75,80,85,90,95,100]:low?[50,60,70,80,90,100]:[0,25,50,75,100];
    for(const k of ticks){
      const py=y(k/100);
      ctx.globalAlpha=.75;ctx.fillText(k+"%",x0-8,py+4);
      line(x0,py,x1,py,ink,.16);
    }
    const steps=W<460?2:W<760?3:5;
    for(let i=0;i<=steps;i++){
      const xx=x(at(i/steps*last));
      line(xx,top,xx,bottom,ink,.085);
      ctx.globalAlpha=.85;ctx.textAlign=i===0?"left":i===steps?"right":"center";
      const tick=at(i/steps*last);
      ctx.fillText(i===steps?"Now":span<86400?time(tick):date(tick,true),xx,H-10);
    }
    line(x0,H-37,x1,H-37,ink,.25);
    const bar=i=>H-37-30*Math.sqrt(h.Arrivals[i]/maxBins);
    for(let i=0;i<=last;i++){
      const xx=x(at(i));
      if(h.Arrivals[i])line(xx,H-37,xx,bar(i),color,.8,Math.max(2,w/last*.68));
      if(!single){
        ctx.fillStyle=color;
        h.Density[i].forEach((num,k)=>{
          if(!num)return;
          ctx.globalAlpha=.65*Math.sqrt(num/h.Count[i]);
          ctx.fillRect(xx-w/last/2,y((k+1)/40),w/last+.3,y(k/40)-y((k+1)/40)+.1);
        });
        if(i&&h.Count[i]&&h.Count[i-1])line(x(at(i-1)),y(h.Sum[i-1]/h.Count[i-1]),xx,y(h.Sum[i]/h.Count[i]),color,active<0?1:.32,2.6);
      }
    }
    const marks=[];
    if(mean!==null)marks.push({x:px,y:y(mean),text:(single?"Recall ":"Average ")+r+" · "+quantity(count,"memory")});
    if(!single){
      for(let k=39;k>=0;k--){
        const num=h.Density[n][k];
        if(num)marks.push({x:px,y:y((k+.5)/40),band:k,text:quantity(num,"memory")+" at "+(k*2.5)+"–"+((k+1)*2.5)+"% recall"});
      }
    }
    traces.forEach((tr,i)=>{
      const value=point(t,tr.Events);
      if(buttons[i])buttons[i].querySelector("small").textContent=value===null?"—":rate(value);
      if(i!==active&&!single)return;
      const events=tr.Events;
      ctx.globalAlpha=1;ctx.lineWidth=2.6;ctx.strokeStyle=color;ctx.beginPath();
      for(let j=0;j<events.length;j++){
        const v=events[j],start=Math.max(h.Start,v.At),end=events[j+1]?.At??h.End;
        if(end<h.Start||!v.Stability)continue;
        const next=events[j+1];
        const steps=Math.max(4,Math.ceil((x(end)-x(start))/3));
        for(let k=0;k<=steps;k++){
          const tt=start+(end-start)*Math.pow(k/steps,2);
          const py=y(point(tt,[v]));
          if(!k)ctx.moveTo(x(tt),py);else ctx.lineTo(x(tt),py);
        }
        if(next?.Stability)ctx.lineTo(x(end),top);
      }
      ctx.stroke();
      for(const v of events)if(v.At>=h.Start&&v.Stability){
        dot(x(v.At),top,4);
        if(Math.round((v.At-h.Start)/span*last)===n||cursor&&Math.abs(x(v.At)-cursor.x)<7)
          marks.push({x:x(v.At),y:top,review:true,text:"Review · "+(verdicts[v.Verdict]||"Scored"),date:stamp(v.At)});
      }
      if(value!==null)dot(px,y(value),4);
    });
    if(h.Arrivals[n]){
      const names=h.Names[n]||[];
      marks.push({x:px,y:bar(n),added:true,text:quantity(h.Arrivals[n],"concept")+" added · "+names.join(", ")+(h.Arrivals[n]>names.length?" +"+fmt(h.Arrivals[n]-names.length):"")});
    }
    line(px,top-7,px,H-32,ink,.5);
    if(mean!==null&&!single)dot(px,y(mean),4);
    let mark=marks[0];
    if(keyMode&&marks.length)mark=marks[(keyIndex%marks.length+marks.length)%marks.length];
    if(cursor){
      const near=marks.filter(m=>m.review).sort((a,b)=>Math.abs(a.x-cursor.x)-Math.abs(b.x-cursor.x))[0];
      if(cursor.y>bottom+6)mark=marks.find(m=>m.added)||{x:px,y:H-37,text:"No concepts added"};
      else if(near&&cursor.y<=top+10)mark=near;
      else if(!single&&mean!==null&&Math.abs(cursor.y-y(mean))>3)
        mark=marks.find(m=>m.band!==undefined&&cursor.y>=y((m.band+1)/40)&&cursor.y<=y(m.band/40))||mark;
    }
    if(!mark)mark={x:px,y:bottom,text:"No estimate"};
    range.setAttribute("aria-valuetext",stamp(t)+", "+population+", "+r+", "+mark.text+(mark.date?" · "+mark.date:""));
    tip.hidden=!(cursor||keyMode);
    if(!tip.hidden){
      if(mark.band!==undefined){
        ctx.globalAlpha=1;ctx.lineWidth=1.5;ctx.strokeStyle=ink;
        ctx.strokeRect(px-w/last/2-1,y((mark.band+1)/40),w/last+2,y(mark.band/40)-y((mark.band+1)/40));
      }else if(mark.added||mark.review||mean!==null&&mark.y<=bottom)dot(mark.x,mark.y,5);
      tip.innerHTML=`<strong>${esc(mark.text)}</strong><span>${mark.date||stamp(t)}</span>`;
      tip.style.left=snap(mark.x-tip.offsetWidth/2,0,W-tip.offsetWidth)+"px";
      tip.style.top=(mark.y>H/2?mark.y-tip.offsetHeight-15:mark.y+18)+"px";
    }
  }
  for(const [i,b] of buttons.entries()){
    b.addEventListener("pointerenter",()=>{active=i;draw()});
    b.addEventListener("pointerleave",()=>{active=-1;draw()});
    b.addEventListener("focus",()=>{active=i;draw()});
    b.addEventListener("blur",()=>{active=-1;draw()});
  }
  range.addEventListener("input",()=>{pinned=+range.value;keyIndex=0;cursor=null;keyMode=true;draw()});
  range.addEventListener("keydown",e=>{
    if(e.key==="ArrowUp"||e.key==="ArrowDown"){
      e.preventDefault();cursor=null;keyMode=true;keyIndex+=e.key==="ArrowUp"?-1:1;draw();
    }
  });
  range.addEventListener("blur",()=>{keyMode=false;cursor=null;draw()});
  function inspect(e){
    const rect=canvas.getBoundingClientRect(), w=rect.width-52;
    cursor={x:e.clientX-rect.left,y:e.clientY-rect.top};
    keyMode=false;keyIndex=0;
    let n=snap(Math.round(last*(cursor.x-40)/w),0,last);
    if(cursor.y>rect.height-76){
      // Make even the narrowest arrival tick easy to hit on a phone.
      let distance=9;
      h.Arrivals.forEach((num,i)=>{
        const d=Math.abs(40+w*i/last-cursor.x);
        if(num&&d<distance){n=i;distance=d}
      });
    }
    range.value=String(n);draw();
  }
  plot.addEventListener("pointerdown",e=>{plot.setPointerCapture(e.pointerId);inspect(e)});
  plot.addEventListener("pointerup",()=>{pinned=+range.value});
  plot.addEventListener("pointermove",inspect);
  plot.addEventListener("pointerleave",e=>{if(e.pointerType==="mouse"&&cursor){cursor=null;range.value=String(pinned);draw()}});
  plot.addEventListener("pointercancel",()=>{cursor=null;draw()});
  const observer=new ResizeObserver(()=>{if(!root.isConnected)observer.disconnect();else draw()});
  observer.observe(canvas);
  document.fonts.ready.then(draw);
  draw();
};
