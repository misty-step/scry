/** Typeset formulas. Loaded only when one is on the screen. */
import katex from 'katex';
import 'katex/contrib/mhchem';
import 'katex/dist/katex.min.css';

/** Null when it cannot be read as LaTeX, so that it can be shown as it was written. Nothing in a formula can load, link or run anything. */
export function typeset(tex: string, show: boolean): string | null {
  try { return katex.renderToString(tex, { displayMode: show, throwOnError: true, strict: false, trust: false, maxSize: 12, maxExpand: 200 }); } catch { return null; }
}
