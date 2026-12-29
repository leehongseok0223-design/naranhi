import test from 'node:test'
import assert from 'node:assert/strict'
import {referenceState,skipReferences} from '../src/readSections.ts'
test('References across pages end at the appendix or next chapter',()=>{
 const state=referenceState()
 const raw='Conclusion.\n7. References\n[1] Kim, 2011. 🚲'
 const first=skipReferences(raw,state)
 assert.equal(first.length,raw.length)
 assert.equal(first.trim(),'Conclusion.')
 assert.ok(state.inside&&state.excluded)
 assert.equal(skipReferences('Lee (2007). Title.\nAnother paper.',state).trim(),'')
 assert.equal(skipReferences('More papers.\nAppendix A. Dataset\nScores of 24 students.',state).trim(),'Appendix A. Dataset\nScores of 24 students.')
 assert.ok(!state.inside)
})
test('Korean and English headings do not hide running prose or a contents row',()=>{
 for(const title of ['참 고 문 헌','Ⅳ. 인용 문헌','### Bibliography','Works Cited','참고문헌 목록','9. Literature cited','**References**']){
   const state=referenceState()
   assert.equal(skipReferences('본문.\n'+title+'\n홍길동(2008). 연구방법론.\n부록 1\n내용.',state).replace(/\s+/g,' '),'본문. 부록 1 내용.')
 }
 for(const text of ['We checked the references.','References ......... 15','참고문헌에서 확인했다.','The bibliography has 42 works.']){
   assert.equal(skipReferences(text,referenceState()),text)
 }
})
