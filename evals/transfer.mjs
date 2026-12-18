// Local, public fixtures only. Send one packet per fresh solver. Keep the key separate.
import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";

const read = name => readFileSync(new URL('./datasets/' + name + '.jsonl', import.meta.url), 'utf8').trim().split('\n').map(row => JSON.parse(row));
const base = read('explainer'), tasks = read('transfer'), teaching = read('teaching');
const ids = rows => rows.map(row => row.id);
assert.equal(new Set(ids(base)).size, 15);
assert.deepEqual(ids(base), ids(tasks));
assert.deepEqual(ids(base), ids(teaching));
assert.equal(new Set(tasks.map(row => row.task)).size, tasks.length);
const [arg,seed] = process.argv.slice(2);
assert.ok(['0','1','2','3','key'].includes(arg) && seed, 'Usage: node evals/transfer.mjs 0|1|2|3|key SEED');
const hash = id => createHash('sha256').update(seed + ':' + id).digest('hex');
const rows = tasks.map((t,i) => ({...t,...teaching[i],...base[i]})).sort((a,b) => hash(a.id).localeCompare(hash(b.id)));
const packets = Array.from({length:4},(_,n) => rows.map((row,i)=>{
  const {id,scene,contrast,task,expected,question,evidence,capability,shortcut} = row;
  for(const value of [scene,contrast,task,expected,question,evidence,capability,shortcut]) assert.ok(value?.trim());
  assert.notEqual(question,task);
  const lessons = {reference: question+' '+expected, contrast: scene+' '+contrast, removed: scene, empty:''};
  const format = Object.keys(lessons)[(n+i)%4], lesson = lessons[format];
  assert.ok(!lesson.includes(task));
  const token = hash(id+'-'+n).slice(0,10);
  return {blind:{token,task,lesson},key:{token,id,format,evidence,capability,shortcut}};
}).sort((a,b) => a.blind.token.localeCompare(b.blind.token)));
assert.equal(new Set(packets.flat().map(x=>x.key.token)).size,60);
for(const id of ids(base)) assert.equal(new Set(packets.flat().filter(x=>x.key.id===id).map(x=>x.key.format)).size,4);
const output = arg==='key' ? packets.flat().map(x=>x.key) : packets[arg].map(x=>x.blind);
for(const row of output) console.log(JSON.stringify(row));
