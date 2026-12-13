import test from 'node:test'
import assert from 'node:assert/strict'
import {memoEntries,collectedMemos,findNotes,markQuote} from './web/notebook.mjs'
import {citation,differences} from './web/bibliography.mjs'

test('old notes and clips survive creation and editing of a second memo',()=>{
 const notes={memo:'원래 메모',clips:[{page:8,text:'직접 인용'}]}
 assert.equal(collectedMemos(notes),'원래 메모')
 notes.notebooks=[{title:'연구 설계',memo:''}]
 memoEntries(notes)[1].memo='질적 연구\n'+markQuote(notes.clips[0])
 const saved=JSON.parse(JSON.stringify(notes))
 assert.equal(saved.memo,'원래 메모')
 assert.equal(collectedMemos(saved),'원래 메모\n\n## 연구 설계\n질적 연구\n[8쪽] 직접 인용')
 assert.equal(findNotes(saved,'연구 설계')[0].index,1)
 assert.equal(findNotes(saved,'직접 인용')[1].page,8)
 assert.deepEqual(findNotes(saved,'  '),[])
})
test('bibliography comparison proposes missing values and leaves existing data unchecked',()=>{
 const original={author:'Kim, Min',tags:'보존',year:'2020'}
 const fields=differences(original,{year:'2020',author:'Lee, Jane',journal:'Education',source:'RIS'})
 assert.deepEqual(fields.map(f=>[f.key,f.checked]),[['author',false],['journal',true]])
 assert.equal(original.author,'Kim, Min')
})
test('citation drafts use author order and separate parenthetical and narrative forms',()=>{
 const p={info:{author:'Lee, Jane; Kim, Min',year:'2026'}}
 assert.equal(citation(p),'(Lee & Kim, 2026)')
 assert.equal(citation(p,true),'Lee and Kim (2026)')
 p.info.author+='; Park, Soo'
 assert.equal(citation(p),'(Lee et al., 2026)')
 assert.equal(citation({}),'')
})
