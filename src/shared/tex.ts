/** LaTeX as people write it on cards, in characters anyone can read: H_2O → H₂O, \frac{a}{b} → a/b. What will not go stays as it was typed. */
const SUP = Object.fromEntries([...'0123456789+-=()ni'].map((c, i) => [c, [...'⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿⁱ'][i]!])), SUB = Object.fromEntries([...'0123456789+-=()aeox'].map((c, i) => [c, [...'₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎ₐₑₒₓ'][i]!]));
const small = (s: string, map: Record<string, string>, mark: string) => { const c = [...s.replace(/−/g, '-')]; return !s ? '' : c.every((x) => map[x]) ? c.map((x) => map[x]).join('') : c.length === 1 || /^\w+$/.test(s) ? mark + s : `${mark}(${s})`; };
export const raised = (s: string) => small(s, SUP, '^'), lowered = (s: string) => small(s, SUB, '_');

const WORDS: Record<string, string> = Object.fromEntries('alpha α beta β gamma γ delta δ epsilon ε varepsilon ε zeta ζ eta η theta θ vartheta ϑ iota ι kappa κ lambda λ mu μ nu ν xi ξ pi π rho ρ sigma σ tau τ upsilon υ phi φ varphi φ chi χ psi ψ omega ω Gamma Γ Delta Δ Theta Θ Lambda Λ Xi Ξ Pi Π Sigma Σ Phi Φ Psi Ψ Omega Ω times × cdot · div ÷ pm ± mp ∓ leq ≤ le ≤ geq ≥ ge ≥ neq ≠ ne ≠ approx ≈ equiv ≡ sim ∼ simeq ≃ propto ∝ infty ∞ partial ∂ nabla ∇ sum ∑ prod ∏ int ∫ oint ∮ iint ∬ to → rightarrow → longrightarrow ⟶ leftarrow ← leftrightarrow ↔ Rightarrow ⇒ Leftarrow ⇐ Leftrightarrow ⇔ implies ⇒ iff ⇔ mapsto ↦ uparrow ↑ downarrow ↓ rightleftharpoons ⇌ in ∈ notin ∉ ni ∋ subset ⊂ subseteq ⊆ supset ⊃ supseteq ⊇ cup ∪ cap ∩ setminus ∖ emptyset ∅ varnothing ∅ forall ∀ exists ∃ neg ¬ lnot ¬ land ∧ wedge ∧ lor ∨ vee ∨ oplus ⊕ otimes ⊗ circ ∘ bullet • star ⋆ ast ∗ dagger † hbar ℏ ell ℓ Re ℜ Im ℑ aleph ℵ angle ∠ perp ⊥ parallel ∥ mid ∣ degree ° prime ′ ldots … dots … cdots ⋯ vdots ⋮ langle ⟨ rangle ⟩ lfloor ⌊ rfloor ⌋ lceil ⌈ rceil ⌉ therefore ∴ because ∵ vert | Vert ‖ lbrace { rbrace } colon : gg ≫ ll ≪'.split(' ').reduce<[string, string][]>((all, x, i, a) => (i % 2 ? all : [...all, [x, a[i + 1]!]]), []));
const NAMES = /^(sin|cos|tan|cot|sec|csc|arcsin|arccos|arctan|sinh|cosh|tanh|log|ln|lg|exp|lim|max|min|sup|inf|det|dim|ker|deg|gcd|arg|Pr|mod|bmod)$/;
const WRAP = /^(text|textbf|textit|textrm|mathrm|mathbf|mathit|mathsf|mathtt|mathcal|mathbb|mathfrak|boldsymbol|bm|operatorname|mbox|hbox|ce|underline|overline|bar|displaystyle|boxed)$/;
const DROP = /^(left|right|big|Big|bigg|Bigg|bigl|bigr|Bigl|Bigr|limits|nolimits|displaystyle|textstyle|scriptstyle|rm|bf|it|quad|qquad|,|;|:|!| |hspace|vspace|noindent|centering|normalsize|large|Large|small)$/;
const OVER: Record<string, string> = { vec: '\u20d7', hat: '\u0302', tilde: '\u0303', dot: '\u0307', ddot: '\u0308' };

export function untex(source: string): { text: string; whole: boolean } {
  const s = source.trim().replace(/^\${1,2}|\${1,2}$/g, ''); let i = 0, whole = true, depth = 0;
  const group = (): string => {                                                             // what one command or sign takes: {…} or one thing
    while (s[i] === ' ') i++;
    if (s[i] === '{') { i++; const t = run('}'); i++; return t; }
    if (s[i] === '\\') return command();
    const c = [...s.slice(i, i + 2)][0] ?? ''; i += c.length; return c;
  };
  const wrap = (t: string) => (/^[\p{L}\p{N}\p{M}′.,]*$/u.test(t) ? t : `(${t})`);
  const command = (): string => {
    const m = /^\\([a-zA-Z]+|.)/s.exec(s.slice(i, i + 40)); if (!m) { i++; return ''; } i += m[0].length; const name = m[1]!;
    if (s[i] === '*') i++;
    if (WORDS[name]) return WORDS[name]!;
    if (name === 'frac' || name === 'dfrac' || name === 'tfrac' || name === 'cfrac') { const a = group(), b = group(); return `${wrap(a)}/${wrap(b)}`; }
    if (name === 'binom') { const a = group(), b = group(); return `C(${a}, ${b})`; }
    if (name === 'sqrt') { let root = ''; if (s[i] === '[') { const end = s.indexOf(']', i); root = raised(untex(s.slice(i + 1, end)).text); i = end + 1; } const t = group(); return `${root}√${t.length > 1 ? `(${t})` : t}`; }
    if (OVER[name]) { const t = group(); return t.length === 1 ? t + OVER[name]! : t; }
    if (name === 'xrightarrow') { const t = group(); return t ? ` →(${t}) ` : ' → '; }
    if (NAMES.test(name)) return /[\p{L}\p{N}\\]/u.test(s[i] === ' ' ? s[i + 1] ?? '' : s[i] ?? '') ? name + ' ' : name;
    if (WRAP.test(name)) return group();
    if (DROP.test(name)) { if (/space$/.test(name)) group(); return /^(quad|qquad| |,|;|:)$/.test(name) ? ' ' : ''; }
    if (name === '\\') return '\n';
    if (/^[%$&#_{}]$/.test(name)) return name;
    if (name === 'begin' || name === 'end') { const what = group(); if (!/^(equation|align|aligned|gather|displaymath|math|split|center)\*?$/.test(what)) whole = false; return ''; }
    whole = false; return '\\' + name;
  };
  const run = (until: string): string => {
    let out = ''; if (++depth > 40) { whole = false; i = s.length; return ''; }
    while (i < s.length && s[i] !== until) {
      const c = s[i]!;
      if (c === '\\') out += command();
      else if (c === '^' || c === '_') { i++; const t = group(); out += c === '^' ? (t === '∘' ? '°' : /^[′*†]+$/.test(t) ? t : raised(t)) : lowered(t); }
      else if (c === '{') { i++; out += run('}'); i++; }
      else if (c === '}' || c === '&' || c === '$') i++;
      else if (c === '~') { out += ' '; i++; } else { out += c; i++; }
    }
    depth--; return out;
  };
  const text = run('').replace(/[ \t]{2,}/g, ' ').replace(/\n{2,}/g, '\n').trim();
  return whole && text ? { text, whole } : { text: whole ? '' : s, whole };
}
