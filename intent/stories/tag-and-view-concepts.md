---
# status: draft (owner grilling required before merge, MIS-1215). Source: scry-ultimate-vision-audit-2026-12-09.
# Mirari front matter allows only surface, surface_kind, covers and checks, so draft status lives in this comment and the Status line below.
surface: https://scry.mistystep.io/library
covers: [internal/store, internal/web, intent/knowledge-topology.md]
checks:
  - test: go test -count=1 ./internal/web -run 'TestStory_GRAPH' && go test -count=1 ./internal/store -run 'TestConceptTags|TestAutoLink'
---
# Concepts in many places, linked on arrival [GRAPH-1] [GRAPH-2]

Status: DRAFT from the 2026-12-09 vision audit. It needs owner grilling before merge. **Respect supercortex NOW.md HOLD**: structural concept-graph runtime changes wait for Phaedrus and Kaylee's UX alignment.

## Journey

A concept can sit in several topics at once. I can study a saved view, such as a tag, a search or a set of concepts, as easily as a topic. When a new concept arrives, Scry links it to what it touches, and I can undo any link in one step.

## Contracts

- **[GRAPH-1] Tags and views.** A concept can carry several tags. A saved view (tag, concept set or search) can be focused in Study. A card reached through two views has one schedule and one charge. Export → import round-trips every tag.
- **[GRAPH-2] Automatic, undoable cross-linking.** When a concept arrives through Create, import or the API, Scry proposes typed edges (prerequisite, variant, related) to existing concepts and applies them immediately. The prerequisite graph stays a DAG. Each link is undoable in one step from the concept page. There is no approval queue.
