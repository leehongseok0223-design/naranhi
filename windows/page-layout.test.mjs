import assert from 'node:assert/strict'
import test from 'node:test'
import {pageLayout,storePage,translatePage,paragraphBoxes} from './web/translated-blocks.mjs'

const block={text:'Abstract',x:.1,y:.23,w:.34,h:.02,font:.02,rows:1,runs:[{start:0,style:0}]}
test('migrating old pages keeps the original text and binds PDF boxes to that exact revision',()=>{
 const boxes=[{...block,text:'초록'}],old='기존 초록\n번역'
 assert.equal(pageLayout(undefined,old),null)
 const {raw,text}=storePage(boxes,old)
 assert.equal(text,old)
 assert.deepEqual(pageLayout(raw,old),boxes)
 assert.equal(pageLayout(raw,'수정본'),null)
 assert.equal(pageLayout(raw.replace('"x":0.1','"x":999'),old),null)
 const fresh=storePage(boxes)
 assert.deepEqual(pageLayout(fresh.raw,fresh.text),boxes)
})
test('keep unmodified page furniture and references at the original coordinates',async()=>{
 const boxes=[{...block,y:.02,text:'A. Lee'},block,{...block,text:'References'},{...block,text:'Citation'}]
 const result=await translatePage(boxes,async body=>{
  assert.equal(body,'NARANHI_BLOCKS\n["Abstract"]')
  return '["초록"]'
 })
 assert.equal(result[1].text,'초록')
 assert.equal(result[1].x,block.x)
 for(const i of [0,2,3])assert.equal(result[i].keep,true)
})
test('paragraph merging keeps separate columns distinct',()=>{
 const result=paragraphBoxes([block,{...block,y:.255,text:'Study'},{...block,x:.56,y:.23,text:'Introduction'}])
 assert.deepEqual(result.map(b=>b.text),['Abstract Study','Introduction'])
})

test('journal masthead, conference, and reference section stay out of translation requests',async()=>{
 const names=['Computers and Education: Artificial Intelligence','journal homepage: example.org','International Conference on Education','한국교육학회','Learning Sciences']
 const boxes=names.map((text,i)=>({...block,text,y:.08+i*.035}))
 boxes.push(block,{...block,text:'7. R E F E R E N C E S'},{...block,text:'Smith, A. Learning.'})
 const result=await translatePage(boxes,async body=>{
  assert.deepEqual(JSON.parse(body.split('\n')[1]),['Abstract'])
  return '["초록"]'
 },{journal:'Learning Sciences'})
 assert.ok(result.slice(0,names.length).every(b=>b.keep))
 assert.equal(result.at(-1).reference,true)
})

test('reference continuation preserves OCR and translation resumes at an appendix',async()=>{
 const context={references:true}
 const citations=[{...block,text:'Lee, A. Learning theory.',scan:true}]
 const kept=await translatePage(citations,()=>assert.fail('unexpected translation request'),context)
 assert.equal(kept[0].keep,true)
 const mixed=await translatePage([...citations,{...block,text:'Appendix A'},block],async body=>{
  assert.deepEqual(JSON.parse(body.split('\n')[1]),['Appendix A','Abstract'])
  return '["부록 A","초록"]'
 },context)
 assert.equal(mixed[0].reference,true)
 assert.equal(mixed[2].text,'초록')
})
test('a sentence mentioning association near the top of a table is translatable',async()=>{
 const cell={...block,y:.2024,text:'The association is equally strong when monitoring and reconstruction are minimal.'}
 const [result]=await translatePage([cell],async()=>JSON.stringify(['연관성은 동일하다.']))
 assert.equal(result.text,'연관성은 동일하다.')
})
test('inline citation does not turn a table sentence into a reference',async()=>{
 const [cell]=await translatePage([{...block,text:'Why learning depends on distributed networks of people, tools, and information resources (Siemens, 2005).'}],async()=>JSON.stringify(['분산 네트워크에 의존하는 이유(Siemens, 2005).']))
 assert.match(cell.text,/분산 네트워크/)
})
