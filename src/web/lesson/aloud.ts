import { useEffect, useState } from 'react';
import { aloud } from '../../shared/rich';
import { useMe } from '../lib/data';
import { prepare, useSpeaker } from '../talk/speaker';

/**
 * Reading a lesson aloud, for as long as it is open. It begins as the person has set it, and the speaker button turns it on or off.
 * The voice never drives the lesson: the next step waits for them, and going on stops what was being said.
 */
export function useAloud(text: string, next?: string) {
  const prefs = useMe().data?.prefs, { now, say, stop } = useSpeaker(), [chosen, choose] = useState<boolean | null>(null), [again, repeat] = useState(0), on = chosen ?? prefs?.readAloud ?? false;
  useEffect(() => { if (!on) return; void say(aloud(text)); if (next) void prepare(aloud(next)); }, [on, text, again]);
  // Tapped while it speaks, it stops. Tapped while it is quiet, it reads this, also when it has read it before.
  const press = () => { if (now !== null) { choose(false); stop(); } else { choose(true); if (on) repeat((n) => n + 1); } };
  return { speaking: now !== null, now, press };
}
