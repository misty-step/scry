-- Once, with 0.18.0: the NATO alphabet is one concept, not three runs of
-- letters. In each library that added the set, move every card (with its
-- schedule and history) into the first untouched section, then drop the empty
-- ones. Sections a learner renamed are left alone. Safe to run again.
CREATE TABLE nato_merge AS
  SELECT id, user_id, pinned, min(id) OVER (PARTITION BY parent_id) keep,
    min(EXISTS(SELECT 1 FROM paused_topics p WHERE p.idea_id=ideas.id)) OVER (PARTITION BY parent_id) paused,
    max(pinned) OVER (PARTITION BY parent_id) pin
  FROM ideas
  WHERE origin='starter:nato-alphabet' AND parent_id IS NOT NULL AND deleted_at=0
    AND title IN ('Letters A–I','Letters J–R','Letters S–Z','Alfa to India','Juliett to Romeo','Sierra to Zulu');
UPDATE items SET idea_id=(SELECT keep FROM nato_merge m WHERE m.id=items.idea_id)
  WHERE idea_id IN (SELECT id FROM nato_merge WHERE id<>keep);
UPDATE learning_resources SET idea_id=(SELECT keep FROM nato_merge m WHERE m.id=learning_resources.idea_id)
  WHERE idea_id IN (SELECT id FROM nato_merge WHERE id<>keep);
UPDATE study_sessions SET scope_idea_id=(SELECT keep FROM nato_merge m WHERE m.id=scope_idea_id)
  WHERE scope_idea_id IN (SELECT id FROM nato_merge WHERE id<>keep);
-- Stay paused only if every section was; one pin pins the whole.
DELETE FROM paused_topics WHERE idea_id IN (SELECT keep FROM nato_merge WHERE paused=0);
UPDATE ideas SET title='NATO phonetic alphabet', summary='The 26 code words for spelling anything aloud, A to Z.',
    pinned=(SELECT pin FROM nato_merge m WHERE m.id=ideas.id)
  WHERE id IN (SELECT keep FROM nato_merge);
DELETE FROM ideas WHERE id IN (SELECT id FROM nato_merge WHERE id<>keep);
DROP TABLE nato_merge;
