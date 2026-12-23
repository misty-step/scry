/** A large library, made inside the database in about a second: thousands of ideas, most of them learned, with years of answers. */
import { DAY, dayOf, startOf } from '../src/shared/memory.ts';

export interface Size { ideas: number; topics: number; /** Of a hundred, how many have been learned */ learned?: number; /** Of a hundred learned, how many are waiting */ late?: number; answers?: number }
export async function large(db: D1Database, owner: number, now: number, tz: string, { ideas, topics, learned = 60, late = 12, answers = 5 }: Size): Promise<void> {
  const start = startOf(dayOf(now, tz), tz), run = (sql: string, ...v: unknown[]) => db.prepare(sql).bind(...v).run(), upTo = (from: number, to: number) => `WITH RECURSIVE x(n) AS (SELECT ${from} UNION ALL SELECT n+1 FROM x WHERE n<${to - 1})`, id = (n: string) => `printf('i_${owner}_%06d',${n})`, per = Math.ceil(ideas / topics);
  await run(`${upTo(0, topics)} INSERT INTO topic(id,owner,title,kind,state,keep,position,created_at,updated_at) SELECT printf('t_${owner}_%03d',n),?1,'Topic '||n,'subject','learning',0.9,n,?2,?2 FROM x`, owner, now - 900 * DAY);
  for (let from = 0; from < ideas; from += 5000) {
    const some = upTo(from, Math.min(ideas, from + 5000)), met = `(n%${per})*100<${learned}*${per}`;
    await run(`${some} INSERT INTO idea(id,owner,topic,title,claim,kind,position,taught_at,created_at,updated_at) SELECT ${id('n')},?1,printf('t_${owner}_%03d',n/${per}),'Idea number '||n,'What idea number '||n||' says, in a sentence of about the usual length for one.','fact',n%${per},CASE WHEN ${met} THEN ?2 ELSE 0 END,?2,?2 FROM x`, owner, now - 800 * DAY);
    await run(`${some} INSERT INTO question(id,owner,idea,kind,rung,prompt,body,answer,parts,why,state,asked_at,created_at,updated_at) SELECT printf('q_${owner}_%06d_%d',x.n,r.value),?1,${id('x.n')},CASE r.value WHEN 1 THEN 'choose' ELSE 'recall' END,r.value,'What is there to say about number '||x.n||', asked in way '||r.value||'?','{"kind":"recall","accept":[],"long":false}','What it says','[{"says":"What it says","core":true}]','Because.','ready',CASE WHEN ${met} THEN ?2+x.n*1000+r.value ELSE 0 END,?2,?2 FROM x, json_each('[1,3,4,5]') r`, owner, now - 300 * DAY);
    // A spread of strengths, and of days on which they fall due.
    await run(`${some} INSERT INTO memory(idea,owner,s,f,d,state,step,at,due,reps,lapses,misses,solid,rung,ours) SELECT ${id('n')},?1,5+(n*7919)%400,2+(n*104729)%30,3+(n%5),2,0,?2-(1+(n*31)%60)*86400000,CASE WHEN (n*37)%100<${late} THEN ?3-((n*13)%20)*86400000 ELSE ?3+(1+(n*53)%180)*86400000 END,${answers},n%3,0,1,2+n%4,1 FROM x WHERE ${met}`, owner, now, start);
    for (let a = 0; a < answers; a++) {
      const at = `?2-(1+(x.n*31)%60+${a * 40})*86400000`;
      await run(`${some} INSERT INTO answer(id,owner,idea,question,asked,at,reply,outcome,judged,counts,took,expected,tz) SELECT printf('a_${owner}_%06d_%d',x.n,${a}),?1,${id('x.n')},printf('q_${owner}_%06d_3',x.n),'{"prompt":"What is there to say about number '||x.n||'?","answer":"What it says","body":{"kind":"recall"}}',${at},'{"text":"something they said","how":"typed"}',CASE WHEN (x.n+${a})%9=0 THEN 'miss' ELSE 'right' END,'{"by":"model","parts":[]}',1,4000+(x.n*13)%9000,0.75+((x.n*7+${a})%25)/100.0,?3 FROM x WHERE ${met}`, owner, now, tz);
      await run(`${some} INSERT INTO evidence(idea,at,answer,owner,question,tz,outcome,counts,expected) SELECT ${id('x.n')},${at},printf('a_${owner}_%06d_%d',x.n,${a}),?1,printf('q_${owner}_%06d_3',x.n),?3,CASE WHEN (x.n+${a})%9=0 THEN 'miss' ELSE 'right' END,1,0.75+((x.n*7+${a})%25)/100.0 FROM x WHERE ${met}`, owner, now, tz);
    }
  }
}
