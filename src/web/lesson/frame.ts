import geist from '@fontsource-variable/geist/files/geist-latin-wght-normal.woff2?url';
import redaction from '@fontsource/redaction/files/redaction-latin-400-normal.woff2?url';
import { boundedPage } from './bounded';
import css from './kit.css?raw';
import kit from './kit.js?raw';
import { TILE, tone } from './tone';

/** Nothing may be fetched from inside, not even our own files. The fonts come in with the page. */
const POLICY = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:";

let fonts: Promise<string> | undefined;
/** The app's own two faces, which this device already has, as part of the page. Without them the device's faces do. */
export const faces = () => (fonts ??= Promise.all([['Geist', geist, '100 900'], ['Redaction', redaction, '400']].map(async ([name, url, weight]) => {
  const bytes = new Uint8Array(await (await fetch(url!)).arrayBuffer()); let s = ''; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return `@font-face{font-family:${name};font-weight:${weight};src:url(data:font/woff2;base64,${btoa(s)}) format('woff2')}`;
})).then((f) => f.join(''), () => { fonts = undefined; return ''; }));

export interface Look { paint: Record<string, string>; dark: boolean }
/** Our colours where the lesson stands, for a page that cannot see our stylesheet. */
export function lookOf(el: Element): Look {
  const s = getComputedStyle(el), v = (n: string) => s.getPropertyValue(n).trim();
  return { dark: s.colorScheme.includes('dark'), paint: { '--ink': v('--ink'), '--ink-2': v('--ink-2'), '--paper': v('--bg'), '--line': v('--line'), '--fill': v('--fill'), '--raised': v('--raised'), '--spot': v('--spot') } };
}

/** The app's page lets a script run only with the word it was served with (`policy` in server/app.ts), and a frame inside it is held to the same. While developing there is none. */
export const wordHere = () => document.querySelector<HTMLScriptElement>('script[nonce]')?.nonce ?? '';
/** A plaything as a page of its own. The policy comes before anything else, so it holds for everything after it. */
export const pageOf = (html: string, look: Look, face: string, word = ''): string => { const mark = word && ` nonce="${word}"`; return `<!doctype html><html lang="en" style="color-scheme:${look.dark ? 'dark' : 'light'};${Object.entries(look.paint).map(([k, v]) => `${k}:${v}`).join(';')}"><head><meta http-equiv="Content-Security-Policy" content="${POLICY}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${face}${css}</style><script${mark}>window.__tone=${JSON.stringify({ tile: TILE, dots: tone() })};${kit}</script></head><body><div id="play">${boundedPage(html, mark)}</div></body></html>`; };
