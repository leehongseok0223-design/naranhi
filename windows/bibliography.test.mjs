import test from 'node:test'
import assert from 'node:assert/strict'
import {fromRIS,fromCrossref,firstPageInfo,reference} from './web/bibliography.mjs'

test('Korean RIS retains author order, volume, issue, pages and KCI number',()=>{
 const info=fromRIS('TY - JOUR\nAU - 김가람\nAU - 이나래\nTI - 논문\nJO - 연구\nPY - 2025\nVL - 8\nIS - 2\nSP - 10\nEP - 17\nUR - https://www.kci.go.kr/?artiId=ART002358582')
 assert.deepEqual(info,{title:'논문',journal:'연구',author:'김가람; 이나래',year:'2025',volume:'8',issue:'2',pages:'10–17',kci:'ART002358582'})
})
test('use issue year over early online publication date',()=>{
 const info=fromCrossref({title:['Study'],author:[{family:'Lee',given:'H.'}],issued:{'date-parts':[[2010]]},'published-print':{'date-parts':[[2012]]},'container-title':['Journal'],volume:'7',issue:'1',page:'25-43'})
 assert.equal(reference({info}),'Lee, H. (2012). Study. Journal, 7(1), 25-43.')
})
test('parse journal header without interpreting submission dates',()=>{
 assert.deepEqual(firstPageInfo('Received 2025\nEducation: AI 11 (2026) 100684'),{journal:'Education: AI',year:'2026',volume:'11',pages:'100684'})
 assert.deepEqual(firstPageInfo('Learning (2012) 7:25–43'),{journal:'Learning',year:'2012',volume:'7',pages:'25–43'})
 assert.deepEqual(firstPageInfo('Received 2021-04-01'),{})
})
