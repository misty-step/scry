/** Every starter topic, in the order they are offered. Add one with `node scripts/starter.mjs`, then list it here. */
import type { Starter } from '../server/library/starters.ts';
import blueSky from './blue-sky.json';
import ozymandias from './ozymandias.json';
import nato from './nato.json';
import storms from './storms.json';
import southAmerica from './south-america.json';
import mobyDick from './moby-dick.json';
import remember from './remember.json';
import kitchen from './kitchen.json';
import caesar from './caesar.json';
import evidence from './evidence.json';
import fireAndIce from './fire-and-ice.json';

export default [blueSky, ozymandias, nato, storms, southAmerica, mobyDick, remember, kitchen, caesar, evidence, fireAndIce] as unknown as Starter[];
