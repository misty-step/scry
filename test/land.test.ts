import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { everything } from './everything.ts';
import { world, type World } from './world.ts';

let w: World;
beforeAll(async () => { w = await world(); });
afterAll(() => w.stop());

const { also, land } = JSON.parse(readFileSync(new URL('../src/web/public/land.json', import.meta.url), 'utf8')) as { also: Record<string, string>; land: Record<string, [string, number, number, number, number, number]> };
const has = (name: string) => { const key = name.toLowerCase(); return !!land[also[key] ?? key]; };

const MEMBERS = `Afghanistan,Albania,Algeria,Andorra,Angola,Antigua and Barbuda,Argentina,Armenia,Australia,Austria,Azerbaijan,Bahamas,Bahrain,Bangladesh,Barbados,Belarus,Belgium,Belize,Benin,Bhutan,Bolivia,Bosnia and Herzegovina,Botswana,Brazil,Brunei,Bulgaria,Burkina Faso,Burundi,Cabo Verde,Cambodia,Cameroon,Canada,Central African Republic,Chad,Chile,China,Colombia,Comoros,Republic of the Congo,Costa Rica,Côte d'Ivoire,Croatia,Cuba,Cyprus,Czechia,Democratic Republic of the Congo,Denmark,Djibouti,Dominica,Dominican Republic,Ecuador,Egypt,El Salvador,Equatorial Guinea,Eritrea,Estonia,Eswatini,Ethiopia,Fiji,Finland,France,Gabon,Gambia,Georgia,Germany,Ghana,Greece,Grenada,Guatemala,Guinea,Guinea-Bissau,Guyana,Haiti,Honduras,Hungary,Iceland,India,Indonesia,Iran,Iraq,Ireland,Israel,Italy,Jamaica,Japan,Jordan,Kazakhstan,Kenya,Kiribati,Kuwait,Kyrgyzstan,Laos,Latvia,Lebanon,Lesotho,Liberia,Libya,Liechtenstein,Lithuania,Luxembourg,Madagascar,Malawi,Malaysia,Maldives,Mali,Malta,Marshall Islands,Mauritania,Mauritius,Mexico,Micronesia,Moldova,Monaco,Mongolia,Montenegro,Morocco,Mozambique,Myanmar,Namibia,Nauru,Nepal,Netherlands,New Zealand,Nicaragua,Niger,Nigeria,North Korea,North Macedonia,Norway,Oman,Pakistan,Palau,Panama,Papua New Guinea,Paraguay,Peru,Philippines,Poland,Portugal,Qatar,Romania,Russia,Rwanda,Saint Kitts and Nevis,Saint Lucia,Saint Vincent and the Grenadines,Samoa,San Marino,São Tomé and Príncipe,Saudi Arabia,Senegal,Serbia,Seychelles,Sierra Leone,Singapore,Slovakia,Slovenia,Solomon Islands,Somalia,South Africa,South Korea,South Sudan,Spain,Sri Lanka,Sudan,Suriname,Sweden,Switzerland,Syria,Tajikistan,Tanzania,Thailand,Timor-Leste,Togo,Tonga,Trinidad and Tobago,Tunisia,Turkey,Turkmenistan,Tuvalu,Uganda,Ukraine,United Arab Emirates,United Kingdom,United States,Uruguay,Uzbekistan,Vanuatu,Venezuela,Vietnam,Yemen,Zambia,Zimbabwe`.split(',');

test('every member of the United Nations has an outline, and so do the states and everyday names', () => {
  expect(MEMBERS).toHaveLength(193);
  expect(MEMBERS.filter((n) => !has(n))).toEqual([]);
  expect(['UK', 'USA', 'Ivory Coast', 'Czech Republic', 'Burma', 'Palestine', 'Taiwan', 'Kosovo', 'Greenland', 'Texas', 'Hawaii', 'Georgia, USA'].filter((n) => !has(n))).toEqual([]);
  expect(Object.values(also).filter((to) => !land[to])).toEqual([]);
});

test('each outline fills its square without leaving it, and lies the right way round', () => {
  const box = (d: string) => { const xs: number[] = [], ys: number[] = []; for (const ring of d.split('M').slice(1)) { const n = ring.match(/-?\d+/g)!.map(Number); let [x, y] = n as [number, number]; xs.push(x); ys.push(y); for (let i = 2; i < n.length; i += 2) { xs.push((x += n[i]!)); ys.push((y += n[i + 1]!)); } } return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }; };
  for (const [name, [d]] of Object.entries(land)) { const b = box(d), wide = Math.max(b.x1 - b.x0, b.y1 - b.y0); expect([name, b.x0 >= -8 && b.y0 >= -8 && b.x1 <= 1008 && b.y1 <= 1008, wide > 850]).toEqual([name, true, true]); }
  const lies = (name: string) => { const b = box(land[name]![0]); return b.x1 - b.x0 > b.y1 - b.y0; };
  expect(['russia', 'united states', 'turkey', 'tennessee'].every(lies)).toBe(true); expect(['chile', 'vietnam', 'maldives', 'idaho'].some(lies)).toBe(false);
});

test('a place without a picture knows which country it lies in, and nothing else does', async () => {
  const you = await w.person(); await everything(w.db, you.id, Date.now());
  const ideas = (await you.call('library', {})).topics.flatMap((t) => t.ideas), at = (title: string) => ideas.find((i) => i.title === title)?.where;
  expect(at('Bogotá')).toEqual({ in: 'Colombia', at: [-74.07, 4.71] }); expect(at('Reykjavík')?.in).toBe('Iceland');
  expect(ideas.filter((i) => i.kind !== 'place' && i.where)).toEqual([]);
});
