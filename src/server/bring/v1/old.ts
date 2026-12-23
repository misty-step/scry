/**
 * The first version's database, as it is read when it hands over. Anything here that is not understood stops the takeover before a single
 * row is written: a surprise on the day is worth more than a guess.
 */
export type Cell = string | number | null;
export type Row = Record<string, Cell>;
export interface Old { all<T = Row>(sql: string, ...values: Cell[]): T[] }

/** Archived, the way the first version said it: snoozed until the year 9999. */
export const ARCHIVED = 253_402_214_400;

/** Tables whose rows are carried over, with every column they are known to have. One in brackets is only there in some copies. */
const CARRIED: Record<string, string> = {
  users: 'id email auth_subject tz theme about created_at theme_seq theme_tab',
  ideas: 'id user_id parent_id title summary origin position created_at deleted_at pinned (topic_focus)',
  items: 'id user_id idea_id prompt answer exact text_title line_no source created_by created_at due_at stability difficulty reps lapses last_review deleted_at snoozed_until source_material_id variant_group_id direct_stability direct_reviewed_at direct_retention direct_due_at direct_verdict topology_held verification_deadline',
  reviews: 'id user_id item_id session_id at answer verdict reason detail via judge practice introduction graded_prompt graded_expected duration_ms notes revealed',
  review_commits: 'sequence user_id review_id agent presentation_day presentation_at',
  agent_review_receipts: 'user_id retry_key review_id fingerprint schedule',
  interactions: 'sequence user_id at actor kind idea_id item_id review_id session_id effect duration_ms timing previous_version backfilled attempt',
  learning_resources: 'id user_id item_id idea_id kind title url body created_at',
  item_tags: 'user_id item_id tag', idea_links: 'user_id a_id b_id', concept_edges: 'user_id from_concept_id to_concept_id relation confidence live',
  idea_pending_links: 'user_id idea_id title', paused_topics: 'user_id idea_id paused_at', item_bridges: 'id user_id parent_item_id bridge_item_id accept_key position created_at ended_at end_reason',
};
/** Sign-in, money, tokens and devices. The new version uses these very tables, so nothing here goes near them. */
export const KEPT = ['user', 'session', 'account', 'verification', 'passkey', 'rateLimit', 'identities', 'users', 'subscriptions', 'processed_events', 'ledger', 'usage', 'reservations', 'topups', 'subscription_attempts', 'speech_months', 'agent_tokens', 'push_subscriptions', 'reminder_settings', 'feedback', 'feedback_events', 'readwise_connections'];
/** What the first version worked out for itself, or needed only while it ran. All of it can go once nobody needs to go back. */
const SPENT = ['health', 'concept_counts', 'plan_scans', 'first_presentations', 'study_sessions', 'session_items', 'session_variant_burials', 'direct_transitions', 'interaction_context', 'review_explanations', 'studio_cache', 'tutor_cache', 'variant_groups', 'implicit_credits', 'split_settings', 'sessions', 'local_credentials', 'nato_merge'];
/** The live version never wrote these. Someone's words or pictures would be in them, so rows here want a person to look. */
const EMPTY: Record<string, string> = { drafts: '', suggestions: `status='pending'`, learn_runs: '', idea_diagrams: '', visual_image_jobs: 'data IS NOT NULL', card_visual_aids: 'active=1', study_goals: `goal<>''`, plan_candidates: '', plan_decisions: '', plan_attempts: '', kept_questions: '', question_splits: '', application_checks: '' };
const OURS = /^(sqlite_|_cf_|d1_|_litestream_)/;

export interface Trouble { name: string; say: string; n: number; examples: string[] }
const words = (list: string) => list.split(' '), bare = (c: string) => c.replace(/[()]/g, '');

/** Everything in the copy that this does not know what to do with. `known` are the new version's own tables. */
export function troubles(old: Old, known: ReadonlySet<string>): Trouble[] {
  const found: Trouble[] = [], add = (name: string, say: string, rows: unknown[]) => { if (rows.length) found.push({ name, say, n: rows.length, examples: rows.slice(0, 5).map(String) }); };
  const tables = old.all<{ name: string }>(`SELECT name FROM sqlite_master WHERE type='table'`).map((t) => t.name).filter((t) => !OURS.test(t)), ask = (name: string, say: string, sql: string, ...v: Cell[]) => add(name, say, old.all<{ id: Cell }>(sql, ...v).map((r) => r.id));
  add('missing_table', 'A table the first version has is not in this copy', Object.keys(CARRIED).filter((t) => !tables.includes(t)));
  add('unknown_table', 'A table nobody has told this about', tables.filter((t) => !CARRIED[t] && !KEPT.includes(t) && !SPENT.includes(t) && !(t in EMPTY) && !known.has(t)));
  if (found.length) return found;
  for (const [t, list] of Object.entries(CARRIED)) {
    const has = old.all<{ name: string }>('SELECT name FROM pragma_table_info(?)', t).map((c) => c.name), all = words(list).map(bare);
    add('unknown_column', 'A column nobody has told this about', has.filter((c) => !all.includes(c)).map((c) => `${t}.${c}`)); add('missing_column', 'A column that should be there is not', words(list).filter((c) => c[0] !== '(' && !has.includes(c)).map((c) => `${t}.${c}`));
  }
  for (const [t, where] of Object.entries(EMPTY)) if (tables.includes(t)) { const n = old.all<{ n: number }>(`SELECT COUNT(*) n FROM ${t} ${where && `WHERE ${where}`}`)[0]!.n; if (n) found.push({ name: t, say: `Rows in ${t}, which the live version never wrote. They would stay behind`, n, examples: [] }); }
  if (found.some((f) => f.name.endsWith('_column'))) return found;

  add('broken_reference', 'Rows that point to something that is not there', old.all<{ table: string; rowid: number }>('SELECT "table", rowid FROM pragma_foreign_key_check').map((r) => `${r.table} ${r.rowid}`));
  ask('strangers', 'Cards in a topic that belongs to somebody else', 'SELECT i.id FROM items i JOIN ideas d ON d.id=i.idea_id WHERE d.user_id<>i.user_id'); ask('strangers', 'Reviews of a card that belongs to somebody else', 'SELECT r.id FROM reviews r JOIN items i ON i.id=r.item_id WHERE i.user_id<>r.user_id');
  ask('deep_topic', 'Topics more than one level down', 'SELECT c.id FROM ideas c JOIN ideas p ON p.id=c.parent_id WHERE p.parent_id IS NOT NULL');
  ask('origin', 'Topics from somewhere this does not know', `SELECT id FROM ideas WHERE origin<>'' AND origin NOT GLOB 'starter:*' AND origin NOT GLOB 'readwise:*'`);
  ask('made_by', 'Cards made by something this does not know', `SELECT id FROM items WHERE created_by NOT IN ('learner','readwise') AND created_by NOT GLOB 'agent:*'`);
  ask('highlight', 'Cards from Readwise that do not say which highlight they are', `SELECT id FROM items WHERE created_by='readwise' AND (NOT json_valid(source) OR json_extract(CASE WHEN json_valid(source) THEN source ELSE '{}' END,'$.external_id') IS NULL)`);
  // Seconds, as whole numbers, between 1970 and 2100.
  const far = 4_102_444_800, odd = (c: string) => `(typeof(${c})<>'integer' OR ${c}<0 OR ${c}>${far})`;
  ask('time', 'Cards with a time that is not a number of seconds', `SELECT id FROM items WHERE ${['created_at', 'due_at', 'last_review', 'deleted_at'].map(odd).join(' OR ')} OR (snoozed_until<>${ARCHIVED} AND ${odd('snoozed_until')})`);
  ask('time', 'Reviews with a time that is not a number of seconds', `SELECT id FROM reviews WHERE ${odd('at')} OR at=0`); ask('time', 'Topics with a time that is not a number of seconds', `SELECT id FROM ideas WHERE ${odd('created_at')} OR ${odd('deleted_at')}`);
  ask('schedule', 'Reviewed cards whose schedule makes no sense', `SELECT id FROM items WHERE reps<0 OR lapses<0 OR (reps>0 AND (typeof(stability) NOT IN ('real','integer') OR stability<=0 OR difficulty<1 OR difficulty>10 OR last_review<=0 OR due_at<=0))`);
  ask('verdict', 'Reviews with a verdict this does not know', `SELECT id FROM reviews WHERE verdict NOT IN ('right','close','missed')`);
  return found;
}

/** The passage card the live version made of every highlight, so that one somebody rewrote can be told from one nobody touched. */
export function completion(text: string): { prompt: string; answer: string; lead: string } {
  const all = text.trim().split(/\s+/).slice(0, 22), n = Math.max(1, Math.floor(all.length / 3)), lead = all.slice(0, -n).join(' '), tail = all.slice(-n).join(' '), size = (s: string) => new TextEncoder().encode(s).length;
  if (size(lead) > 850 || size(tail) > 1800 || !lead) { const chars = Array.from(text).slice(0, 100), at = Math.floor(chars.length * 0.65), first = chars.slice(0, at).join(''); return { prompt: `Complete the passage: “${first}…”`, answer: chars.slice(at).join(''), lead: first }; }
  return { prompt: `Complete the passage: “${lead} …”`, answer: tail, lead };
}
