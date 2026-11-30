// Package scry embeds the canonical agent skill shipped with Scry.
package scry

import _ "embed"

//go:embed SKILL.md
var Markdown string
