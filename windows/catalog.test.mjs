import test from 'node:test'
import assert from 'node:assert/strict'
import {folders,paperList,pdfInfo} from './web/catalog.mjs'

const papers=[
 {title:'old.pdf',count:10},
 {title:'example.pdf',folder:'교육',count:3,info:{title:'Research',author:'A. Kim'}},
 {title:'article.pdf',folder:'교육',count:8,info:{title:'Learning',author:'B. Lee'}}
]
test('legacy filenames, PDF titles and authors are searchable within a collection',()=>{
 assert.deepEqual(paperList(papers,'','OLD','recent'),[papers[0]])
 for(const query of ['research','  A. KIM ','EXAMPLE.PDF']){
  assert.deepEqual(paperList(papers,'교육',query,'recent'),[papers[1]])
 }
 assert.deepEqual(paperList(papers,'교육','old','recent'),[])
})
test('sorting and merging folders preserve the underlying recent order',()=>{
 assert.deepEqual(folders({papers,folders:['교육','연구']}),['교육','연구'])
 assert.deepEqual(paperList(papers,'교육','','title'),[papers[2],papers[1]])
 assert.deepEqual(paperList(papers,null,'','pages').map(p=>p.count),[10,8,3])
 assert.deepEqual(paperList(papers,null,'','author').map(p=>p.count),[3,8,10])
 assert.deepEqual(paperList(papers,null,'','recent').map(p=>p.count),[10,3,8])
})
test('missing metadata is safe and creation dates are not inferred as publication years',async()=>{
 assert.deepEqual(await pdfInfo({getMetadata:async()=>{throw Error()}},123),{size:123})
 assert.deepEqual(await pdfInfo({getMetadata:async()=>({info:{Title:'  Sample\nPaper ',Author:' A. Kim ',CreationDate:'D:20261101'}})},234),
  {size:234,title:'Sample Paper',author:'A. Kim'})
})
test('XMP cover date, author sequence and article locator are preserved',async()=>{
 const xmp={'prism:coverdate':'2026-12-01','prism:volume':'11','prism:pagerange':'100684','dc:creator':['Anna Lee','David Park']}
 const result=await pdfInfo({getMetadata:async()=>({info:{Author:'Anna Lee'},metadata:{get:k=>xmp[k]}})},125)
 assert.deepEqual(result,{size:125,title:'',author:'Anna Lee; David Park',year:'2026',volume:'11',pages:'100684'})
})

import {audit,reviewTSV,tsvCell} from './web/research.mjs'
test('DOI metadata and first-page candidates drive duplicate checks only inside the selected set',async()=>{
 const a=await pdfInfo({getMetadata:async()=>({info:{Title:'Title A',Custom:{DOI:'10.1234/abc',PublicationYear:'2025',Journal:'Journal'}}})},124)
 const b=await pdfInfo({getMetadata:async()=>({info:{Title:'TITLE A'}}),getPage:async()=>({getTextContent:async()=>({items:[{str:'https://doi.org/10.1234/ABC.'}]})})},19)
 assert.equal(a.year,'2025')
 assert.equal(a.journal,'Journal')
 assert.equal(b.doi,'10.1234/ABC')
 const rows=audit([{info:a},{info:b}])
 for(const row of rows){
  assert(row.flags.some(f=>f.includes('제목 중복 후보')))
  assert(row.flags.some(f=>f.includes('DOI 중복 후보')))
 }
 assert(!audit([{info:a}])[0].flags.some(f=>f.includes('중복 후보')))
 assert(audit([papers[0]])[0].flags[0].includes('제목'))
})
test('TSV protects untrusted fields, attributes excerpts by page and excludes image bytes',async()=>{
 for(const prefix of ['=','+','-','@','＝','＋','＠','－'])assert(tsvCell(' \t'+prefix+'1').startsWith("'"))
 const rows=audit([{id:'abc',title:'@file.pdf',count:3}])
 const result=await reviewTSV(rows,['=question','',''],new Map([['abc',{decision:'포함',note:'+hello'}]]),async()=>({memo:'hello\tworld',clips:[{page:2,text:'-first\nsecond'},{page:3,image:'secret',box:{left:'1%'}}]}))
 const lines=result.trim().split('\r\n')
 assert.equal(lines.length,3)
 for(const l of lines)assert.equal(l.split('\t').length,18)
 assert(lines[1].includes("\t2\t번역문 발췌\t'-first second"))
 assert(lines[2].includes('left=1%'))
 assert(!result.includes('secret'))
})
