/** The device's own voice. It reads when the better one cannot be reached: a woman's, in the language of the text. */
const WOMAN = /female|woman|samantha|\bava\b|allison|susan|\bzoe\b|joelle|nicky|karen|catherine|matilda|moira|serena|\bkate\b|martha|stephanie|tessa|fiona|sonia|libby|hazel|zira|aria|jenny|michelle|\bana\b|emma|natasha|clara|am[ée]lie|audrey|aur[ée]lie|marie|denise|eloise|anna|petra|helena|katja|hedda|m[óo]nica|paulina|marisol|elvira|laura|dalia|alice|federica|elsa|isabella|luciana|joana|catarina|francisca|milena|katya|kyoko|o-ren|nanami|yuna|sunhi|ting-?ting|mei-?jia|sin-?ji|xiaoxiao|lekha|swara|laila|carmit|melina|claire|ellen|zosia|ewa|klara|alva|nora|sara|satu|yelda|kanya|linh|google (?:us english|fran|deutsch|espa|ital)|x-(?:tpf|sfg|tpc|iob|iog)/i;
const MAN = /\bmale|\bman\b|daniel|\balex\b|\bfred\b|aaron|arthur|gordon|rishi|thomas|jorge|diego|\bluca\b|yuri|otoya|\bdavid\b|\bmark\b|\bguy\b|christopher|\beric\b|roger|steffan|ryan|george|james|oliver|\blee\b|\btom\b|evan|nathan|albert|\bralph\b|\bjunior\b|reed|rocko|grandpa|eddy|x-(?:iol|iom|tpd)/i;
/** Joke voices that some computers list first. */
const TOY = /bells|boing|bubbles|cellos|jester|organ|superstar|trinoids|whisper|wobble|zarvox|bad news|good news|bahh|eloquence|compact|espeak/i;

const SCRIPT: [RegExp, string][] = [[/[\p{Script=Hiragana}\p{Script=Katakana}]/gu, 'ja'], [/\p{Script=Hangul}/gu, 'ko'], [/\p{Script=Han}/gu, 'zh'], [/\p{Script=Cyrillic}/gu, 'ru'], [/\p{Script=Greek}/gu, 'el'], [/\p{Script=Hebrew}/gu, 'he'], [/\p{Script=Arabic}/gu, 'ar'], [/\p{Script=Devanagari}/gu, 'hi'], [/\p{Script=Thai}/gu, 'th']];
const COMMON: Record<string, string[]> = {
  en: 'the of and is to in that it was what which how why a an for on with are you'.split(' '), fr: 'le la les des une un est que dans pour et du qui sur pas je il elle au ce'.split(' '), es: 'el los las una un que en por con para es del y no se lo su'.split(' '),
  de: 'der die das und ist nicht ein eine mit den von zu ich es auf im'.split(' '), it: 'il che di una un per non sono della gli è la le si'.split(' '), pt: 'o os uma um que não para com do da em é as se'.split(' '), nl: 'de het een en van niet dat is op ik zijn'.split(' '),
};
export function languageOf(text: string): string {
  const letters = (text.match(/\p{L}/gu) ?? []).length || 1;
  // A π or a Δ does not make a sentence Greek.
  for (const [script, lang] of SCRIPT) if ((text.match(script) ?? []).length > letters * 0.3) return lang;
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? [], votes = Object.entries(COMMON).map(([lang, common]) => [lang, words.filter((w) => common.includes(w)).length] as const).sort((a, b) => b[1] - a[1]);
  const [best, second] = votes; return best && best[1] >= 2 && best[1] > (second?.[1] ?? 0) ? best[0] : 'en';
}

export function choose<V extends { name: string; lang: string; localService: boolean; voiceURI: string }>(voices: V[], lang: string, here = 'en-US', offline = false): V | undefined {
  const worth = (v: V) => { const name = `${v.name} ${v.voiceURI}`; return (WOMAN.test(name) ? 8 : 0) - (MAN.test(name) ? 8 : 0) - (TOY.test(name) ? 16 : 0) + (/premium|enhanced|natural|neural|siri/i.test(name) ? 4 : 0) + (v.lang.replace('_', '-').toLowerCase() === here.toLowerCase() ? 2 : 0) - (offline && !v.localService ? 32 : 0); };
  return voices.filter((v) => v.lang.toLowerCase().startsWith(lang)).sort((a, b) => worth(b) - worth(a))[0];
}

const synth = () => (typeof speechSynthesis === 'undefined' ? null : speechSynthesis);
/** Whether this device can speak by itself. Many Linux computers cannot. */
export const canSpeak = () => !!synth()?.getVoices().length;
let primed = false;
/** An iPhone lets its own voice speak later only if something was asked of it during a tap. Nothing is heard. */
export function prime() { const s = synth(); if (primed || !s || !navigator.userActivation?.isActive) return; primed = true; const u = new SpeechSynthesisUtterance(' '); u.volume = 0; s.speak(u); }

/** Held here because browsers forget an utterance nobody points at, and then never say that it ended. */
let speaking: SpeechSynthesisUtterance | null = null;
/** Speak. True when it was spoken to the end, false when it could not be. `mark` is called at each word. */
export async function ownVoice(text: string, rate: number, stopped: Promise<unknown>, mark: () => void = () => {}): Promise<boolean> {
  const s = synth(); if (!s) return false;
  if (!s.getVoices().length) await Promise.race([new Promise((r) => s.addEventListener('voiceschanged', r, { once: true })), new Promise((r) => setTimeout(r, 400))]);
  const lang = languageOf(text), u = (speaking = new SpeechSynthesisUtterance(text)), voice = choose(s.getVoices(), lang, navigator.language, !navigator.onLine);
  if (voice) { u.voice = voice; u.lang = voice.lang; } else u.lang = lang;
  u.rate = rate;
  return new Promise((done) => {
    // Some browsers never report the end, so it is worked out from the length as well.
    let begun = false, late = setTimeout(() => finish(false), 2500);
    const finish = (ok: boolean) => { clearTimeout(late); u.onend = u.onerror = u.onstart = u.onboundary = null; if (speaking === u) speaking = null; done(ok); };
    u.onstart = () => { begun = true; mark(); clearTimeout(late); late = setTimeout(() => { s.cancel(); finish(true); }, 3000 + (text.length * 130) / rate); };
    u.onboundary = mark; u.onend = () => finish(begun); u.onerror = () => finish(false);
    void stopped.then(() => { s.cancel(); finish(true); });
    s.cancel(); s.speak(u);
  });
}
