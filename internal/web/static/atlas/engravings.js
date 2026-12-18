// Atlas plates. Every composition occupies a 160 × 100 print area.
// Reserve a four-unit bleed for stroke caps and rotated leaves.
// The geometry and inks are local. No learner text enters SVG markup.
window.atlasPlate = (() => {
  const repeat=(n,fn)=>Array.from({length:n},(_,i)=>fn(i)).join("");
  const path=(d,fill="none",w=1.15)=>`<path d="${d}" fill="${fill}" stroke-width="${w}"/>`;
  const oval=(x,y,a,b=a,fill="none",w=1.15)=>`<ellipse cx="${x}" cy="${y}" rx="${a}" ry="${b}" fill="${fill}" stroke-width="${w}"/>`;
  const group=(x,y,art,extra="")=>`<g transform="translate(${x} ${y}) ${extra}">${art}</g>`;
  const around=(n,x,y,fn)=>repeat(n,i=>group(x,y,fn(i),`rotate(${360*i/n})`));
  const ink="currentColor", paper="var(--paper)", shade="url(#etch)", dark="url(#deep)", dots="url(#screen)";
  const rays=(x,y,r,count=60)=>around(count,x,y,i=>path(`M0 -${r}v${i%5?3:7}`,ink,i%5?.75:1.6));
  const star=(x,y,s)=>group(x,y,path("M0-8 1-1 6 0 1 1 0 8-1 1-6 0-1-1Z",ink,.5),`scale(${s})`);
  const base=(x,y,width)=>group(x,y,repeat(5,i=>oval(0,0,width-i*5,3.5-i*.65,"none",.5)));
  function cog(x,y,r,n){
    return group(x,y,oval(0,0,r,r,dark)+around(n,0,0,()=>path(`M-2 -${r-2}v-5h4v5`,ink,.5))+
      oval(0,0,r*.77,r*.77,paper)+around(6,0,0,()=>path(`M0 0v-${.77*r}`,ink,2))+
      oval(0,0,r*.32,r*.32,shade)+oval(0,0,1.6,1.6,ink));
  }
  function pillar(x,y,scale=1){
    return group(x,y,path("M-7 0H7L9 59H-9Z",shade)+repeat(5,i=>path(`M${i*2.7-5.4} 1l${i-2} 57`,ink,.9))+
      path("M-11-6H11V-3L7 1H-7L-11-3ZM-9 57H9L11 60V63H-11V60Z",paper)+
      path("M-11-3H11M-10 60H10M-8 55H8M-7 3H7",ink,1.7),`scale(${scale})`);
  }
  const plates={
    astrolabe:()=>base(81,94,37)+path("M77 72H85L88 88Q102 89 103 93H59Q61 89 74 88Z",dark)+
      group(80,46,oval(0,0,41,41,shade)+oval(0,0,37,37,paper)+oval(0,0,35)+
      repeat(5,i=>oval(0,0,4+i*6,35,"none",.85))+repeat(4,i=>oval(0,0,35,4+i*7,"none",.85))+
      path("M0-46V46M-36 0H36",ink,1.8)+group(0,0,oval(0,0,51,9)+oval(0,0,51,12)+
      path("M-51 0C-51 16 51 16 51 0 51 11-51 11-51 0Z",ink),"rotate(48)"),"rotate(-24)")+
      star(25,25,.9)+star(135,61,.8)+star(125,12,.48),
    fern:()=>path("M32 94Q55 38 124 7M34 94Q83 48 142 54",ink,1.8)+
      repeat(13,i=>{
        const t=i/13,x=32+46*t+46*t*t,y=94-112*t+25*t*t,s=Math.sin(Math.PI*(t+.08))*.74+.28;
        return group(x,y,[-1,1].map(side=>group(0,0,
          path("M0 0Q-11-11-34-17Q-19-1 0 0Z",shade)+path("M-2-1L-30-15",ink,.8)+
          repeat(7,k=>path(`M${-4-k*3} ${-2-1.5*k}l-1-4m1 4-6 1`,"none",.55)),
          `scale(${side} 1)`)).join(""),`rotate(${25+t*42}) scale(${s})`)
      })+repeat(9,i=>group(43+i*11,85-i*7+.4*i*i,path("M0 0Q7-9 18-3Q10 1 0 0Z",dark)+path("M1 0Q4 6 14 9Q8 0 1 0Z",shade),`rotate(${-32+i*5})`)),
    brain:()=>path("M87 60Q79 74 93 93L79 94Q70 74 52 68Z",shade)+oval(104,69,22,13,dark)+
      path("M37 70Q18 69 25 51Q19 42 30 32Q31 18 47 18Q55 6 70 11Q87 3 97 13Q114 11 121 25Q137 31 134 42Q148 60 126 68Q110 74 94 62Q81 60 67 75Q51 85 37 70Z",dots,1.7)+
      path("M26 53Q42 37 50 49T73 45Q87 34 102 41T125 40M45 76Q51 58 65 59T87 49Q95 44 106 51T134 49M30 34Q38 22 53 32Q58 42 68 33T88 28M47 18Q72 10 73 29M102 40Q115 23 97 13M96 29Q79 20 87 12M124 29Q118 30 118 40M65 58Q72 51 64 50M35 60Q41 48 51 60M39 69Q30 65 34 59M93 62Q101 55 109 62T125 59M59 68Q71 69 82 56M61 30Q60 20 51 21M78 38Q73 36 79 33", "none",2.3)+
      path("M26 47Q40 30 53 43T75 39M43 65Q47 53 58 54M66 16Q73 18 76 25M108 19Q117 28 109 35M38 31Q49 28 55 36M78 18Q87 33 99 33M88 42Q106 47 118 50M108 67Q123 69 131 62","none",.8),
    lyre:()=>base(80,92,43)+path("M49 18Q23 49 50 71L68 87H92L110 71Q137 49 111 18Q126 53 99 64L80 70L61 64Q34 53 49 18Z",dark,1.8)+
      path("M36 27Q39 7 54 11Q67 14 57 26L54 17Q44 13 36 27ZM124 27Q121 7 106 11Q93 14 103 26L106 17Q116 13 124 27Z",shade)+
      path("M43 24H117V29H43Z",shade)+repeat(9,i=>path(`M${52+i*7} 20l${8-i*2} 57`,ink,1)+oval(52+i*7,21,1.5,1.5,ink))+
      path("M51 63Q80 73 109 63L97 85Q80 94 63 85Z",shade)+path("M58 70Q80 78 102 70M61 78Q80 84 99 78",ink,1.5),
    temple:()=>path("M17 90H144M20 88H140V84H20ZM26 84H134V80H26Z",shade)+
      repeat(6,i=>pillar(35+i*18,37,.68))+
      path("M24 25L80 5L136 25V29H24ZM28 30H132V37H28Z",shade,1.5)+
      path("M36 24L80 9L124 24ZM30 33H130",dark)+repeat(14,i=>path(`M${31+i*7.5} 30v7`,ink,2))+oval(80,18,5,5,paper)+star(80,18,.5),
    prism:()=>path("M77 8L26 84H109L132 70L99 10Z",paper,1.6)+
      path("M77 8L109 84L132 70L99 10ZM77 8L99 10L132 70",shade)+
      path("M26 84L50 70H132L109 84Z",dots)+path("M50 70L99 10",ink,.8)+
      repeat(7,i=>path(`M4 ${47+i*.65}L52 ${44+i*.85}L94 ${45+i*1.6}L154 ${21+i*8}`,"none",1.1))+
      star(53,45,.92)+star(95,50,1.25),
    abacus:()=>group(80,50,path("M-55-34H55V34H-55ZM-49-28H49V28H-49Z",dark)+path("M-49-28H49V28H-49Z",paper)+
      repeat(5,i=>path(`M-49 ${-22+i*11}h98`,ink,1.6)+repeat(8,j=>oval(-42+j*8+(j>=[3,6,1,4,5][i]?28:0),i*11-22,3.5,5,j%3===0?dark:shade)))+
      path("M-55 34L-50 39H60V-29L55-34V34ZM55 34L60 39",shade),"rotate(-9)"),
    vessel:()=>base(80,94,40)+path("M60 21C20 4 20 62 62 53L56 45Q28 43 38 26Q43 20 59 30ZM100 21C140 4 140 62 98 53L104 45Q132 43 122 26Q117 20 101 30Z",dark)+
      path("M55 10H105Q108 16 99 17C87 39 134 39 104 72Q86 88 101 92H59Q74 88 56 72C26 39 73 39 61 17Q52 16 55 10Z",shade,1.5)+
      path("M56 15H104M60 31H100M48 46Q80 52 112 46M50 62Q80 68 110 62M61 78Q80 81 99 78",ink,3)+
      repeat(8,i=>path(`M${49+i*8} ${49+3*Math.sin(i*.43)}l4 9 4-9`,ink,1)),
    books:()=>repeat(4,j=>group(80+[0,8,-4,3][j],78-j*19,
      path("M-50-7H30L49-14H-32Z",dots)+path("M-50-7Q-61 0-50 7H30V-7Z",dark)+path("M30-7L49-14V0L30 7Z",shade)+path("M-37-7V7M15-7V7",paper,3)+path("M-28-3H6V3H-28Z",paper),"rotate(-2)")),
    automaton:()=>base(76,91,50)+cog(58,54,30,18)+cog(109,34,20,13)+cog(105,73,12,8)+path("M58 54L109 34 105 73Z","none",2)+oval(58,54,4,4,paper),
    target:()=>base(78,95,44)+path("M59 66L48 91H56L70 66ZM93 66L105 91H111L104 64Z",dark)+
      repeat(7,i=>oval(79,43,40-i*6,37-i*5.5,i%2?shade:paper))+path("M79 43L142 8M126 17L133 6M131 14L143 14",ink,2)+oval(79,43,3,3,ink),
    balance:()=>path("M59 89L75 80L78 12H82L85 80L101 89Z",shade)+path("M25 32L135 19M59 90H101",ink,3)+oval(80,25,5,5,paper)+star(80,9,.8)+
      [0,1].map(i=>group(29+i*102,32-i*12,path("M0 0L-23 41H23ZM0 0V41")+path("M-23 41Q0 68 23 41Z",dark))).join(""),
    pulley:()=>path("M55 93V39A25 25 0 0 1 105 39V80M51 93V39A29 29 0 0 1 109 39V80", "none",2)+
      path("M65 44V9Q80 1 95 9V44Z",shade)+oval(80,39,24,24,dark)+oval(80,39,20,20,paper)+rays(80,39,18,30)+oval(80,39,8,8,shade)+
      path("M55 77Q68 66 63 60Q57 57 55 61Q50 51 46 58Q41 69 55 77ZM96 79H118L123 94H91Z",shade),
    section:()=>repeat(7,i=>oval(79,50,44-i*6,44-i*6,i%2?dark:paper))+
      path("M79 50V2L132 47Z",paper,3)+path("M79 50V6M79 50L123 48",ink,1.8)+repeat(6,i=>path(`M${86+i*6} 46L${103+i*5} ${9+i*5}`,"none",.7)),
    triangle:()=>group(75,52,path("M-15-11H22V37H-15ZM-15-11L-63-11V37H-15ZM-15-11L33-48 70 0 22 37Z",shade)+
      path("M-15-11H22V37Z",paper)+path("M-15-11H-6V-2H-15ZM-63 37L-15-11M33-48L22 37M-63-11L22 37")+
      repeat(5,i=>path(`M-63 ${i*9.6-11}h48M${-63+i*9.6} -11v48`,"none",.6)),"scale(.93)"),
    shell:()=>repeat(22,i=>group(80,51,path("M-4 0Q-41-18-44 3Q-40 17-4 0Z",i%2?shade:dots),"rotate("+(i*18)+") scale("+(1-i*.034)+")"))+oval(80,51,7,7,dark),
    column:()=>pillar(80,15,1.18)+path("M53 92H107V88H53ZM54 8H106V13H54Z",shade)+[57,103].map(x=>oval(x,17,9,9,shade)+oval(x,17,6)+oval(x,17,3,3,ink)).join(""),
    sundial:()=>oval(80,66,66,26,dark)+oval(80,62,66,26,paper)+group(80,62,rays(0,0,63,72),"scale(1 .37)")+
      path("M36 67L84 8V62ZM84 62L137 68L36 67Z",shade)+star(121,18,1.2),
    tower:()=>path("M36 93H123L103 86L91 25H69L57 86Z",shade)+path("M62 26V22H98V26ZM69 22V12L80 4L91 12V22ZM69 12H91",dark)+oval(80,17,4,4,paper)+
      repeat(6,i=>path(`M${68-i*2} ${33+i*9}l${25+i*4} -6`,ink,2.5))+path("M69 16L6 5 6 27ZM91 16L154 5 154 27Z",dots),
    waves:()=>oval(82,34,27,27,shade)+repeat(14,i=>path(`M8 ${45+i*3.6}q13 -16 24 0t24 0t24 0t24 0t24 0t24 0`,"none",i%4?1:2.1)),
    crystal:()=>repeat(5,i=>group(80,88,path("M-11 0V-52L0-68L11-52V0Z",paper)+path("M-11-52L0-44V0H-11ZM0-68V-44L11-52Z",shade),`rotate(${(i-2)*22}) scale(1 ${1.2-Math.abs(i-2)*.18})`))+path("M42 90H118",ink,2),
    arch:()=>path("M24 91V53A56 48 0 0 1 136 53V91H109V53A29 26 0 0 0 51 53V91Z",shade)+
      group(80,53,repeat(17,i=>group(0,0,path("M-29 0H-56",ink,1.2),`rotate(${i*11.25})`)),"scale(1 .86)")+
      repeat(2,i=>group(21+i*85,53,repeat(5,j=>path(`M2 ${9*j}h29`,ink,j?1:3)))),
    saturn:()=>group(80,50,oval(0,0,74,18)+oval(0,0,68,15)+oval(0,0,34,34,shade)+
      repeat(5,i=>path(`M-29 ${-16+i*7}q27 9 59 0`,"none",2))+
      path("M-74 0C-74 25 74 25 74 0C74 14-74 14-74 0Z",dark),"rotate(-20)")+star(31,14,1)+star(130,81,.7),
    rose:()=>around(16,80,50,i=>path(`M0 0Q-12 -30 0 -44Q12 -30 0 0Z`,i%2?dots:shade))+oval(80,50,11,11,dark)+star(80,50,.9)
  };
  return key=>`<svg viewBox="-4 -4 168 108" class="engraving" data-art="${key}" aria-hidden="true" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" fill="none">${plates[key]()}</svg>`;
})();
