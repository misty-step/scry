/** The daily question: at their time, one a day at most, readable only by their own devices, quieter when nobody answers. */
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify, type ECDH } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { nextAt, reminders, standsAlone, usual } from '../src/server/account/reminders.ts';
import type { Env } from '../src/server/env.ts';
import { DAY, MINUTE } from '../src/shared/memory.ts';
import type { Question } from '../src/shared/types.ts';
import { world, type Person, type World } from './world.ts';

const HOUR = 60 * MINUTE, b64 = (s: string) => Buffer.from(s, 'base64url');

// ── A push service of our own, using none of Scry's code ─────────────────────

/** What a phone does with a message: RFC 8291, with nothing but the keys only it has. */
function unseal(body: Buffer, keys: ECDH, auth: Buffer): string {
  const salt = body.subarray(0, 16), size = body[20]!, from = body.subarray(21, 21 + size), box = body.subarray(21 + size), hkdf = (secret: Uint8Array, s: Uint8Array, info: Buffer, n: number) => Buffer.from(hkdfSync('sha256', secret, s, info, n));
  const secret = hkdf(keys.computeSecret(from), auth, Buffer.concat([Buffer.from('WebPush: info\0'), keys.getPublicKey(), from]), 32);
  const open = createDecipheriv('aes-128-gcm', hkdf(secret, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16), hkdf(secret, salt, Buffer.from('Content-Encoding: nonce\0'), 12)); open.setAuthTag(box.subarray(-16));
  const text = Buffer.concat([open.update(box.subarray(0, -16)), open.final()]); let end = text.length; while (text[end - 1] === 0) end--;
  if (text[end - 1] !== 2) throw new Error('not the last record'); return text.subarray(0, end - 1).toString();
}
interface Got { at: number; headers: Record<string, string>; message: { web_push: number; notification: { title: string; body: string; navigate: string }; scry: { question: string; key: string } } }
interface Phone { endpoint: string; keys: { p256dh: string; auth: string }; got: Got[]; is: 'well' | 'gone' | 'broken' | 'unreachable' }
let base = '', at = 0; const phones = new Map<string, Phone & { ecdh: ECDH }>();
const service = createServer((q, r) => { const parts: Buffer[] = []; q.on('data', (d) => parts.push(d as Buffer)).on('end', () => {
  const p = phones.get(q.url!); if (!p || p.is === 'gone') { r.writeHead(410).end(); return; } if (p.is === 'broken') { r.writeHead(500).end(); return; } if (p.is === 'unreachable') { q.socket.destroy(); return; }
  const headers = q.headers as Record<string, string>, [, jwt, key] = /^vapid t=(\S+), k=(\S+)$/.exec(headers.authorization!)!, [head, claims, signature] = jwt!.split('.') as [string, string, string], point = b64(key!);
  const signed = verify('sha256', Buffer.from(`${head}.${claims}`), { key: createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url') } }), dsaEncoding: 'ieee-p1363' }, b64(signature)), says = JSON.parse(b64(claims).toString()) as { aud: string; exp: number; sub: string };
  if (!signed || key !== vapid.VAPID_PUBLIC || says.aud !== base || says.exp > Date.now() / 1000 + 86_400 || says.exp < Date.now() / 1000 || !/^(https:|mailto:)/.test(says.sub)) { r.writeHead(403).end(); return; }
  p.got.push({ at, headers, message: JSON.parse(unseal(Buffer.concat(parts), p.ecdh, b64(p.keys.auth))) as Got['message'] }); r.writeHead(201).end();
}); });
function phone(is: Phone['is'] = 'well'): Phone { const ecdh = createECDH('prime256v1'); ecdh.generateKeys(); const path = '/' + randomBytes(12).toString('hex'), p = { endpoint: base + path, keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') }, got: [], is, ecdh }; phones.set(path, p); return p; }
const vapid = (() => { const k = createECDH('prime256v1'); k.generateKeys(); return { VAPID_PUBLIC: k.getPublicKey().toString('base64url'), VAPID_PRIVATE: k.getPrivateKey().toString('base64url'), VAPID_SUBJECT: 'https://scry.example.test' }; })();
const join = (p: Person, d: Phone) => p.call('push_subscribe', { endpoint: d.endpoint, keys: d.keys });

let w: World, env: Env;
beforeAll(async () => { await new Promise<void>((r) => service.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${(service.address() as AddressInfo).port}`; w = await world(vapid); env = { DB: w.db, FILES: w.files, LOCAL: '1', MOUNTS: w.url, ...vapid } as unknown as Env; }, 60_000);
afterAll(async () => { await w.stop(); service.close(); });

/** Someone on a paid plan who has learnt a few things, all of them due. */
async function learner(mark: string, questions = ['What makes thunder?', 'Who was Rudaki?', 'What does a sommelier do first?', 'Why is the sky blue?', 'What is a fathom?']) {
  const p = await w.person(), put = (table: string, row: Record<string, unknown>) => w.db.prepare(`INSERT INTO ${table} (${Object.keys(row).join(',')}) VALUES (${Object.keys(row).map(() => '?').join(',')})`).bind(...Object.values(row)), long = Date.UTC(2026, 0, 1);
  await w.db.prepare(`UPDATE subscriptions SET status='active', customer_ref='cus_test' WHERE user_id=?`).bind(p.id).run();
  await w.db.batch([put('topic', { id: 't_' + mark, owner: p.id, title: 'Odds and Ends', state: 'learning', created_at: long, updated_at: long }), ...questions.flatMap((prompt, n) => [
    put('idea', { id: `i_${mark}${n}`, owner: p.id, topic: 't_' + mark, title: 'Idea ' + n, claim: 'Because.', position: n, taught_at: long, created_at: long, updated_at: long }), put('question', { id: `q_${mark}${n}`, owner: p.id, idea: `i_${mark}${n}`, kind: 'recall', rung: 3, prompt, body: '{"kind":"recall","accept":[],"long":false}', answer: 'Because', parts: '[{"says":"Because","core":true}]', why: '', created_at: long, updated_at: long }),
    put('memory', { idea: `i_${mark}${n}`, owner: p.id, s: 2, f: 1, d: 5, state: 2, at: long, due: long + 2 * DAY, reps: 3, rung: 3 })])]);
  let n = 0;
  return { ...p, studies: (when: number) => put('answer', { id: `a_${mark}${n++}`, owner: p.id, idea: `i_${mark}0`, question: `q_${mark}0`, asked: '{}', at: when, reply: '{}', outcome: 'right', judged: '{}' }).run(), ignored: () => w.db.prepare('SELECT reminders_ignored n FROM prefs WHERE owner=?').bind(p.id).first<number>('n') };
}

// ── One message ──────────────────────────────────────────────────────────────

describe('a notification', () => {
  test('this test’s own phone opens the worked example in RFC 8291', () => {
    const k = createECDH('prime256v1'); k.setPrivateKey(b64('q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94'));
    expect(unseal(b64('DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN'), k, b64('BTBZMqHH6r4Tts7J_aSIgg'))).toBe('When I grow up, I want to be a watermelon');
  });

  test('reaches every device that works, sealed and signed, and forgets the one that is gone', async () => {
    const p = await learner('devices'), well = [phone(), phone()], gone = phone('gone'), broken = phone('broken'), lost = phone('unreachable');
    for (const d of [gone, broken, well[0]!, lost, well[1]!]) await join(p, d); expect((await p.call('me', {})).reminder).toMatchObject({ on: true, devices: 5, key: vapid.VAPID_PUBLIC });
    const next = (await p.call('study', {})).steps[0]!, asked = next.do === 'ask' ? next.question : null;
    expect(await p.call('push_test', {})).toEqual({ sent: 2 });
    for (const d of well) {
      const { message, headers } = d.got[0]!;
      expect(message).toMatchObject({ web_push: 8030, notification: { title: 'Odds and Ends', body: asked!.prompt, navigate: `${w.url}?q=${asked!.id}` }, scry: { question: asked!.id, reply: true } });
      expect(headers).toMatchObject({ 'content-encoding': 'aes128gcm', urgency: 'normal', topic: 'daily' }); expect(Number(headers.ttl)).toBeGreaterThan(HOUR / 1000);
    }
    expect((await p.call('me', {})).reminder.devices).toBe(4);
    await expect(p.call('push_test', {})).rejects.toMatchObject({ code: 'slow_down' });
    // The same phone again is the same device, and nobody else can take it over.
    await join(p, well[0]!); expect((await p.call('me', {})).reminder.devices).toBe(4); await expect(join(await w.person(), well[0]!)).rejects.toMatchObject({ code: 'clash' });
    await p.call('push_unsubscribe', { endpoint: well[0]!.endpoint }); expect((await p.call('me', {})).reminder.devices).toBe(3);
  });

  test('a device with a new address changes nothing else, and signing out everywhere forgets them all', async () => {
    const p = await learner('moved'), [a, b] = [phone(), phone()]; await join(p, a); await p.call('remind', { on: false }); await w.db.prepare('UPDATE prefs SET reminders_ignored=3 WHERE owner=?').bind(p.id).run();
    expect(await p.call('push_subscribe', { endpoint: b.endpoint, keys: b.keys, again: true })).toMatchObject({ on: false, devices: 2 }); expect(await p.ignored()).toBe(3);
    expect(await p.call('push_unsubscribe', {})).toMatchObject({ devices: 0 });
  });
  test('can be tried on a day with nothing to go over, but not before anything is learned', async () => {
    const p = await learner('quiet'), d = phone(); await join(p, d); await w.db.prepare('UPDATE memory SET s=900, at=?, due=? WHERE owner=?').bind(Date.now() - HOUR, Date.now() + 90 * DAY, p.id).run();
    expect((await p.call('study', {})).steps).toEqual([]); expect(await p.call('push_test', {})).toEqual({ sent: 1 }); expect(d.got[0]!.message.notification.title).toBe('Odds and Ends');
    const fresh = await w.person(); await join(fresh, phone()); await expect(fresh.call('push_test', {})).rejects.toMatchObject({ fix: 'Learn something first.' });
  });
  test('only goes to a push service on the open web', async () => { const p = await w.person(), { keys } = phone(); for (const endpoint of ['http://169.254.169.254/latest', 'ftp://localhost/x', 'http://localhost.example.test/']) await expect(p.call('push_subscribe', { endpoint, keys })).rejects.toMatchObject({ code: 'bad_input' }); });

  test('asks something that reads well alone', () => {
    const ask = (prompt: string, kind = 'recall', more: object = {}) => standsAlone({ prompt, body: { kind, ...more }, ...more } as unknown as Question);
    for (const yes of [ask('Why does a cloud made only of liquid drops almost never make lightning?'), ask('How tall is Everest?', 'estimate'), ask('Where is Reykjavík?', 'place', { on: 'world' })]) expect(yes).toBe(true);
    for (const no of [ask('Which?', 'choose'), ask('Put a storm in order.', 'order'), ask('Where is the hippocampus?', 'place', { on: 'p_brain' }), ask('What is shown?', 'recall', { media: { kind: 'picture' } }), ask('What does this map show?'), ask('Fill the gap: the ___ of Bogotá'), ask('Which of the following is a noble gas?'), ask('x'.repeat(121)), ask('One\ntwo')]) expect(no).toBe(false);
  });
});

// ── A month ──────────────────────────────────────────────────────────────────

describe('when it comes', () => {
  const local = (t: number, tz: string) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(t).replace(',', '').replace(',', '');

  test('one minute on the wall, whatever the clocks do', () => {
    const at7 = (tz: string, from: number, days: number) => { let t = from; return Array.from({ length: days }, () => local((t = nextAt(7 * 60, tz, t)), tz)); };
    expect(at7('America/Chicago', Date.UTC(2026, 9, 31, 6), 3)).toEqual(['Sat 31 Oct 07:00', 'Sun 01 Nov 07:00', 'Mon 02 Nov 07:00']);          // clocks go back on the Sunday
    expect(at7('America/Chicago', Date.UTC(2027, 2, 13, 6), 3)).toEqual(['Sat 13 Mar 07:00', 'Sun 14 Mar 07:00', 'Mon 15 Mar 07:00']);         // and forward here
    expect(at7('Asia/Kolkata', Date.UTC(2026, 9, 31, 6), 2)).toEqual(['Sun 01 Nov 07:00', 'Mon 02 Nov 07:00']); expect(at7('Australia/Lord_Howe', Date.UTC(2026, 9, 3), 2)).toEqual(['Sun 04 Oct 07:00', 'Mon 05 Oct 07:00']);
    // Half past two does not exist that Sunday. It still comes once, within the hour.
    const gap = nextAt(150, 'America/Chicago', Date.UTC(2027, 2, 14, 7)); expect(local(gap, 'America/Chicago')).toMatch(/Sun 14 Mar 0[13]:30/); expect(nextAt(150, 'America/Chicago', gap) - gap).toBeGreaterThan(22 * HOUR);
  });

  test('their usual time is the middle of their habit, around midnight too', () => {
    expect(usual([])).toBe(null); expect(usual([1142])).toBe(1140); expect(usual([420, 431, 425, 428, 1200])).toBe(425); expect(usual([1435, 3, 8, 1430, 1])).toBe(0);
  });

  test('a month of someone who ignores it, someone who travels and someone who is early', async () => {
    const CHICAGO = 'America/Chicago', TOKYO = 'Asia/Tokyo', from = Date.UTC(2026, 9, 12, 5);        // Monday 12 October, midnight in Chicago. Clocks go back on 1 November.
    const on = (day: number, hour: number) => from + day * DAY + hour * HOUR + (from + day * DAY >= Date.UTC(2026, 10, 1, 7) ? HOUR : 0);
    const people = { ignores: await learner('ignores'), travels: await learner('travels'), early: await learner('early') }, theirs = { ignores: phone(), travels: phone(), early: phone() };
    /** What each does, in order. Everyone says yes on the first evening. */
    const begin = async (who: keyof typeof people, when: number, o: { minute?: number } = {}) => { const p = people[who]; w.clock(when); await p.studies(when); await p.call('set_prefs', { tz: CHICAGO, follow: true }); await join(p, theirs[who]); if (o.minute) await p.call('remind', { minute: o.minute }); w.clock(0); };
    const fly = (tz: string) => async (when: number) => { w.clock(when); await people.travels.call('set_prefs', { tz, follow: true }); w.clock(0); await people.travels.studies(when); };
    const plans: [number, (t: number) => Promise<unknown>][] = [
      [on(0, 19), (t) => begin('ignores', t)], [on(24, 12), (t) => people.ignores.studies(t)],                                                    // comes back once, at noon
      [on(0, 19), (t) => begin('travels', t)], ...[2, 4, 6, 8].map((d): [number, (t: number) => Promise<unknown>] => [on(d, 19), (t) => people.travels.studies(t)]),
      [on(11, 18), fly(TOKYO)], [on(20, 12), fly(CHICAGO)],                                                                                       // 8 in the morning there, noon here
      [on(0, 7), (t) => begin('early', t, { minute: 8 * 60 })], ...Array.from({ length: 29 }, (_, d) => d + 1).filter((d) => d !== 9 && d !== 17).map((d): [number, (t: number) => Promise<unknown>] => [on(d, 7), (t) => people.early.studies(t)]),
    ];
    for (at = from; at < from + 30 * DAY; at += HOUR) { for (const [t, go] of plans) if (t === at) await go(t); await reminders(env, at); }

    const asked = (who: keyof typeof people, tz: (t: number) => string = () => CHICAGO) => theirs[who].got.map((g) => local(g.at, tz(g.at)));
    // Daily, daily, then every third day, then weekly. One answer and it is daily again, at the time they came back at or before.
    expect(asked('ignores')).toEqual(['Tue 13 Oct 19:00', 'Wed 14 Oct 19:00', 'Sat 17 Oct 19:00', 'Tue 20 Oct 19:00', 'Tue 27 Oct 19:00', 'Tue 03 Nov 19:00', 'Fri 06 Nov 12:00', 'Sat 07 Nov 12:00', 'Tue 10 Nov 12:00']);
    // At seven in the evening wherever they are, on the days they have not studied, and never twice in one of them.
    const where = (t: number) => (t >= on(11, 18) && t < on(20, 12) ? TOKYO : CHICAGO);
    expect(asked('travels', where)).toEqual(['Tue 13 Oct 19:00', 'Thu 15 Oct 19:00', 'Sat 17 Oct 19:00', 'Mon 19 Oct 19:00', 'Wed 21 Oct 19:00', 'Thu 22 Oct 19:00', /* Tokyo */ 'Sun 25 Oct 19:00', 'Mon 26 Oct 19:00', 'Thu 29 Oct 19:00', 'Sun 01 Nov 19:00', /* home */ 'Mon 02 Nov 19:00', 'Tue 03 Nov 19:00', 'Fri 06 Nov 19:00', 'Mon 09 Nov 19:00']);
    expect(asked('early')).toEqual(['Wed 21 Oct 08:00', 'Thu 29 Oct 08:00']);                                                                     // only the two mornings they had not come yet
    for (const d of Object.values(theirs)) { const q = d.got.map((g) => g.message.scry.question); q.slice(1).forEach((x, i) => expect(x).not.toBe(q[i])); }   // never the same one twice running
  }, 60_000);

  test('two clocks at once still send one, and nothing comes when it is paused, late, unanswerable or there is nothing to ask', async () => {
    const T = Date.UTC(2026, 11, 1, 15), next = (p: Person, at: number) => w.db.prepare('UPDATE reminder_settings SET next_at=?, sent_at=0 WHERE user_id=?').bind(at / 1000, p.id).run();
    const p = await learner('once'), d = phone(); await join(p, d); await next(p, T); await Promise.all([reminders(env, T), reminders(env, T), reminders(env, T)]); expect(d.got).toHaveLength(1); expect(await p.ignored()).toBe(1);
    const quiet = async (why: string, before: (p: Awaited<ReturnType<typeof learner>>) => Promise<unknown>, at = T) => { const q = await learner(why, why === 'choices' ? ['Which of the following?'] : undefined), e = phone(); await join(q, e); await next(q, T); await before(q); await reminders(env, at); expect(e.got, why).toHaveLength(0); expect((await w.db.prepare('SELECT next_at n FROM reminder_settings WHERE user_id=?').bind(q.id).first<number>('n'))! * 1000, why).toBeGreaterThan(T); };
    await quiet('paused', async (q) => { w.clock(T - DAY); await q.call('remind', { pause: 7 }); w.clock(0); await next(q, T); }); await quiet('studied', (q) => q.studies(T - HOUR)); await quiet('late', async () => {}, T + 3 * HOUR); await quiet('choices', async () => {});
    await quiet('ended', (q) => w.db.prepare(`UPDATE subscriptions SET status='ended' WHERE user_id=?`).bind(q.id).run());
    const off = await learner('off'), e = phone(); await join(off, e); await off.call('remind', { on: false }); await next(off, T); await reminders(env, T); expect(e.got).toHaveLength(0);
  });

  test('saying no is remembered, a pause alone never turns it on, and an agent can set it', async () => {
    const p = await w.person(), now = async () => (await p.call('me', {})).reminder; expect(await now()).toMatchObject({ on: false, asked: false, chosen: false });
    await p.call('remind', { pause: 3 }); expect(await now()).toMatchObject({ on: false, asked: true }); expect((await now()).pausedUntil).toBeGreaterThan(Date.now() + 2 * DAY); await p.call('remind', { pause: 0 }); expect((await now()).pausedUntil).toBe(0);
    await (await p.agent()).call('remind', { minute: 450 }); expect(await now()).toMatchObject({ on: false, minute: 450, chosen: true });
    await p.call('remind', { on: true }); expect(await now()).toMatchObject({ on: true, minute: 450, devices: 0 }); await p.call('remind', { minute: null }); expect(await now()).toMatchObject({ on: true, chosen: false });
  });
});
