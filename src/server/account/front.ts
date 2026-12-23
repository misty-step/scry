/** What a stranger, a search engine and a link preview see: the home page and the few files that go with it. The page itself is src/web/home.html. */
import LICENSE from '../../../LICENSE';
import { VERSION } from '../../shared/agents.ts';
import { price } from '../../shared/account.ts';
import type { Web } from '../app.ts';
import type { Env } from '../env.ts';
import { esc } from './pages.ts';

/** Somebody was signed in on this device. Whether they still are, the app finds out by itself and without a detour. */
export const cameBefore = (c: Web) => /(?:^|;\s*)(?:__Secure-)?better-auth\.session_token=[^;]/.test(c.req.header('cookie') ?? '');
/** The one address other pages should link to, also when this library answers at several. */
const canonical = (env: Env) => new URL(env.MOUNTS.split(',')[0]!.trim()).href;
const policy = ["default-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data:", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'"].join('; ');

const TITLE = 'Scry · Remember everything', ABOUT = 'Say what you want to know. Scry teaches it, then asks you just before you would forget.';
const head = (home: string) => {
  const meta = (kind: 'property' | 'name', key: string, value: string) => `<meta ${kind}="${key}" content="${esc(value)}">`;
  const thing = { '@context': 'https://schema.org', '@type': 'WebApplication', name: 'Scry', url: home, description: ABOUT, applicationCategory: 'EducationalApplication', operatingSystem: 'Any', offers: { '@type': 'Offer', price: price.slice(1), priceCurrency: 'USD' }, publisher: { '@type': 'Organization', name: 'Misty Step', url: 'https://mistystep.io/' } };
  return [`<link rel="canonical" href="${esc(home)}">`, meta('name', 'description', ABOUT), meta('property', 'og:type', 'website'), meta('property', 'og:site_name', 'Scry'), meta('property', 'og:title', TITLE), meta('property', 'og:description', ABOUT), meta('property', 'og:url', home), meta('property', 'og:image', home + 'home/share.jpg'), meta('property', 'og:image:width', '1200'), meta('property', 'og:image:height', '630'), meta('property', 'og:image:alt', 'An engraved hand holding a glass globe with a valley inside, and the words “Remember everything.”'), meta('name', 'twitter:card', 'summary_large_image'), `<script type="application/ld+json">${JSON.stringify(thing)}</script>`].join('\n');
};

/** The page for somebody who is not signed in. Null when this copy has none, as in a test. */
export async function front(c: Web, mount: URL): Promise<Response | null> {
  const file = await c.env.ASSETS?.fetch(new Request(new URL('/home', c.req.url))); if (file?.status !== 200) return null;
  const page = (await file.text()).replace('<head>', `<head><base href="${mount.pathname}">`).replace('<!--head-->', () => head(canonical(c.env))).replaceAll('{home}', mount.href).replaceAll('{version}', VERSION).replaceAll('{price}', price);
  return c.html(page, 200, { 'cache-control': 'no-cache', vary: 'cookie', 'content-security-policy': policy });
}

export const license = (c: Web) => c.text(LICENSE, 200, { 'cache-control': 'public, max-age=3600' });
/** Only what is public is worth finding. The rest of the addresses belong to somebody's library. */
export const robots = (c: Web) => c.text(`User-agent: *\nDisallow: /api/\nDisallow: /media/\nAllow: /\n\nSitemap: ${canonical(c.env)}sitemap.xml\n`, 200, { 'cache-control': 'public, max-age=3600' });
export const sitemap = (c: Web) => c.body(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${['', 'privacy', 'terms'].map((p) => `<url><loc>${esc(canonical(c.env) + p)}</loc></url>`).join('')}</urlset>\n`, 200, { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=3600' });
