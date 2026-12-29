# Refresh repeated marks on migrated starter cards

The first migration took the first useful word in each prompt. For “NATO alphabet: A” that was “NATO”. Each idea stored its own `N` in `idea.glyph`. The library draws that text when there is no picture. The grain cache for letters uses the text, font and grain count. Actual engravings use the picture ID, display mode and grain count. No model call, picture deletion or cache purge is needed.

## Rehearse on a copy

Use a private working directory, Node 24 and a trusted, consistent SQLite snapshot with the original cards. Keep an untouched backup. A trusted D1 SQL export can also be supplied as the first argument. The tool executes that SQL locally to create a new SQLite file beside it. Keep the files out of the repository.

```sh
umask 077
node scripts/repair-glyphs.mjs /private/copy.sqlite --sql /private/marks.sql
node scripts/repair-glyphs.mjs /private/copy.sqlite --apply
node scripts/repair-glyphs.mjs /private/copy.sqlite
```

1. The first command only plans updates. Review the IDs, owners, topics and old and new marks against the snapshot. An untouched NATO starter with 26 identical Ns needs 25 changes. November already has its letter.
2. The second runs the plan on the disposable copy in a transaction. Compare the library with the backup by idea ID. Check A through Z against the words and verify that custom marks and pictures are unchanged. The last command should propose zero changes.
3. For an authorized rollout, use a fresh backup and the normal reviewed database change process. Limit the SQL to the reviewed topics. Each statement rechecks owner, topic, original starter card, version, timestamps, old glyph and absence of a picture. Stop on a count mismatch and inspect a new copy. For rollback, use the backup to restore only the changed glyphs whose rows still match the reviewed post-change state.
4. Reload the library online to fetch the changed ideas. Check the topic and an individual idea. No media files changed.

The repair deliberately skips edited rows, non-starters, singletons, lines and cards without matching migration records. The old schema cannot prove who chose a letter from its value alone. For an ambiguous item, the owner can explicitly reset the mark with the `edit` operation using the idea ID and an empty `glyph`. That operation is undoable. Leave intentional duplicates alone.
