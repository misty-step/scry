import type { Env } from '../env.ts';

/** On someone's own machine no email leaves it: the code waits here and the sign-in page shows it. */
const waiting = new Map<string, { code: string; at: number }>();
export const localCode = (email: string) => { const m = waiting.get(email.toLowerCase()); return m && Date.now() - m.at < 600_000 ? m.code : null; };

export async function sendCode(env: Env, email: string, code: string) {
  if (env.LOCAL === '1') { waiting.set(email.toLowerCase(), { code, at: Date.now() }); return; }
  if (!env.SEND_EMAIL || !env.FROM) throw new Error('Email delivery unavailable');
  if (env.ONLY_TO && !env.ONLY_TO.toLowerCase().split(',').some((a) => a.trim() === email.toLowerCase())) throw new Error('This Scry only writes to its testers');
  const text = `${code} is your code for Scry. It works for ten minutes.\n\nIf you did not ask for it, ignore this email.`;
  await env.SEND_EMAIL.send({ from: { email: env.FROM, name: 'Scry' }, to: email, subject: `${code} is your Scry code`, text, html: `<p style="font:16px/1.5 system-ui"><b style="font-size:28px;letter-spacing:.08em">${code}</b><br>is your code for Scry. It works for ten minutes.</p><p style="font:14px/1.5 system-ui;color:#666">If you did not ask for it, ignore this email.</p>` });
}
