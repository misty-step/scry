import type { ReactNode } from 'react';
import { isPad, safari } from './device';
import s from './settings.module.css';

const Line = ({ children }: { children: ReactNode }) => <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{children}</svg>;
/** The phone's own buttons, drawn the way they look there. */
const ShareGlyph = () => <Line><path d="M8 9.500H6.500A1.500 1.500 0 0 0 5 11v8a1.500 1.500 0 0 0 1.500 1.500h11A1.500 1.500 0 0 0 19 19v-8a1.500 1.500 0 0 0-1.500-1.500H16M12 14.500v-12M8.500 5.500 12 2.200l3.500 3.300" /></Line>;
const MoreGlyph = () => <Line><g fill="currentColor" stroke="none"><circle cx="6" cy="12" r="1.500" /><circle cx="12" cy="12" r="1.500" /><circle cx="18" cy="12" r="1.500" /></g></Line>;
const AddGlyph = () => <Line><rect x="4" y="4" width="16" height="16" rx="4" /><path d="M12 8.500v7M8.500 12h7" /></Line>;

/** Putting Scry on an iPhone's Home Screen, which it wants before it lets a web page send anything. Two steps, with the buttons to look for. */
export function HomeScreen({ after }: { after?: boolean }) {
  // From iOS 26 the share button sits behind the three dots unless someone moved it back.
  const behind = safari >= 26 && !isPad;
  return <><ol className={s.steps}>
    <li><span className={s.key}>{behind ? <MoreGlyph /> : <ShareGlyph />}</span><span>{behind ? <>Tap the three dots, then <b>Share</b></> : <>Tap <b>Share</b>, {isPad || !safari ? 'at the top' : 'at the bottom'} of the screen</>}</span></li>
    <li><span className={s.key}><AddGlyph /></span><span>Scroll to <b>Add to Home Screen</b></span></li>
  </ol>{after && <p className={s.after}>Then open it from there and sign in. It will ask to send notifications.</p>}</>;
}
