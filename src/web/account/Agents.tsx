import { useState } from 'react';
import type { MyMe } from '../../shared/account';
import { call, now } from '../lib/api';
import { client, tellProblem } from '../lib/data';
import { at } from '../lib/mount';
import { Button, IconButton } from '../ui/Button';
import { Input, Switch } from '../ui/Field';
import { Row } from '../ui/Page';
import { Sheet } from '../ui/Sheet';
import { toast } from '../ui/Toast';
import { change } from './mine';
import { Part } from './parts';
import s from './settings.module.css';
import { agentWords } from './words';

/** Who else may use this library. */
export function Agents({ me }: { me: MyMe }) {
  const [adding, setAdding] = useState(false);
  const stop = async (id: number, name: string) => {
    if (await change((m) => ({ ...m, agents: m.agents.filter((a) => a.id !== id) }), () => call('revoke_token', { id }))) toast({ say: `${name} can no longer sign in.`, act: { label: 'Undo', run: () => void call('revoke_token', { id, undo: true }).then(() => client.invalidateQueries({ queryKey: ['me'] })).catch(tellProblem) } });
  };
  // Whoever was here last comes first.
  const list = me.agents.toSorted((a, b) => Math.max(b.lastUsed, b.added) - Math.max(a.lastUsed, a.added)), twin = (name: string) => list.filter((a) => a.name === name).length > 1;
  return <Part title="Agents" id="agents" end={<Button size="small" onClick={() => setAdding(true)}>Add</Button>}>
    {!me.agents.length && <p className={s.after}>Claude Code and other agents can add to your library and quiz you.</p>}
    {list.map((a) => <Row key={a.id} name={a.name} note={agentWords(a, twin(a.name), now(), me.tz)}><IconButton icon="close" label={`Stop ${a.name}`} onClick={() => void stop(a.id, a.name)} /></Row>)}
    <NewAgent open={adding} onClose={() => setAdding(false)} />
  </Part>;
}

/** A name, whether it may change things, and then the one line to give it. The token is shown this once. */
function NewAgent({ open, onClose }: { open: boolean; onClose(): void }) {
  const [name, setName] = useState(''), [writes, setWrites] = useState(true), [token, setToken] = useState(''), [busy, setBusy] = useState(false);
  const line = `Add this MCP server: name "scry", address ${location.origin}${at('mcp')}, header "Authorization: Bearer ${token}"`;
  const make = async () => { if (busy || !name.trim()) return; setBusy(true); try { setToken((await call('create_token', { name: name.trim(), writes })).token); void client.invalidateQueries({ queryKey: ['me'] }); } catch (e) { tellProblem(e); } finally { setBusy(false); } };
  const copy = async (what: string, say: string) => { try { await navigator.clipboard.writeText(what); toast({ say }); } catch { toast({ say: 'This browser would not copy it. Select the text and copy it by hand.' }); } };
  const close = () => { onClose(); setTimeout(() => { setName(''); setWrites(true); setToken(''); }, 350); };
  return <Sheet open={open} onClose={close} title={token ? 'Give this to your agent' : 'Add an agent'}>
    {token ? <div className={s.sheet}>
      <code className={s.line}>{line}</code>
      <Button look="main" wide onClick={() => void copy(line, 'Copied. Paste it to your agent.')}>Copy</Button>
      <Button look="bare" onClick={() => void copy(token, 'Token copied.')}>Copy only the token</Button>
      <p className={s.after}>It is shown only now. If it gets lost, stop this agent and add it again.</p>
    </div> : <form className={s.sheet} onSubmit={(e) => { e.preventDefault(); void make(); }}>
      <Input label="Name" showLabel autoFocus placeholder="Claude Code" value={name} maxLength={60} autoComplete="off" onChange={(e) => setName(e.target.value)} />
      <Row name="May change things" note="Add topics, answer, archive"><Switch label="May change things" on={writes} onChange={setWrites} /></Row>
      <Button type="submit" look="main" wide busy={busy} disabled={!name.trim()}>Add</Button>
    </form>}
  </Sheet>;
}
