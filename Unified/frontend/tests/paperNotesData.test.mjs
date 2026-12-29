import test from 'node:test'
import assert from 'node:assert/strict'
import {readReview,draftNotes,fillBlanks,noteText} from '../src/paperNotesData.ts'

const source={id:'paper',page:2,text:'The study included 48 students.'}
const original={page:2,side:'original',text:source.text}
const translated={page:2,side:'translated',text:'학생 48명이\n연구에 참여했다.'}
const parse=(text,sources=[source])=>draftNotes(text,sources,'paper',3)

test('paper notes preserve unrelated data and reject invalid stored notes',()=>{
  assert.deepEqual(readReview(''),{})
  const record={extra:'v1',paperNotes:{fields:{'내 생각':'내 기록'},quotes:[translated]}}
  assert.deepEqual(readReview(JSON.stringify(record)),record)
  for(const value of ['{','null','[]','{"paperNotes":null}',...[
    {fields:{'내 생각':123},quotes:[]},{fields:{},quotes:[null]},
    {fields:{},quotes:[{...original,page:0}]},{fields:{},quotes:[{...original,side:'unknown'}]}
  ].map(paperNotes=>JSON.stringify({paperNotes}))])assert.throws(()=>readReview(value))
})
test('only verified excerpts of the active paper and bounded page numbers qualify',()=>{
  const foreign={...source,id:'other'}
  const invalid=[foreign,{...source,page:4},{...source,page:0},{...source,page:1.5},{...source,text:'  '}]
  assert.throws(()=>parse('[연구 목적] 목적',invalid),/근거/)
  assert.throws(()=>parse('서식 없는 문장'),/항목/)
  assert.throws(()=>parse('[내 생각] 자동 작성'),/항목/)
  assert.deepEqual(parse('[연구 목적] 목적',[...invalid,source]).quotes,[original])
})
test('multiline draft fills blanks once and never supplies personal thoughts',()=>{
  const draft=parse('**[연구 목적]** 연구 질문\n2. 연구 방법: 학생 48명\n교실 실험\n- [주요 결과] 회상률 차이\n### 한계와 시사점\n일반화에 주의\n[내 생각] 자동 생성 금지')
  const current={fields:{'연구 목적':'내 질문','주요 결과':'  '},quotes:[translated,original]}
  const updated=fillBlanks(current,draft)
  assert.deepEqual(updated.fields,{'연구 목적':'내 질문','주요 결과':'회상률 차이','연구 방법':'학생 48명\n교실 실험','한계와 시사점':'일반화에 주의'})
  assert.deepEqual(updated.quotes,[translated,original])
  assert.deepEqual(fillBlanks(updated,draft),updated)
  assert.equal(current.fields['연구 방법'],undefined)
})
test('Markdown keeps bibliographic information, page, side and multiline evidence',()=>{
  const text=noteText('Example\nStudy',{fields:{'내 생각':'후속 과제'},quotes:[translated,original]},
    {authors:'Lee',journal:'Test Journal',year:'2025',doi:'10.1234/example'})
  assert.match(text,/^# Example Study\n\nLee · 2025 · Test Journal · DOI 10.1234\/example/)
  assert.match(text,/## 내 생각\n\n후속 과제/)
  assert.match(text,/> 2쪽 · 번역  \n> 학생 48명이\n> 연구에 참여했다\./)
  assert.match(text,/> 2쪽 · 원문/)
  assert.doesNotMatch(text,/## 연구 목적/)
})
