import { useLayoutEffect, useState } from 'react';
import { Link } from 'wouter';
import type { MyMe } from '../../shared/account';
import { VOICES } from '../../shared/voices';
import { call, now, tz as here } from '../lib/api';
import { useGet } from '../lib/data';
import { isTouch } from '../lib/look';
import { at } from '../lib/mount';
import { feel } from '../lib/sound';
import { hush, say } from '../talk/speaker';
import { IconButton } from '../ui/Button';
import { Segments, Switch } from '../ui/Field';
import { Row } from '../ui/Page';
import { Icon } from '../ui/Icon';
import { Agents } from './Agents';
import { Daily } from './Daily';
import { openFeedback } from './Feedback';
import { Leave } from './Leave';
import { change, setPrefs, useMine } from './mine';
import { Money } from './Money';
import { Notes } from './Notes';
import { Part, Pick, Screen } from './parts';
import { Passkeys } from './Passkeys';
import s from './settings.module.css';
import { cityOf, honest, since } from './words';

/** `part` is where to open: plan, agents, reminders, or feedback for whoever runs Scry. */
export function Settings({ part }: { part?: string }) {
  const { data: me } = useMine();
  useLayoutEffect(() => { if (me && part) document.getElementById(part)?.scrollIntoView({ block: 'start' }); }, [part, !me]);
  if (!me) return null;
  if (part === 'feedback') return <Notes me={me} />;
  return <Screen title="Settings">
    <Studying me={me} />
    <Daily me={me} />
    <Money me={me} />
    <Agents me={me} />
    <Part title="Library">
      <Link href="/bring" className={s.go}><span>Bring things in<small>{me.readwise.connected ? `Readwise synced ${me.readwise.syncedAt ? since(me.readwise.syncedAt, now(), me.tz) : 'soon'}` : 'Anki, Readwise, files'}</small></span><Icon name="forward" size={20} /></Link>
      <a href={at('api/v2/export.zip')} download className={s.go}><span>Export everything<small>Text, answers, pictures and an Anki deck</small></span><Icon name="download" size={20} /></a>
    </Part>
    <Part title="Account">
      <Row name="Email" note={me.email} />
      <Zone me={me} />
      <Passkeys me={me} />
      <Leave me={me} />
    </Part>
    <Foot me={me} />
  </Screen>;
}

const SAMPLE = 'This is how I sound. What keeps the Moon from falling?';
const SPEEDS = [0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
const MINUTES = [5, 10, 20, 30];
const near = (list: number[], x: number) => list.reduce((a, b) => (Math.abs(b - x) < Math.abs(a - x) ? b : a));

function Studying({ me: { prefs } }: { me: MyMe }) {
  const [playing, setPlaying] = useState(false), minutes = MINUTES.includes(prefs.minutes) ? MINUTES : [...MINUTES, prefs.minutes].sort((a, b) => a - b);
  const hear = async (voice = prefs.voice) => { setPlaying(true); await say(SAMPLE, { voice }).catch(() => false); setPlaying(false); };
  return <Part title="Study">
    <Row name="Minutes a day"><Segments label="Minutes a day" value={prefs.minutes} options={minutes.map((n) => ({ value: n, label: n }))} onChange={(n) => void setPrefs({ minutes: n })} /></Row>
    <Row name="Read questions aloud"><Switch label="Read questions aloud" on={prefs.readAloud} onChange={(readAloud) => void setPrefs({ readAloud })} /></Row>
    <Row name="Voice"><IconButton icon={playing ? 'stop' : 'play'} label={playing ? 'Stop' : 'Hear it'} onClick={() => { if (playing) hush(); else void hear(); }} /><Pick label="Voice" value={prefs.voice} options={VOICES.map((v) => ({ value: v.id, label: v.name }))} onChange={(voice) => { void setPrefs({ voice }); void hear(voice); }} /></Row>
    <Row name="Speed"><Pick label="Speed" value={String(near(SPEEDS, prefs.rate))} options={SPEEDS.map((x) => ({ value: String(x), label: x === 1 ? 'Normal' : x + '×' }))} onChange={(rate) => { void setPrefs({ rate: Number(rate) }); void hear(); }} /></Row>
    <Row name="Sounds"><Switch label="Sounds" on={prefs.sound} onChange={(sound) => { void setPrefs({ sound }); if (sound) feel('right'); }} /></Row>
    {isTouch() && <Row name="Vibration"><Switch label="Vibration" on={prefs.touch} onChange={(touch) => { void setPrefs({ touch }); if (touch) feel('right'); }} /></Row>}
  </Part>;
}

const zones = [...new Set([here, ...Intl.supportedValuesOf('timeZone')])];
/** Found by itself. Choosing one keeps it, for someone whose days run on another clock. */
function Zone({ me: { zone, tz } }: { me: MyMe }) {
  const pick = (to: string) => change((m) => ({ ...m, tz: to || here, zone: { kept: to || here, chosen: !!to } }), () => call('set_prefs', to ? { tz: to } : { tz: here, follow: true }));
  const area = (z: string) => z.split('/')[0]!, places = zones.filter((z) => z.includes('/')).sort(), name = (z: string) => ({ value: z, label: cityOf(z) });
  return <Row name="Time zone"><Pick label="Time zone" value={zone.chosen ? tz : ''} options={[{ value: '', label: `Where I am, ${cityOf(here)}`, short: cityOf(here) }]} groups={[...new Set(places.map(area))].map((a) => ({ name: a, options: places.filter((z) => area(z) === a).map(name) }))} onChange={(to) => void pick(to)} /></Row>;
}

/** The small print. */
function Foot({ me }: { me: MyMe }) {
  const { data } = useGet('calibration', {}, { stale: 600_000 }), sentence = data ? honest(data) : '';
  return <footer className={s.foot}>
    {sentence && <p>{sentence}</p>}
    <nav><span><button type="button" onClick={openFeedback}>Send feedback</button>{me.runs && <Link href="/settings/feedback">Read feedback</Link>}</span><span><a href={at('privacy')}>Privacy</a><a href={at('terms')}>Terms</a></span></nav>
  </footer>;
}
