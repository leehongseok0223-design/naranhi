import test from 'node:test'
import assert from 'node:assert/strict'
import {compileScript,pageRanges,scriptPage} from '../src/audioScript.ts'
import {sampleText} from '../src/sample.ts'

test('demo export keeps the title and numbers, drops the repeating page label',()=>{
  const body=compileScript([1,2,3].map(page=>({page,text:sampleText(page)})),true)
  assert.match(body.text,/읽기 시간과 회상 능력/)
  assert.match(body.text,/48명/)
  assert.match(body.text,/4분 이상\t24/)
  assert.doesNotMatch(body.text,/가상 연구 예시|총 3쪽 중/)
  assert.equal(body.count,3)
})
test('a missing translated page is identified, not replaced by source text',()=>{
  const body=compileScript([{page:3,text:'제1장\n본문.'},{page:4,text:'   '},{page:5,text:'제2장\n다음.'}])
  assert.deepEqual(body,{text:'제1장\n본문.\n\n제2장\n다음.',skipped:[4],count:2})
  assert.equal(pageRanges([1,2,3,5,8,9]),'1–3, 5, 8–9')
})
test('join wrapped lines and respect bibliography headers, tabs and new paragraphs',()=>{
  const long='This sentence spans multiple lines and includes a con-'
  assert.equal(scriptPage(long+'\ntinuation.'),long.slice(0,-1)+'tinuation.')
  for(const next of ['References','참 고 문 헌','3. Results','서울\t8\t12']){
    assert.equal(scriptPage(long+'\n'+next),long+'\n'+next)
  }
  assert.equal(scriptPage(long+'\n\nNew paragraph.'),long+'\nNew paragraph.')
})
