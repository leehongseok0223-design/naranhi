import {test} from 'node:test'
import assert from 'node:assert/strict'
import {textSections} from '../src/textFile.ts'
test('TXT and Markdown markers follow original PDF page numbers including gaps',()=>{
 const parts=textSections('[2쪽]\r\n한글\r\n\r\nEnglish.\n\n[8쪽]\n다음 쪽\n<!-- 12쪽 -->\n끝.')
 assert.deepEqual(parts,[{body:'한글\n\nEnglish.',pdfPage:2},{body:'다음 쪽',pdfPage:8},{body:'끝.',pdfPage:12}])
})
test('Long plain text has bounded pages, no invented PDF links or split Unicode',()=>{
 const content='문'.repeat(7999)+'✨🚲'.repeat(4500)
 const pages=textSections(content)
 assert.equal(pages.map(p=>p.body).join(''),content)
 assert.ok(pages.every(p=>!p.pdfPage && p.body.length<=8000 && p.body.isWellFormed()))
})
