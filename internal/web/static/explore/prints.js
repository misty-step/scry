// Purpose-built SVG plates. All positions are computed in the same coordinate
// space as the interaction targets. Only the tiny background specks are scenery.
const prints = (() => {
  const {topics,dates,stages,concepts}=collection;
  const range=(n,fn)=>Array.from({length:n},(_,i)=>fn(i)).join("");
  function random(seed) {
    return ()=>((seed = seed*16807%2147483647)/2147483647);
  }
  function ticks(radius,count,major) {
    return range(count,n=>{
      const l=n%major ? 3 : 10;
      return `<path d="M0 ${-radius}v${l}" transform="rotate(${360*n/count})"/>`;
    });
  }
  const circle=(x,y,r,attributes="")=>`<circle cx="${x}" cy="${y}" r="${r}" ${attributes}/>`;
  const group=(id,label,body,selected,action="select")=>`<g role="button" data-action="${action}" data-id="${id}" tabindex="0" aria-label="${label}" aria-pressed="${selected}"><title>${label}</title>${body}</g>`;
  function star(x,y,stage,chosen){
    return `<g transform="translate(${x} ${y})">
      ${chosen?circle(0,0,16,'class="halo"')+circle(0,0,12,'class="halo2"'):""}
      ${stage?circle(0,0,stage===2?27:16,'fill="url(#glow)"'):""}
      ${stage===2?'<path class="spark" d="M0 -12Q1 -1 10 0Q1 1 0 12Q-1 1 -10 0Q-1 -1 0 -12"/>' :
      circle(0,0,5.3,'class="planet"')+(stage===1?'<path class="spark" d="M0 -5a5 5 0 0 0 0 10Z"/>':'')}
      ${circle(0,0,19,'class="hit"')}</g>`;
  }
  function sky(chosen,filter,narrow,link){
    const [width,height,cols]=narrow?[366,452,2]:[850,524,3];
    const randomStar=random(9981),cx=width/2,cy=height/2;
    const figures=[
      [[-66,8],[-35,-26],[4,-1],[28,35],[59,-21]],
      [[-56,-18],[-12,-30],[-17,15],[29,24],[66,-9]],
      [[-59,27],[-31,-14],[6,9],[35,-32],[62,13]],
      [[-54,-28],[-37,20],[7,5],[32,-33],[55,21]],
      [[-65,-5],[-20,10],[10,-28],[30,20],[65,-15]],
      [[-51,18],[-37,-26],[5,-16],[27,27],[61,-2]]
    ];
    const field=range(narrow?540:1480,()=>circle(randomStar()*width,randomStar()*height,.2+randomStar()**5*1.1,`opacity="${.18+randomStar()*.62}"`));
    const grid=`<g transform="translate(${cx} ${cy})" class="graticule">
      ${range(9,i=>circle(0,0,38+i*52))}
      ${range(12,i=>`<path d="M0 -500V500" transform="rotate(${i*15})"/>`)}
      ${range(4,i=>`<ellipse rx="${cx*1.4}" ry="${36+i*53}" transform="rotate(-25)" stroke-dasharray="2 4"/>`)}
      <g class="ruler">${ticks(narrow?178:249,180,5)}${circle(0,0,narrow?178:249)}</g>
    </g>`;
    const anchors=[];
    const groups=topics.map((topic,i)=>{
      const step=height/(6/cols),x=(i%cols+.5)*width/cols,y=(Math.floor(i/cols)+.5)*step-(narrow?9:14);
      const pts=figures[i].map(p=>p.map(v=>v*(narrow?1:1.43)));
      const links=pts.map(([x,y])=>x+","+y).join(" ");
      const name=group(i,topic,`<rect x="-54" y="${narrow?47:68}" width="108" height="26" class="hit"/><text text-anchor="middle" y="${narrow?64:94}">${topic}</text>`,i===Math.floor(chosen/5),"topic");
      const stars=pts.map(([x,y],j)=>{
        const id=i*5+j,c=concepts[id];
        anchors.push([x+((i%cols+.5)*width/cols),y+((Math.floor(i/cols)+.5)*step-(narrow?9:14))]);
        if(filter!==-1&&filter!==c.stage) return circle(x,y,2,'opacity=".32"');
        return group(id,c.name+" · "+stages[c.stage],star(x,y,c.stage,chosen===id),chosen===id);
      }).join("");
      return `<g transform="translate(${x} ${y})" class="cluster ${Math.floor(chosen/5)===i?'selected':''}">
        <polyline points="${links}"/> ${i%2 ? '<polyline points="'+pts[1]+' '+pts[3]+'"/>' : ''}
        ${stars}${name}</g>`;
    }).join("");
    let route="";
    if(link){
      const [x,y]=anchors[chosen], [u,v]=anchors[link[0].id];
      const bend=Math.min(110,Math.hypot(x-u,y-v)*.32);
      const middle=(y+v)/2;
      route=`<path class="orbit" pathLength="100" d="M${x},${y} Q${(x+u)/2+bend*.45} ${middle+(middle<bend+20?bend:-bend)} ${u},${v}"/>
        ${circle(u,v,13,'class="endpoint"')}`;
    }
    return `<svg class="sky" viewBox="0 0 ${width} ${height}" aria-label="Six constellations, one star per concept">
      <defs><radialGradient id="glow"><stop stop-color="currentColor" stop-opacity=".7"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></radialGradient></defs>
      <g fill="currentColor">${field}</g>${grid}${route}${groups}</svg>`;
  }

  // Keep a strand attached to its concept even when the group changes.
  function flow(chosen,filter,day,narrow) {
    const width=narrow?370:1010, height=narrow?354:370, pad=narrow?24:52, sep=(width-pad*2)/5;
    const xs=dates.map((_,i)=>pad+i*sep);
    const ys=xs.map((_,i)=>{
      const ranks=[0,0,0];
      const counts=stages.map((_,s)=>concepts.filter(c=>c.levels[i]===s).length);
      return concepts.map(c=>{
        const s=c.levels[i];
        const count=counts.slice(0,s).reduce((a,b)=>a+b,0);
        return 18+(count+ranks[s]++)*9+s*24;
      });
    });
    const pens=["queue","learn","master"];
    const paths=[...concepts].sort((a,b)=>(a.id===chosen)-(b.id===chosen)).map(c=>{
      const active=c.id===chosen;
      const lines=range(5,i=>{
        const x=xs[i],y=ys[i][c.id],next=ys[i+1][c.id],half=x+sep*.5;
        return `<path class="${pens[c.levels[i]]}" d="M${x} ${y} C${half} ${y} ${half} ${next} ${x+sep} ${next}"/>`;
      });
      const points=xs.map((x,i)=>circle(x,ys[i][c.id],active?4:3.8,`class="${pens[c.levels[i]]}" data-day="${i}"`)).join("");
      if(filter!==-1 && c.stage!==filter) return '<g class="dim">'+lines+'</g>';
      return group(c.id,c.name+" · "+stages[c.stage],lines+points,active);
    }).join("");
    return `<svg class="water" viewBox="0 0 ${width} ${height}" aria-label="One line per concept, grouped by stage each week">
      ${xs.map((x,i)=>`<path class="measure" d="M${x} 0 V326"/>`).join("")}
      ${paths}
      <path class="needle" d="M${xs[day]} 2V327"/>${circle(xs[day],ys[day][chosen],8,'class="bead"')}
      ${xs.map((x,i)=>`<text x="${x}" y="348" text-anchor="middle" class="${i===day?'then':''}">${dates[i]}</text>`).join("")}
    </svg>`;
  }

  function leaf(x,y,angle,scale){
    return `<g transform="translate(${x} ${y}) rotate(${angle}) scale(${scale})">
      <path class="wash" d="M0 0Q-21 -39 12 -86Q26 -10 0 0Z"/>
      <path d="M0 0Q-3 -34 12 -86"/>
      ${range(19,n=>{
        const t=(n+1)/21, y=-78*t, x=t*t*11-2*t, size=Math.sin(t*3.14)*10;
        return `<path stroke-width=".65" d="M${x} ${y}l${-size} ${-9+4*t}M${x} ${y}l${size*1.18} -13"/>`;
      })}</g>`;
  }
  function flower(phase,species) {
    if(!phase)return `<path class="wash" d="M0 18Q-21 4 -3 -25Q21 1 0 18Z"/>
      ${range(7,i=>`<path d="M0 18Q${i*5-17} -4 -3 -25"/>`)}
      <path d="M0 25Q-17 5 -15 -5L0 12L12 -8Q15 6 0 25Z"/>`;
    const n=[10,14,8,7,12,9][species];
    const size=phase===1 ? .69 : 1;
    const petal=species%2 ? "M0 -4 Q-18 -29 0 -45 Q18 -29 0 -4Z" : "M0 -3 C-7 -21 -17 -48 0 -40 C17 -48 9 -19 0 -3Z";
    return `<g transform="scale(${size})">
      ${range(n,i=>`<g transform="rotate(${360*i/n}) scale(1 ${.93+Math.sin(13*i)*.1})">
        <path class="wash" d="${petal}"/>${range(5,j=>`<path stroke-width=".55" d="M0 -6 Q${(j-2)*4} -25 ${(j-2)*2} ${-31-5*Math.cos(j*3)}"/>`)}</g>`)}
      ${circle(0,0,12,'class="paper"')}
      ${range(82,i=>circle(Math.cos(i*2.4)*Math.sqrt(i)*1.2,Math.sin(i*2.4)*Math.sqrt(i)*1.2,.84,'fill="currentColor" stroke="none"'))}
    </g>`;
  }
  function herb(chosen,filter) {
    const species=Math.floor(chosen/5);
    const points=[[192,62],[90,143],[275,185],[76,288],[269,327]];
    const stem=`<path stroke-width="3" d="M162 469Q213 386 182 277T192 64"/>
      <path d="M169 464Q217 385 185 277T196 64"/>
      <path d="M169 457q-38 8 -43 31M171 457q23 12 11 34M166 463l-8 28"/>`;
    const branches=range(5,i=>{
      const [x,y]=points[i],side=i%2?-1:1;
      return `<path stroke-width="2" d="M${i<2?168:187} ${y+123} Q${x+side*6} ${y+82} ${x} ${y}"/>
        ${leaf(x+side*3,y+75,side*(34+species*3),.65)}
        ${leaf(x,y+56,-side*37,.42)}`;
    });
    const blooms=points.map(([x,y],i)=>{
      const c=concepts[species*5+i];
      const print=`<g transform="translate(${x} ${y}) rotate(${(i%2?-1:1)*(i*3+7)})">${flower(c.stage,species)}${circle(0,0,33,'class="hit"')}</g>`;
      if(filter!==-1&&c.stage!==filter)return '<g opacity=".18">'+print+'</g>';
      const pin=`<g class="tag" transform="translate(${x+(i%2?-44:44)} ${y-14})">${circle(0,0,14)}<text y="4.5" text-anchor="middle">${i+1}</text></g>`;
      return group(c.id,c.name+" · "+stages[c.stage],print+pin,c.id===chosen);
    }).join("");
    return `<svg class="plant" viewBox="0 0 360 500" aria-label="Specimen of ${topics[species]}">
      <g fill="none" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round">
        ${stem}${branches}${leaf(190,384,-64,1.38)}${leaf(179,414,58,1.32)}${leaf(176,278,18,.93)}${leaf(169,180,-30,.84)}
        ${blooms}
      </g>
      <g class="scale" transform="translate(334 410)">${range(16,i=>`<path d="M0 ${i*4}h${i%5?-4:-10}"/>`)}<path d="M0 0v60"/></g>
    </svg>`;
  }
  return {sky,flow,herb};
})();
