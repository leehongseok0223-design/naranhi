import test from 'node:test'
import assert from 'node:assert/strict'
import {createNoteStore,splitBounds} from './web/memo.mjs'

test('queued edits keep the latest revision for each paper, including existing clips',async()=>{
 const jobs=[],events=[]
 const store=createNoteStore({
  read:()=>{throw Error('unexpected read')},
  enqueue:(key,encode)=>new Promise(resolve=>{jobs.push({key,encode,resolve})}),
  notify:(id,state)=>events.push([id,state])
 })
 const clips=[{page:2,text:'stored excerpt'}]
 const a=store.save('a',{memo:'earlier',clips})
 const b=store.save('b',{memo:'other',clips:[]})
 const c=store.save('a',{memo:'latest',clips})
 assert.equal(await store.load('a').then(n=>n.memo),'latest')
 assert.equal(jobs[0].key,'a-notes')
 assert.equal(jobs[0].encode(),null)
 jobs[0].resolve();await a
 assert(store.dirty('a'))
 assert.equal(jobs[1].key,'b-notes')
 assert.equal(JSON.parse(jobs[1].encode()).memo,'other')
 jobs[1].resolve();await b
 assert.equal(store.dirty('b'),false)
 assert.equal(store.dirty(),true)
 assert.deepEqual(JSON.parse(jobs[2].encode()),{memo:'latest',clips})
 jobs[2].resolve();await c
 assert.deepEqual(events.at(-1),['a','저장됨'])
 assert.equal(store.dirty(),false)
})

test('a failed save retains the edited note until a retry succeeds',async()=>{
 let fail=true
 const store=createNoteStore({
  read:()=>{throw Error('unexpected read')},notify:()=>{},
  enqueue:async()=>{if(fail)throw Error('write failed')}
 })
 const note={memo:'수정한 내용',clips:[]}
 await store.save('x',note)
 assert.equal(store.state('x'),'저장 실패')
 assert.equal(store.dirty(),true)
 assert.equal(await store.load('x'),note)
 fail=false
 await store.save('x',note)
 assert.equal(store.dirty(),false)
})

test('concurrent views of one paper share a single pending read',async()=>{
 let reads=0
 const store=createNoteStore({read:async id=>{reads++;return {memo:id,clips:[]}}})
 const [a,b]=await Promise.all([store.load('same'),store.load('same')])
 assert.equal(a,b)
 assert.equal(reads,1)
})

test('split limits retain both panes across narrow and wide windows',()=>{
 assert.deepEqual(splitBounds(0,true),[50,50])
 assert.deepEqual(splitBounds(600,true),[25,75])
 assert.deepEqual(splitBounds(1000,false),[29,71])
 assert.deepEqual(splitBounds(3000,false),[20,80])
})
