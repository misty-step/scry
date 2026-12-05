package web

import (
	"fmt"
	"html/template"
)

// Scry's brand mark, L3-S3, the Fanned Scry Reveal · Cobalt Tilt (DESIGN.md,
// Brand mark and wordmark; [S113-3], restored exactly in [S125-1]). The
// canonical SVG is binding and verbatim: on a 32 x 32 grid, three solid
// portrait cards, each 16 x 19 with 2.5 px corners, back to front:
//
//   - the back card, upright, at (5, 10);
//   - the middle card, upright, at (7, 7.5);
//   - the top card at (11, 3.5), rotated 10 degrees clockwise around
//     (19, 14), with its prompt bar (9 x 2, rx 1, at 85% opacity) at
//     (14.5, 7) inside the same rotated group, so the bar rides the tilt.
//
// markLayers is that drawing with a class on each layer; the fill attributes
// are the light pair, and the style sheet switches every layer to the dark
// pair in dark mode (the mark's own fixed colours, never the theme tokens).
// scripts/render-brand.py writes the same numbers into every other surface;
// TestDesign_S125_1_CanonicalSVGIsDesignVerbatim reads DESIGN.md's blocks
// and checks both.
var markLayers = []string{
	`<rect class="mark-back" x="5" y="10" width="16" height="19" rx="2.5" fill="#CBD5E1"/>`,
	`<rect class="mark-middle" x="7" y="7.5" width="16" height="19" rx="2.5" fill="#1E293B"/>`,
	`<g transform="rotate(10 19 14)">`,
	`<rect class="mark-top" x="11" y="3.5" width="16" height="19" rx="2.5" fill="#0562EF"/>`,
	`<rect class="mark-bar" x="14.5" y="7" width="9" height="2" rx="1" fill="#FFFFFF" opacity="0.85"/>`,
	`</g>`,
}

// brandMark renders the canonical mark scaled whole to 24 px for the top
// bar, 8 px before "scry". It is decorative: the wordmark link already says
// "scry, home". It never animates and only ever appears beside the wordmark
// (layout.html).
func brandMark() template.HTML {
	s := `<svg class="mark" viewBox="0 0 32 32" width="24" height="24" fill="none" aria-hidden="true" focusable="false">`
	for _, part := range markLayers {
		s += part
	}
	return template.HTML(s + `</svg>`)
}

// emblem is the Scry companion emblem ([S141-1]): a prism eye over a recall
// arc, drawn on the mark's 32 x 32 grid in the M2 · C1 family's own fills
// (the cobalt iris is the mark's top card, the prism facet its prompt bar).
// The eye outline is a hairline in the current ink; the arc ends on a node, the
// card coming back round. It is decorative wherever it appears (the hero
// kicker and the footer), so it is hidden from assistive tech. The iris
// group carries data-emblem-iris so landing.js can let the footer's eye
// follow the pointer by a pixel or two.
func emblem(size int, class string) template.HTML {
	return template.HTML(fmt.Sprintf(`<svg class="emblem %s" viewBox="0 0 32 32" width="%d" height="%d" fill="none" aria-hidden="true" focusable="false">`+
		`<path class="emblem-lid" d="M3 16C8 8.5 24 8.5 29 16C24 23.5 8 23.5 3 16Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>`+
		`<g class="emblem-iris" data-emblem-iris>`+
		`<circle class="emblem-pupil" cx="16" cy="16" r="5.2" fill="#0562EF"/>`+
		`<path class="emblem-facet" d="M16 12.4L19.3 18.1H12.7Z" fill="#FFFFFF" opacity="0.9"/>`+
		`</g>`+
		`<path class="emblem-arc" d="M6.5 25.5A13 13 0 0 0 25.5 25.5" stroke="#0562EF" stroke-width="1.6" stroke-linecap="round"/>`+
		`<circle class="emblem-node" cx="25.5" cy="25.5" r="1.9" fill="#0562EF"/>`+
		`<circle class="emblem-seed" cx="6.5" cy="25.5" r="1.1" fill="currentColor"/>`+
		`</svg>`, template.HTMLEscapeString(class), size, size))
}
