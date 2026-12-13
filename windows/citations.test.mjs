import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {cite,styles} from './web/citations.mjs'
import {tableRows,restoreStyles} from './web/reading.mjs'
import {diagramLabels} from './web/recognition.mjs'

const read=file=>readFileSync(new URL('./web/csl/'+file,import.meta.url),'utf8')
const locales={'en-US':read('locales-en-US.xml')}
const paper={info:{author:'Anna Lee; David Park',title:'Study',year:'2026',journal:'Journal',volume:'11',pages:'100684'}}
test('APA 7 is first and handles named authors and article numbers',()=>{
 assert.equal(styles[0][0],'apa')
 const result=cite(paper,'apa',read('apa.csl'),locales)
 assert.equal(result[0][1],'(Lee & Park, 2026)')
 assert.equal(result[1][1],'Lee and Park (2026)')
 assert.match(result[2][1],/Article 100684/)
 assert.match(result[2][2],/<i>Journal/)
})
test('each bundled CSL style produces a citation and a reference offline',()=>{
 for(const [id] of styles){
  const entries=cite(paper,id,read(id+'.csl'),locales,'25')
  assert.equal(entries.at(-1)[0],'참고문헌',id)
  assert.ok(entries.every(([,text])=>text&&!text.includes('NO_PRINTED_FORM')),id)
 }
})
test('table ends before body paragraphs and header retains bold style',()=>{
 const cell=(x,y,text)=>({x,y,w:.16,h:.02,font:.014,text})
 const boxes=[cell(.1,.1,'표 1'),cell(.1,.14,'이름'),cell(.4,.14,'내용'),cell(.1,.17,'A'),cell(.4,.17,'B'),cell(.1,.36,'본문')]
 assert.equal(tableRows(boxes,0).length,2)
 restoreStyles(boxes,[])
 assert.equal(boxes[1].runs[0].style,1)
})
test('diagram OCR joins adjacent label lines without merging parallel nodes',()=>{
 const line=(x,y,text)=>({x,y,text,w:70,h:12})
 const out=diagramLabels([line(10,10,'Generative'),line(130,10,'Learner'),line(10,25,'Al')],300,200)
 assert.deepEqual(out.map(b=>b.text),['Generative AI','Learner'])
})
