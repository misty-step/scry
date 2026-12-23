// Look at the running app the way a person would: a real browser, signed in, at phone or desktop size, light or dark.
//   node test/eyes.mjs /library --phone --dark --out x.png     (--small is a 375 by 667 phone, --safari uses Safari's engine)
//   import { open } from './eyes.mjs'; const { page, shot, close } = await open({ phone: true }); await page.goto(...)
// Safari's engine: `npx playwright-core install webkit`, or WEBKIT=<its pw_run.sh>.
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { chromium, webkit } from 'playwright-core';

// A pretended screen scale does not reach a sandboxed frame in a process of its own: a plaything would be photographed at half its size.
const FLAGS = ['--disable-features=IsolateSandboxedIframes', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
// NVIDIA's driver divides by zero under Safari's engine now and then. Mesa draws the same, a little slower.
const MESA = '/usr/share/glvnd/egl_vendor.d/50_mesa.json', APART = { ...process.env, PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS: '1', ...(existsSync(MESA) ? { __EGL_VENDOR_LIBRARY_FILENAMES: MESA, LIBGL_ALWAYS_SOFTWARE: '1' } : {}) };
export async function open({ base = process.env.SCRY_URL ?? 'http://localhost:4748/', email = 'learner@example.test', phone = true, dark = false, size, signIn = true, permissions = [], args = [], safari = false } = {}) {
  const browser = safari ? await webkit.launch({ executablePath: process.env.WEBKIT, env: APART }) : await chromium.launch({ executablePath: process.env.CHROMIUM ?? '/usr/bin/chromium', args: [...FLAGS, ...args] });
  const kept = join(process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache'), 'tmp', `scry-eyes-${new URL(base).host.replace(':', '-')}-${email.replace(/\W/g, '-')}.json`); await mkdir(dirname(kept), { recursive: true });
  const context = await browser.newContext({ viewport: size ?? (phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }), deviceScaleFactor: 2, isMobile: phone, hasTouch: phone, colorScheme: dark ? 'dark' : 'light', timezoneId: 'America/Chicago', locale: 'en-US', permissions, ...(signIn && existsSync(kept) ? { storageState: kept } : {}) });
  const problems = [], page = await context.newPage();
  page.on('pageerror', (e) => problems.push('error: ' + e.message)); page.on('console', (m) => { if (m.type() === 'error' && !/interactive-widget/.test(m.text())) problems.push('console: ' + m.text().slice(0, 300)); }); page.on('response', (r) => { if (r.status() >= 400) problems.push(`${r.status()} ${r.request().method()} ${r.url()}`); });
  if (signIn) {
    const api = context.request, headers = { origin: new URL(base).origin };
    // Two windows signing in at once take each other's code, so try again.
    for (let n = 0; !(await api.post(new URL('api/v2/me', base).href, { headers, data: {} })).ok(); n++) {
      await api.post(new URL('api/auth/email-otp/send-verification-otp', base).href, { headers, data: { email, type: 'sign-in' } });
      const { code } = await (await api.get(new URL('api/local/code?email=' + encodeURIComponent(email), base).href)).json();
      const r = await api.post(new URL('api/auth/sign-in/email-otp', base).href, { headers, data: { email, otp: code } });
      if (r.ok()) await context.storageState({ path: kept }); else if (n > 4) throw new Error('sign-in failed: ' + (await r.text())); else await new Promise((f) => setTimeout(f, 300 * Math.random()));
    }
  }
  return { page, context, browser, problems, base, shot: (path) => page.screenshot({ path: resolve(path) }), close: () => browser.close() };
}

if (process.argv[1] && resolve(process.argv[1]) === new URL(import.meta.url).pathname) {
  const a = process.argv.slice(2), has = (f) => a.includes(f), val = (f, d) => (a.includes(f) ? a[a.indexOf(f) + 1] : d);
  const e = await open({ phone: !has('--desk'), size: has('--small') ? { width: 375, height: 667 } : undefined, dark: has('--dark'), safari: has('--safari'), signIn: !has('--out-of-session'), email: val('--email', undefined) });
  await e.page.goto(new URL((a.find((x) => x.startsWith('/')) ?? '/').replace(/^\//, ''), e.base).href); await e.page.waitForTimeout(Number(val('--wait', 1800)));
  const out = val('--out', 'eyes.png'); await e.shot(out); console.log(out, e.problems.length ? e.problems : 'no problems'); await e.close();
}
