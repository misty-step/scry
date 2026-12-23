/** Words as someone would say them. A voice reads "74 °C" as letters and "10⁹" as a hundred and nine, so signs are written out first. */
const UP: Record<string, string> = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁺': '+', '⁻': '-', 'ⁿ': 'n' };
const DOWN: Record<string, string> = { '₀': '0', '₁': '1', '₂': '2', '₃': '3', '₄': '4', '₅': '5', '₆': '6', '₇': '7', '₈': '8', '₉': '9', 'ₙ': 'n' };
const PARTS: Record<string, string> = { '½': 'a half', '1/2': 'a half', '⅓': 'a third', '1/3': 'a third', '⅔': 'two thirds', '2/3': 'two thirds', '¼': 'a quarter', '1/4': 'a quarter', '¾': 'three quarters', '3/4': 'three quarters', '⅕': 'a fifth', '⅛': 'an eighth' };
/** What a unit is called: one of them, and more than one when that is not just an s. */
const UNITS: Record<string, [string, string?]> = {
  '°C': ['degree Celsius', 'degrees Celsius'], '°F': ['degree Fahrenheit', 'degrees Fahrenheit'], '°': ['degree'], km: ['kilometre'], m: ['metre'], cm: ['centimetre'], mm: ['millimetre'], 'µm': ['micrometre'], 'μm': ['micrometre'], nm: ['nanometre'], mi: ['mile'], ft: ['foot', 'feet'],
  kg: ['kilogram'], g: ['gram'], mg: ['milligram'], 'µg': ['microgram'], 'μg': ['microgram'], lb: ['pound'], oz: ['ounce'], t: ['tonne'], L: ['litre'], l: ['litre'], ml: ['millilitre'], mL: ['millilitre'], s: ['second'], ms: ['millisecond'], min: ['minute'], h: ['hour'], hr: ['hour'],
  Hz: ['hertz', 'hertz'], kHz: ['kilohertz', 'kilohertz'], MHz: ['megahertz', 'megahertz'], GHz: ['gigahertz', 'gigahertz'], V: ['volt'], kV: ['kilovolt'], W: ['watt'], kW: ['kilowatt'], MW: ['megawatt'], J: ['joule'], kJ: ['kilojoule'], N: ['newton'], Pa: ['pascal'], kPa: ['kilopascal'], eV: ['electronvolt'], ly: ['light year'], kB: ['kilobyte'], MB: ['megabyte'], GB: ['gigabyte'], TB: ['terabyte'], dB: ['decibel'],
};
const UNIT = Object.keys(UNITS).sort((a, b) => b.length - a.length).join('|'), called = (unit: string, one: boolean) => { const [single, many = single + 's'] = UNITS[unit]!; return one ? single : many; };
const power = (n: string) => (n === '2' ? ' squared' : n === '3' ? ' cubed' : ` to the ${n.replace(/^-/, 'minus ')}`);
const raised = (marks: string) => power([...marks].map((c) => UP[c]).join(''));

const SAID: [RegExp, string][] = [
  [/\be\.g\.,?/gi, 'for example'], [/\bi\.e\.,?/gi, 'that is'], [/\betc\./gi, 'and so on'], [/\bvs\b\.?|\bv\.(?=\s[A-Z])/g, 'versus'], [/(^|\s)ca?\.\s?(?=\d)/g, '$1around '], [/\bapprox\.(?=\s|\d)/gi, 'about'],
  [/\s*(?:<->|<=>|↔|⇌|⟷)\s*/g, ' both ways to '], [/\s*(?:->|=>|→|⟶|⇒|➜)\s*/g, ' becomes '], [/\s*(?:←|<-)\s*/g, ' comes from '], [/↑/g, 'up '], [/↓/g, 'down '],
  [/[≈~]\s?(?=[\d$£€])/g, 'about '], [/\s*≈\s*/g, ' is about '], [/\s*≠\s*/g, ' is not '], [/\s*(?:≥|>=)\s*/g, ' at least '], [/\s*(?:≤|<=)\s*/g, ' at most '], [/\s>\s/g, ' is more than '], [/\s<\s/g, ' is less than '], [/<(?=\s?\d)/g, 'less than '], [/>(?=\s?\d)/g, 'more than '],
  [/\s*±\s*/g, ' plus or minus '], [/([\d)])\s*[×✕]\s*(?=[\d(])/g, '$1 times '], [/(\d)\s*÷\s*(?=\d)/g, '$1 divided by '], [/\s=\s/g, ' equals '], [/\s\+\s/g, ' plus '], [/√\s?/g, 'the square root of '], [/∞/g, 'infinity'], [/π/g, 'pi'], [/Δ(?=\w)/g, 'delta '], [/\s&\s/g, ' and '], [/№\s?/g, 'number '], [/♭/g, ' flat'], [/♯/g, ' sharp'],
  [/\b(\d{1,3})[\u00a0\u202f\u2009 ](?=\d{3}(?!\d))/g, '$1,'],
];

export function speakable(text: string): string {
  // What is there only for the eye.
  let s = text.normalize('NFC').replace(/_{2,}|\.{4,}/g, ' blank ').replace(/```[\s\S]*?```/g, ' ').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/https?:\/\/(?:www\.)?([^\s/)]+)\S*/g, '$1').replace(/^\s*(?:#{1,6}|[-*•])\s+/gm, '').replace(/\*\*|`|~~/g, '').replace(/(^|\s)[*_](\S[^*_\n]*)[*_](?=\W|$)/g, '$1$2').replace(/\p{Extended_Pictographic}\uFE0F?/gu, '');
  for (const [from, to] of SAID) s = s.replace(from, to);
  s = s.replace(/(\d?)(\s?)([½⅓⅔¼¾⅕⅛]|\b(?:1\/2|1\/3|2\/3|1\/4|3\/4)\b(?!\/))/g, (_, whole: string, gap: string, part: string) => (whole ? `${whole} and ` : gap) + PARTS[part]!);
  // Formulas: H₂O, SO₄²⁻, Na⁺. Then powers of numbers, so that a unit after one is still seen: 10⁻⁹ m.
  s = s.replace(/([A-Za-z)\]])([₀-₉ₙ]+)/g, (_, a: string, n: string) => `${a} ${[...n].map((c) => DOWN[c]).join('')} `).replace(/([\w)\]])\s?([¹²³⁴⁵⁶⁷⁸⁹]?)([⁺⁻])(?![⁰¹²³⁴⁵⁶⁷⁸⁹])/g, (_, a: string, n: string, sign: string) => `${a} ${n ? UP[n] + ' ' : ''}${sign === '⁺' ? 'plus' : 'minus'}`);
  s = s.replace(/(?<=\d)[⁺⁻]?[⁰¹²³⁴⁵⁶⁷⁸⁹ⁿ]+/g, raised).replace(/(?<=\w)\^\(?(-?\w+)\)?/g, (_, n: string) => power(n));
  s = s.replace(new RegExp(`(-?[\\d.,]*\\d)(\\s?)(${UNIT})(?:/(${UNIT}))?([²³])?(?![\\w°²³])`, 'g'), (as, n: string, gap: string, unit: string, per: string | undefined, up: string | undefined) =>
    unit === 's' && !gap && !per ? as : `${n} ${up && !per ? (up === '²' ? 'square ' : 'cubic ') : ''}${called(unit, /^-?1$/.test(n))}${per ? ' per ' + called(per, true) + (up ? power(UP[up]!) : '') : ''}`);        // 1990s is not 1990 seconds
  s = s.replace(new RegExp(`(?<![\\w°])(km|m|mi|mg|g|kg)/(h|s|L|l|min)(?!\\w)`, 'g'), (_, unit: string, per: string) => `${called(unit, false)} per ${called(per, true)}`).replace(/[⁺⁻]?[⁰¹²³⁴⁵⁶⁷⁸⁹ⁿ]+/g, raised);
  s = s.replace(/(\d)\s?%/g, '$1 percent').replace(/(^|[\s(])[-−](?=\d)/g, '$1minus ');
  // 1914–18 and 5–10 are "to". A dash between words is a pause.
  s = s.replace(/(\d{2})(\d{2})\s?[–-]\s?(\d{2})(?!\d)/g, '$1$2 to $1$3').replace(/(\d)\s?–\s?(?=\d)/g, '$1 to ').replace(/(\d{4})\s?-\s?(?=\d{4}(?!\d))/g, '$1 to ').replace(/\s*[—–]\s*/g, ', ');
  return s.replace(/\s*\n\s*\n\s*/g, '. ').replace(/\s*\n\s*/g, ', ').replace(/([.!?:;,])\s*[,.]+(?=\s|$)/g, '$1').replace(/\s+([,.;:!?)])/g, '$1').replace(/\s+/g, ' ').trim();
}
