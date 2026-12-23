/** Words as people type and say them, made comparable. */
import { numberAt, pieces } from './numbers.ts';

/** Lower case, without accents or punctuation. */
export const plain = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[’‘`]/g, "'").replace(/[^\p{L}\p{N}' ]+/gu, ' ').replace(/(^|\s)'+|'+(\s|$)/g, ' ').replace(/\s+/g, ' ').trim();

/** Edits between two words, for forgiving a slip of the finger. */
export function slips(a: string, b: string): number {
  if (a === b) return 0;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)); row = next; }
  return row[b.length]!;
}
export const near = (a: string, b: string) => a === b || (Math.min(a.length, b.length) > 4 && !/\d/.test(a + b) && slips(a, b) <= (Math.max(a.length, b.length) > 8 ? 2 : 1));
const undoubled = (s: string) => s.replace(/(\D)\1+/gu, '$1');
/** The same word with a letter doubled, or two letters the wrong way round. Safe to forgive: any other slip may make another word, like afferent and efferent. */
export const mistyped = (a: string, b: string) => a === b || (Math.min(a.length, b.length) > 3 && !/\d/.test(a + b) && (undoubled(a) === undoubled(b) || (a.length === b.length && slips(a, b) === 2 && [...a].some((c, i) => a.slice(0, i) + (a[i + 1] ?? '') + c + a.slice(i + 2) === b))));

const GREEK = 'αβγδεζηθικλμνξοπρστυφχψω', LETTERS = 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau upsilon phi chi psi omega'.split(' ');
/** A Greek letter on its own goes by its name: πr is "pi r". */
const named = (s: string) => s.replace(/(?<!\p{Script=Greek})[α-ω](?!\p{Script=Greek})/gu, (c) => LETTERS[GREEK.indexOf(c)] ?? c);

/** One word of a text. A number is one word however it is written: "two hundred and six" is 206. */
export interface Word { key: string; /** Which of the words between spaces it covers */ from: number; to: number }
export function wordsOf(text: string): Word[] {
  const p = pieces(text), signs = p.map((x) => x.s), found: Word[] = [];
  for (let i = 0; i < p.length;) {
    const { s, from, to } = p[i]!;
    if (s === '^' && (signs[i + 1] === '2' || signs[i + 1] === '3')) { found.push({ key: signs[i + 1] === '2' ? 'squared' : 'cubed', from, to }); i += 2; continue; }
    const n = s === 'second' ? null : numberAt(signs, i);
    if (n) { found.push({ key: n.nth ? (n.value === 2 ? 'second' : n.value + 'th') : String(n.value), from, to: p[n.end - 1]!.to }); i = n.end; continue; }
    const key = plain(named(s)); if (key) found.push({ key, from, to }); i++;
  }
  return found;
}
export const keysOf = (text: string) => wordsOf(text).map((w) => w.key);

const UNSURE = /\b(?:(?:do|did|ca)n'?t|do not|did not|cannot|can not) (?:\w+ )?(?:know|remember|recall)\b|\bnot (?:\w+ )?(?:sure|certain)\b/g;
/** Whether something is ruled out here: "not the first one", "it can't be the Sun", "anything but dust". Then having the words of an answer in it says nothing. Being unsure rules nothing out. */
export const denies = (text: string) => /\b(?:not|never|neither|nor|cannot|anything but|rather than|instead of|rules? out|ruled out|(?:is|are|was|were|does|do|did|ca|wo|could|would|should|has|have|had)n'?t)\b/.test(plain(text).replace(UNSURE, ' '));

// ── Sounds ───────────────────────────────────────────────────────────────────

/** Words that sound the same. Whoever writes down what was said may pick either. Letters and figures are here by their names. */
const ALIKE = `1 won|2 to too|4 for fore|6 sicks|8 ate|3 free|4th forth|a eh|b be bee|c see sea|d dee|f eff|g gee|i eye aye|j jay|k kay|l el ell|m em|n en|o oh owe|p pea pee|q queue cue|r are|s ess|t tea tee|u you ewe|v vee|w double-u|x ex|y why|z zee zed|pi pie
air heir ere|aisle isle i'll|allowed aloud|altar alter|ant aunt|arc ark|ascent assent|aural oral|bail bale|ball bawl|band banned|bare bear|baron barren|base bass|beach beech|bean been|beat beet|bell belle|berry bury|berth birth|billed build|blew blue|boar bore|board bored|bold bowled|bolder boulder|bough bow|boy buoy|brake break|bread bred|brews bruise|bridal bridle|broach brooch|but butt|buy by bye|bight bite byte|canon cannon|canvas canvass|carat carrot caret|cast caste|cede seed|ceiling sealing|cell sell|cellar seller|censor sensor|cent scent sent|cereal serial|chews choose|choir quire|chord cord cored|chute shoot|cite sight site|claws clause|climb clime|coarse course|colonel kernel|complement compliment|council counsel|creak creek|crews cruise|currant current|cygnet signet|cymbal symbol|dam damn|days daze|dear deer|dense dents|dew do due|die dye|dire dyer|discreet discrete|doe dough|done dun|draft draught|dual duel|earn urn|earl irl|fair fare|faint feint|fate fete|faun fawn|feat feet|find fined|fir fur|flair flare|flea flee|flew flu flue|floe flow|flour flower|foul fowl|friar fryer|gait gate|gamble gambol|genes jeans|gilt guilt|gnu knew new|grate great|grease greece|groan grown|guessed guest|guise guys|hail hale|hair hare|hall haul|hangar hanger|hart heart|hay hey|heal heel he'll|hear here|heard herd|higher hire|him hymn|hoarse horse|hole whole|holey holy wholly|hour our|idle idol idyll|ileum ilium|in inn|its it's|key quay|knead need|knight night|knit nit|knot not|know no|knows nose|lain lane|lead led|leak leek|lessen lesson|levee levy|liar lyre|lie lye|links lynx|lion lyon|load lode|loan lone|loot lute|made maid|mail male|main mane maine|manner manor|marshal martial|maze maize|meat meet mete|medal meddle|metal mettle|might mite|mind mined|miner minor|moan mown|moat mote|moose mousse|morning mourning|muscle mussel|mustard mustered|naval navel|none nun|one's once|or oar ore o'er|paced paste|packed pact|pail pale|pain pane|pair pare pear|palate palette pallet|passed past|patience patients|pause paws|peace piece|peak peek pique|peal peel|pearl purl|pedal peddle|peer pier|plain plane|pleas please|plum plumb|pole poll|poor pore pour|pray prey|presence presents|pride pried|principal principle|prince prints|prise prize|profit prophet|rain reign rein|raise rays raze|rap wrap|read red|real reel|reed rheid|rest wrest|right rite write|ring wring|road rode|roe row|role roll|root route|rose rows|rote wrote|rough ruff|rouse rows|rung wrung|rye wry|sail sale|sauce source|scene seen|scull skull|seam seem|sear seer|seas sees seize|serf surf|serge surge|sew so sow|shear sheer|shoe shoo|side sighed|sign sine|sleigh slay|sole soul|some sum|son sun|spade spayed|staid stayed|stair stare|stake steak|stationary stationery|steal steel|stile style|storey story|straight strait|suite sweet|sword soared|tacks tax|tail tale|taught taut|team teem|tear tier|teas tease|tern turn|their there they're|threw through|throne thrown|throes throws|thyme time|tic tick|tide tied|tire tyre|toad towed|toe tow|told tolled|ton tun|trussed trust|vain vane vein|vale veil|vial vile|wade weighed|waist waste|wait weight|waive wave|war wore|ware wear where|warn worn|way weigh whey|we wee|weak week|weather whether|weave we've|weed we'd|weir we're|weld welled|wet whet|which witch|while wile|whine wine|whirled world|whirl whorl|white wight|whose who's|wood would|yoke yolk|yore your you're|yule you'll
alfa alpha|juliett juliet juliette|kebec quebec|xray exray|mike mic mick|papa pappa poppa|lima leema|echo ecko|golf gulf|zulu zooloo|whiskey whisky`;
const SOUND = new Map(ALIKE.split(/[|\n]/).flatMap((group) => { const [first, ...rest] = group.split(' '); return [first!, ...rest].map((w) => [undoubled(w), undoubled(first!)] as const); }));
const sound = (key: string) => { const k = undoubled(key); return SOUND.get(k) ?? k; };
/** Whether two words sound the same said aloud. */
export const sounds = (a: string, b: string) => a === b || sound(a) === sound(b);
/** Whether two texts sound the same said aloud, wherever the gaps between words were heard: "trunk less" and "trunkless". */
export const saidAlike = (a: string, b: string) => { const x = keysOf(a), y = keysOf(b), whole = (k: string[]) => undoubled(k.map(sound).join('')); return x.length > 0 && whole(x) === whole(y); };

/** The hard sounds of some words, in order: enough to notice that "hand lens razor" is "Hanlon's razor". */
const bones = (s: string) => keysOf(s).filter((w) => !/^(the|an?|um+|uh+)$/.test(w)).join('').replace(/[^a-z]/g, '').replace(/igh/g, 'i').replace(/ph/g, 'f').replace(/[ck]h|ck|[cq](?![eiy])/g, 'k').replace(/c/g, 's').replace(/x/g, 'ks').replace(/v/g, 'f').replace(/[zj]/g, 's').replace(/b/g, 'p').replace(/d/g, 't').replace(/g/g, 'k').replace(/m/g, 'n').replace(/[aeiouyhw]/g, '').replace(/(.)\1+/g, '$1');
/** Whether something said may be this, heard badly. A hint for a reader, never a judgement: efferent sounds much like afferent too. A letter is all there is to "vitamin D", so there it is no hint. */
export const soundsNear = (a: string, b: string) => { const x = bones(a), y = bones(b); return !/\b[b-z]\b/i.test(a) && Math.min(x.length, y.length) > 2 && slips(x, y) <= (Math.max(x.length, y.length) > 3 ? 1 : 0); };
