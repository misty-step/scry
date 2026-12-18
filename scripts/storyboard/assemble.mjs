// Publish only reviewed screen captures. Never copy a capture directory wholesale.
import { readFileSync, writeFileSync, mkdirSync, readdirSync, unlinkSync } from 'node:fs'
import { resolve, join } from 'node:path'
import assert from 'node:assert/strict'

const source = resolve(process.argv[2] || 'bin/storyboard')
const web = resolve('internal/web')
const journeys = [
  'First visit', 'Return and recover', 'Start a library', 'Ask a question',
  'Answer a question', 'Flag a question', 'Understand a mistake', 'Inspect a review', 'Check understanding',
  'Try an idea', 'Finish a session', 'Change the subject', 'Keep practicing', 'Recall exact words', 'Learn with a diagram', 'Explore a concept',
  'Find a topic', 'Manage a concept', 'Restore a card', 'Add study material', 'Build prerequisites',
  'Plan practice', 'Preferences', 'Trial and billing'
].map(title => ({title, frames:[]}))
const studies = new Set([
  'account-signup','account-weak','account-new','account-signin','account-retry',
  'study-almost','study-compact','study-correct','study-details','study-incorrect',
  'study-question','study-reply','study-typing',
  'library-all','library-queued','library-learning','library-mastering',
  'library-topic','library-pinned','library-missing','library-matching',
])
const clips = new Set(['account-faq','study-almost','study-details','library-learning'])
const files = new Map()
const seen = new Set()

for (const recipe of ['account','study','library','more','apply']) {
  function inputs(device) {
    const folder = join(source, recipe+'-'+device)
    return JSON.parse(readFileSync(join(folder,'frames.json'),'utf8')).map(({id,group,title,action,components,path}) => {
      path = path.replace(/\/(?:[0-9]+|[0-9a-f]{32})(?=\/|$)/g,'/:id')
      assert(/^\/[a-z/:_-]*$/.test(path) && !path.includes('//'),path)
      assert(/^[a-z][a-z-]+$/.test(id) && id.startsWith(recipe+'-'),id)
      return {id,group,title,action,components,path}
    })
  }
  const desktop = inputs('desk')
  assert.deepEqual(desktop, inputs('phone'))
  for (const {id,group,...info} of desktop) {
    assert(!seen.has(id), id)
    seen.add(id)
    const print = studies.delete(id)
    for (const device of ['desk','phone']) {
      for (const edition of print ? ['','print'] : ['']) {
        const data = readFileSync(join(source,edition,recipe+'-'+device,id+'.webp'))
        assert.equal(data.toString('ascii',8,12),'WEBP')
        files.set((edition ? 'print-' : '') + device + '/' + id + '.webp',data)
      }
    }
    const motion = clips.delete(id)
    if (motion) {
      info.components.push('Motion')
      files.set('motion/'+id+'.mp4',readFileSync(join(source,'motions',id+'.mp4')))
    }
    const frames = journeys.find(j => j.title === group).frames
    const before = {'more-upgrade':'account-card','more-queued':'library-lesson'}[id]
    const index = before ? frames.findIndex(f => f.id === before) : frames.length
    assert(index >= 0, id)
    frames.splice(index,0,{id,...info,print,...(motion ? {motion} : {})})
  }
}
assert.equal(clips.size,0)
assert.equal(studies.size,0,[...studies].join(', '))
assert(journeys.every(group => group.frames.length))
for (const device of ['desk','phone','print-desk','print-phone']) {
  const out = join(web,'static/storyboard',device)
  mkdirSync(out,{recursive:true})
  for (const item of readdirSync(out)) {
    if (item.endsWith('.webp') && !files.has(device+'/'+item)) unlinkSync(join(out,item))
  }
}
mkdirSync(join(web,'static/storyboard/motion'),{recursive:true})
for (const [name,bytes] of files) writeFileSync(join(web,'static/storyboard',name),bytes)
writeFileSync(join(web,'storyboard.json'), JSON.stringify(journeys,null,2)+'\n')
console.log(seen.size,'screens in',journeys.length,'journeys,',files.size,'assets')
