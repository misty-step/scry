import type { Web } from '../app.ts';
import { mountOf } from './auth.ts';

export const esc = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const STYLE = `main{overflow-wrap:anywhere;max-width:640px;margin:0 auto;padding:calc(40px + var(--safe-t,0px)) 20px calc(64px + var(--safe-b,0px));font:400 17px/1.55 var(--ui,system-ui)}
h1{font:400 31px/1.14 var(--read,Georgia,serif);letter-spacing:-.012em;text-wrap:balance}h2{margin:36px 0 6px;font:600 17px/1.3 var(--ui,system-ui)}
p,li{margin-top:12px;text-wrap:pretty}h2+p{margin-top:0}ul{padding-left:20px;list-style:disc}li{margin-top:6px}main a{text-decoration:underline;text-underline-offset:3px;text-decoration-color:var(--ink-3,#777)}
.home svg{margin-left:-7px}.home{display:inline-flex;align-items:center;min-height:44px;margin-bottom:24px;font:400 21px/1 var(--read,Georgia,serif);text-decoration:none!important}.quiet{color:var(--ink-2,#666);font-size:15px}
form{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}form button,.go{display:inline-flex;align-items:center;min-height:48px;padding:0 18px;border-radius:14px;background:var(--fill,#eee);font:500 16px/1.2 var(--ui,system-ui);text-decoration:none!important;cursor:pointer;transition:transform 120ms ease-out}
form button:active,.go:active{transform:scale(.97)}form button.main{background:var(--ink,#111);color:var(--bg,#fff)}@media(min-width:900px){main{padding-top:80px}h1{font-size:44px;line-height:1.08}}`;

/** Where they came from, if that was one of our pages. An app on a Home Screen has no back button of its own. */
function from(c: Web, mount: URL): string { try { const was = new URL(c.req.header('referer') ?? ''); return was.origin === mount.origin && was.pathname.startsWith(mount.pathname) && was.pathname !== new URL(c.req.url).pathname ? was.pathname + was.search : ''; } catch { return ''; } }
/** A page the server makes itself, for what must be readable before signing in or outside the app. It wears the app's own type and colours. `to` is where its arrow goes when that does not depend on where they came from. `about` is for pages worth finding: one sentence for a search result. */
export async function page(c: Web, title: string, body: string, status: 200 | 404 = 200, to = '', about = ''): Promise<Response> {
  const at = mountOf(c.env, c.req.raw), mount = at.pathname, back = to || from(c, at), app = c.env.ASSETS ? await (await c.env.ASSETS.fetch(new Request(new URL('/', c.req.url)))).text() : '';
  const look = (app.match(/<link[^>]*rel="(?:stylesheet|icon|apple-touch-icon)"[^>]*>/g) ?? []).join('');
  return c.html(`<!doctype html><html lang="en"><head><base href="${mount}"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="color-scheme" content="light dark"><title>${esc(title)}${title === 'Scry' ? '' : ' · Scry'}</title>${about ? `<meta name="description" content="${esc(about)}">` : '<meta name="robots" content="noindex">'}${look}<style>${STYLE}</style></head><body><main><a class="home" href="${esc(back) || './'}">${back ? '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="Back"><path d="m14.500 5-7 7 7 7"/></svg>' : 'Scry'}</a>${body}</main></body></html>`, status, { 'cache-control': 'no-cache' });
}
