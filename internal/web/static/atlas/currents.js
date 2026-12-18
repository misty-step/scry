// The aggregate comes from srs.Retrievability. Individual illustrations use
// the same FSRS-4.5 curve between the exact timestamps of direct reviews.
window.drawCurrents = (root,h,q,esc) => {
  const $=s=>root.querySelector(s);
  const fmt=n=>n.toLocaleString("en-US");
  const last=h.Count.length-1, span=h.End-h.Start;
  const at=i=>h.Start+span*i/last;
  const date=(t,short=false)=>new Date(t*1000).toLocaleDateString("en-US",{
    day:"numeric",month:"short",year:short&&span<31536000?undefined:"numeric"});
  const traces=h.Traces||[], dense=h.TotalTraces>traces.length||Math.max(...h.Count)>traces.length;
  const total=h.Reviews.reduce((a,b)=>a+b,0);
  const stages={right:"Correct",close:"Almost",missed:"Missed"};
  const periods=[[7,"Week"],[30,"Month"],[0,"All time"]];
  root.innerHTML=`<div class="chart-head"><div><small>Estimated recall</small><div id="reading"></div></div>
    <div class="period">${periods.map(([n,label])=>`<button data-days="${n}" aria-pressed="${n===q.Days}">${label}</button>`).join("")}</div></div>
    <div class="plot"><canvas aria-hidden="true"></canvas>
    <input type="range" min="0" max="${last}" value="${last}" aria-label="Explore recall by date">
    ${!traces.length?'<p class="no-data">No recall estimate yet.<br><small>Curves begin with a scored review.</small></p>':""}</div>
    <div id="arrivals"></div><div class="caption"><span>${fmt(total)} scored review${total===1?"":"s"} · ${dense?"Mean & distribution":"Individual curves"}</span><span>Concepts added</span></div>
    ${h.Missing?`<p class="gap">${fmt(h.Missing)} review${h.Missing===1?" has":"s have"} no recorded stability. The curve stops at each gap.</p>`:""}
    ${traces.length?`<div class="traces"><h3 tabindex="-1">Memories</h3>
      <div class="list">${traces.map((t,i)=>`<button class="row" data-trace="${i}"><span>${esc(t.Name)}${q.Concept?" · "+((h.TracePage-1)*18+i+1):""}</span><small></small></button>`).join("")}</div>${h.TracePages>1?`<div class="pages">
      <button data-traces="${h.TracePage-1}" ${h.TracePage===1?"disabled":""}>Previous</button>
      <span>${h.TracePage} of ${h.TracePages}</span>
      <button data-traces="${h.TracePage+1}" ${h.TracePage===h.TracePages?"disabled":""}>Next</button></div>`:""}</div>`:""}`;
  const canvas=$("canvas"), range=$("input"), ctx=canvas.getContext("2d");
  const buttons=[...root.querySelectorAll("[data-trace]")];
  let active=-1, pinned=-1;
  function point(t,reviews){
    const v=reviews.findLast(e=>e.At<=t);
    return v?.Stability>0?Math.pow(1+19/81*(t-v.At)/86400/v.Stability,-.5):null;
  }
  function draw(){
    const W=canvas.clientWidth,H=canvas.clientHeight,ratio=Math.min(2,devicePixelRatio);
    if(!W||!H)return;
    canvas.width=W*ratio;canvas.height=H*ratio;ctx.scale(ratio,ratio);
    const color=getComputedStyle(canvas).color, ink=getComputedStyle(root).color;
    const x0=40,x1=W-12,w=x1-x0,top=16,bottom=H-82;
    // Expand the high-recall band when nothing is fading below it.
    const low=dense&&h.Density.every(b=>b.slice(0,20).every(n=>!n)) ? .5 : 0;
    const x=t=>x0+(t-h.Start)/span*w, y=r=>bottom-(Math.max(low,r)-low)/(1-low)*(bottom-top);
    const n=+range.value, t=at(n), px=x(t);
    const r=h.Count[n]?Math.round(h.Sum[n]*100/h.Count[n])+"%":"—";
    const summary=date(t)+" · "+fmt(h.Count[n])+(h.Count[n]===1?" memory":" memories");
    const counts=fmt(h.Arrivals[n])+" added · "+fmt(h.Reviews[n])+" reviews";
    $("#reading").innerHTML=`<b>${r}</b><span>${summary}<small>${counts}</small></span>`;
    $("#arrivals").textContent=h.Names[n]?"Added · "+h.Names[n].join(", ")+(h.Arrivals[n]>3?" +"+fmt(h.Arrivals[n]-3):""):"";
    range.setAttribute("aria-valuetext",summary+", "+r+", "+counts);
    ctx.font="12px Ledger,monospace";
    function line(a,b,c,d,stroke,alpha=1,size=1){
      ctx.beginPath();ctx.strokeStyle=stroke;ctx.globalAlpha=alpha;ctx.lineWidth=size;
      ctx.moveTo(a,b);ctx.lineTo(c,d);ctx.stroke();
    }
    ctx.textAlign="right";ctx.fillStyle=ink;
    const ticks=low?[50,60,70,80,90,100]:[0,25,50,75,100];
    for(const k of ticks){
      const py=y(k/100);
      ctx.globalAlpha=.75;ctx.fillText(k+"%",x0-8,py+4);
      line(x0,py,x1,py,ink,.16);
    }
    const maxBins=Math.max(...h.Arrivals,1);
    const steps=W<460?2:W<760?3:5;
    for(let i=0;i<=steps;i++){
      const xx=x(at(i/steps*last));
      line(xx,top,xx,bottom,ink,.085);
      ctx.globalAlpha=.85;ctx.textAlign=i===0?"left":i===steps?"right":"center";
      ctx.fillText(i===steps?"Today":date(at(i/steps*last),true),xx,H-10);
    }
    line(x0,H-37,x1,H-37,ink,.25);
    for(let i=0;i<=last;i++){
      const xx=x(at(i));
      if(h.Arrivals[i])line(xx,H-37,xx,H-37-30*Math.sqrt(h.Arrivals[i]/maxBins),color,.75,Math.max(2,w/last*.68));
      if(dense){
        ctx.fillStyle=color;
        h.Density[i].forEach((num,k)=>{
          if(!num)return;
          ctx.globalAlpha=.52*Math.sqrt(num/h.Count[i]);
          ctx.fillRect(xx-w/last/2,y((k+1)/40),w/last+.4,(bottom-top)/40/(1-low)+.2);
        });
        if(i&&h.Count[i]&&h.Count[i-1])line(x(at(i-1)),y(h.Sum[i-1]/h.Count[i-1]),xx,y(h.Sum[i]/h.Count[i]),color,active<0?1:.36,2.6);
      }
    }
    function dot(xx,yy,radius){
      ctx.globalAlpha=1;ctx.fillStyle=color;ctx.beginPath();ctx.arc(xx,yy,radius,0,2*Math.PI);ctx.fill();
    }
    traces.forEach((tr,i)=>{
      const value=point(t,tr.Events);
      buttons[i].querySelector("small").textContent=value===null?"—":Math.round(value*100)+"%";
      const highlight=i===active||traces.length===1;
      const alpha=highlight?1:active>=0?.08:dense?.23:.7;
      const events=tr.Events;
      ctx.globalAlpha=alpha;ctx.lineWidth=highlight?2.8:dense?1:1.6;ctx.strokeStyle=color;ctx.beginPath();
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
      if(highlight||!dense)for(const v of events)if(v.At>=h.Start&&v.Stability)dot(x(v.At),top,highlight?4:2);
      if(highlight&&value!==null)dot(px,y(value),5);
    });
    line(px,top-7,px,H-32,ink,.6);
    if(h.Count[n]&&dense)dot(px,y(h.Sum[n]/h.Count[n]),4);
  }
  for(const [i,b] of buttons.entries()){
    b.addEventListener("pointerenter",()=>{active=i;draw()});
    b.addEventListener("pointerleave",()=>{active=pinned;draw()});
    b.addEventListener("focus",()=>{active=i;draw()});
    b.addEventListener("blur",()=>{active=pinned;draw()});
    if(q.Concept){
      b.removeAttribute("data-trace");
      b.addEventListener("click",()=>{
        pinned=active=i;draw();
        for(const a of buttons)a.setAttribute("aria-pressed",String(a===b));
        $(".plot").scrollIntoView({block:"nearest"});
      });
      const info=document.createElement("p");
      info.className="events";
      info.textContent=(traces[i].Truncated?"Latest 128 · ":"")+traces[i].Events.filter(v=>v.At>=h.Start).map(v=>date(v.At,true)+" · "+stages[v.Verdict]).join("    ");
      if(info.textContent)b.after(info);
    }
  }
  range.addEventListener("input",draw);
  range.addEventListener("pointermove",e=>{
    if(e.pointerType!=="mouse"||e.buttons)return;
    range.value=String(Math.round(last*e.offsetX/range.clientWidth));draw();
  });
  const observer=new ResizeObserver(()=>{if(!root.isConnected)observer.disconnect();else draw()});
  observer.observe(canvas);
  document.fonts.ready.then(draw);
  draw();
};
