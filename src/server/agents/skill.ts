/** The skill: how to teach with Scry. One file, kept with the code and served as it stands. */
import SKILL from '../../../skills/scry/SKILL.md';

export const skill = SKILL, URI = 'skill://scry/SKILL.md';
/** The lines between the dashes. Only `key: value`, which is all this file uses. */
export const frontmatter = Object.fromEntries((/^---\n([\s\S]*?)\n---/.exec(SKILL)?.[1] ?? '').split('\n').flatMap((l) => { const m = /^([\w-]+):\s*(.+)$/.exec(l); return m ? [[m[1]!, m[2]!.replace(/^(["'])(.*)\1$/, '$2')]] : []; }));
const bytes = new TextEncoder().encode(SKILL);
let digest = '';
/** The entry the Skills extension of MCP lists. */
export async function listed() {
  digest ||= 'sha256:' + Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
  return { uri: URI, frontmatter, resources: [{ uri: URI, digest, size: bytes.length }] };
}
