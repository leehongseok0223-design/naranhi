import test from 'node:test'
import assert from 'node:assert/strict'
import {readingOrder} from '../src/readOrder.ts'
const sequence=(...args)=>readingOrder(...args).map(r=>r.side[0]+r.index).join(' ')
test('read a translated page in English then Korean, one sentence at a time',()=>{
 assert.equal(sequence(3,3,[]),'o0 t0 o1 t1 o2 t2')
})
test('merged paragraphs and unmatched captions do not shift later pairs',()=>{
 assert.equal(sequence(6,4,[{start:1,end:3,first:1,last:2},{start:4,end:6,first:2,last:4}]),
   'o0 t0 o1 o2 t1 o3 o4 t2 o5 t3')
})
test('overlapping or reversed mappings retain both languages, once, in order',()=>{
 const items=readingOrder(7,8,[{start:1,end:3,first:1,last:3},{start:0,end:4,first:0,last:4},{start:2,end:6,first:3,last:6}])
 for(const [side,n] of [['original',7],['translated',8]])assert.deepEqual(items.filter(item=>item.side===side).map(item=>item.index),Array.from({length:n},(_,i)=>i))
})
