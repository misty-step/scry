// Fictional learner. Every display reads this same event sequence. A dash
// carries the previous state forward. Nothing here grades a learner.
const collection = (() => {
  const topics = ["Memory", "Astronomy", "Botany", "Navigation", "Poetry", "Reasoning"];
  const dates = ["Nov 12","Nov 19","Nov 26","Dec 3","Dec 10","Dec 17"];
  const stages = ["Queued","Learning","Mastering"];
  // A = almost, X = missed, R = correct, M = correct with durable recall.
  const entries = [
    ["Cue-only recall","Why hide the answer when predicting later recall?","Seeing it makes it feel familiar. A bare cue makes me try to retrieve it.","Waiting gives me time to forget.","-A---R"],
    ["Spacing","How can you spread three reviews over a week?","I can come back on Monday, Wednesday and Sunday.","Three times on Monday.","AR-M--"],
    ["Retrieval practice","What can you do before opening your notes?","Try to explain the idea from memory first.","Read the heading twice.","R-R-M-"],
    ["Interference","Why might yesterday’s password come to mind instead of today’s?","The older memory competes with the new one.",["I wasn’t concentrating.","The old password is still easy to remember."],"---X-A"],
    ["Memory palaces","How could your hallway help you remember a list?","Give each item a familiar location, then walk the route in my head.","","------"],

    ["Polaris","Facing Polaris, which way are you looking?","Almost due north.","East, where the stars rise.","X-R--M"],
    ["Parallax","Why does a nearby star shift against distant stars over the year?","Earth moves around the Sun, changing our viewpoint.","The star orbits us.","-X-R--"],
    ["Lunar phases","Why does the Moon appear half lit at first quarter?","We see half of its sunlit side from here.",["We see only part of the bright side.","Earth casts a shadow over half of it."],"--A-X-"],
    ["The ecliptic","What path does the Sun appear to trace among the stars in a year?","The ecliptic.","","------"],
    ["Light travel","What are we seeing when we look at a star ten light-years away?","The light it sent out ten years ago.","The star as it is today.","-RR--M"],

    ["Phototropism","Which way does a shoot bend by a window?","Toward the light.","Toward the warmest wall.","R--R-M"],
    ["Seed dormancy","What can keep a living seed from sprouting in favorable conditions?","It can still be dormant.","It must be dead.","----X-"],
    ["Stomata","What can a leaf close to reduce water loss?","Its pores, the stomata.","Its veins.","A--RM-"],
    ["Phyllotaxis","What does phyllotaxis describe?","How leaves are arranged on a stem.","","------"],
    ["Pollination","What moves from an anther to a stigma?","Pollen.","Seeds.","--X-R-"],

    ["Latitude","Which coordinate measures distance north or south in degrees?","Latitude.","Longitude.","R-R-M-"],
    ["Dead reckoning","How can you estimate position without a fresh landmark?","Start at the last fix and use speed, time and direction.","I’d check the compass.","--A--R"],
    ["Bearings","What compass bearing points east?","Ninety degrees.","Zero degrees.","-R--M-"],
    ["Contour lines","What do closely spaced contours on a map tell you?","The slope is steep.","","------"],
    ["Triangulation","Why take a second bearing to another landmark?","The two lines can intersect at my position.","To check the compass.","---A--"],

    ["Metaphor","In ‘time is a river,’ what gives time its shape?","The river. I imagine time flowing in one direction.","It’s a simile.","-R-R-M"],
    ["Enjambment","What happens when a sentence runs past a line break?","The thought continues into the next line.","You stop at the end of the line.","---X-R"],
    ["Meter","What feature of verse do you hear in a repeating pattern of stresses?","Its meter.","The rhyme.","A-RM--"],
    ["Caesura","What is a marked pause inside a line of verse called?","A caesura.","","------"],
    ["Anaphora","What repeats in ‘We sailed at dawn. We sailed alone.’?","The opening words of each sentence.",["I hear the word ‘we’ twice.","Both lines open with the same pronoun."],"--A--A"],

    ["Base rates","What should you check before deciding a rare event is likely?","How often it happens in the relevant population.","How surprising it sounds.","-A-R--"],
    ["Counterexamples","How many black swans would refute ‘all swans are white’?","Just one.","I’d want a large sample.","RR--M-"],
    ["Anchoring","Why might the first price you see affect your offer?","It gives me a starting point that pulls my estimate toward it.","","------"],
    ["Inversion","How could you use inversion to plan a voyage?","List what would sink the voyage, then guard against those risks.","Reverse the route.","--X-R-"],
    ["Selection bias","What is missing from a study of only the ships that returned?","The ships lost at sea. We miss the failures.","How far each ship went.","----A-"]
  ];
  // Earlier successes are deliberately expressed differently from later ones.
  const firstRecall={
    1:"Three shorter sessions on separate days.",
    2:"Close the book and see what comes back.",
    5:"North.",
    9:"An image from a decade ago.",
    10:"It grows toward the window.",
    12:"The stomata close.",
    15:"Latitude measures how far north or south I am.",
    17:"East is 90°.",
    20:"A river represents time passing.",
    22:"The pattern of beats is meter.",
    26:"A single black swan is enough."
  };
  const concepts = entries.map(([name,question,answer,attempt,sequence],id) => {
    let stage=0;
    const events=[], levels=[];
    [...sequence].forEach((code,day)=>{
      if(code!=="-"){
        const right=code==="R" || code==="M";
        stage=code==="M" ? 2 : 1;
        const said=right ? ((stage===1 && firstRecall[id])||answer) : Array.isArray(attempt)?attempt[events.length]:attempt;
        events.push({day, right, stage, said,
          verdict:right ? "Correct" : code==="X" ? "Missed" : "Almost"});
      }
      levels.push(stage);
    });
    return {id, topic:Math.floor(id/5), name,question,answer,events,levels,stage};
  });
  // A connection has a reason. No inference of mastery travels along it.
  const threads = [
    [0,2,"A prediction becomes more informative when you actually try to remember."],
    [2,4,"Retrieving a list is easier when each item has its own place."],
    [4,15,"A route through familiar places needs a way to locate each stop."],
    [15,5,"In the northern hemisphere the height of Polaris gives a clue to latitude."],
    [5,17,"A star can give you a direction even without a compass."],
    [17,19,"One direction gives a line. A second one can give a position."],
    [19,6,"Two viewpoints let us judge distances we cannot walk."],
    [6,9,"Distance in the night sky turns into a journey through time."],
    [9,20,"A journey gives an abstract idea like time a physical shape."],
    [20,21,"A river can flow over an edge. So can a sentence."],
    [21,23,"The break on the page and the pause in your voice can fall in different places."],
    [23,22,"A pause cuts across the rhythm your ear expects."],
    [22,13,"A repeating pattern can live in a line of verse or on a stem."],
    [13,10,"Where a leaf sits can change how much light it catches."],
    [10,8,"A shoot follows light from a source whose place in the sky changes."],
    [8,7,"Track the angle between the Sun and Moon and you can follow the lunar cycle."],
    [7,26,"Look for a daytime Moon to challenge the claim that the Moon only appears at night."],
    [26,28,"One way to test an idea is to imagine how it could fail."],
    [28,29,"A good account of a voyage needs the ships that never came home."],
    [29,25,"Leave out failures and even the starting odds will be wrong."],
    [25,27,"A starting number can guide judgment or distort it."],
    [27,16,"At sea, an error in your starting point travels with you."],
    [16,18,"A position estimate becomes useful when you can place it on a chart."],
    [18,12,"The slope of land can affect how much water reaches a plant."],
    [12,11,"Leaves and seeds have different ways to wait out dry conditions."],
    [11,14,"Before a seed can wait for rain, a flower has work to do."],
    [14,24,"Picture a bee returning to a flower. A poet can return to a phrase."],
    [24,1,"Repetition can be immediate or spread across time."],
    [1,3,"Separating similar material gives you a chance to tell the memories apart."],
    [3,0,"When two answers compete, try a cue that singles out just one."],
    [0,27,"Seeing an answer first can bias how easy you expect recall to be."],
    [4,20,"Both give an invisible idea a physical home."],
    [5,4,"The sky and a familiar room both offer landmarks worth remembering."]
  ];
  const fixes = [
    ["Why are delayed cue-only judgments more accurate, and who coined the term?","Why hide the answer when predicting later recall?","Who introduced the term ‘judgment of learning’?"],
    ["Which star marks north, and how far away is it?","Facing Polaris, which way are you looking?","How far from Earth is Polaris?"],
    ["Which way does a stem bend and what hormone is involved?","Which way does a shoot bend by a window?","Which plant hormone helps a shoot bend toward light?"],
    ["What do latitude and longitude each measure?","Which coordinate measures distance north or south in degrees?","Which coordinate measures distance east or west in degrees?"],
    ["Identify the metaphor and name the meter.","What does the river stand for?","Which pattern of stresses do you hear?"],
    ["Define a base rate and give an example of selection bias.","What is the starting frequency of the event?","Who was left out of the sample?"]
  ];
  return {topics, dates, stages, concepts, threads, fixes};
})();
