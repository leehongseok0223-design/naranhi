import test from 'node:test'
import assert from 'node:assert/strict'
import {pdfLines,blocks,translateBlocks,decodeLayout,fitText} from './web/layout.mjs'
import {imagePDF} from './web/pdf-export.mjs'

test('embedded subset names retain bold and italic without synthetic font flags',()=>{
 const page={getViewport:()=>({scale:1,width:600,height:800,convertToViewportPoint:(x,y)=>[x,800-y]}),commonObjs:{has:()=>true,get:name=>({name})}}
 const items=['Bold','Italic','BoldItalic'].map((style,i)=>({fontName:'ABCDEF+CharisSIL-'+style,str:'Title',height:11,width:72,transform:[11,0,0,11,32,700-i*50]}))
 assert.deepEqual(pdfLines(page,items).map(b=>b.runs[0].style),[1,2,3])
})

test('translation layout measures each selected family',()=>{
 const ctx={measureText:()=>({width:6})}
 for(const family of ['"Noto Serif KR",serif','"Noto Sans KR",sans-serif','"Malgun Gothic",sans-serif']){
  fitText(ctx,{text:'한글'},100,40,12,family)
  assert.ok(ctx.font.endsWith(family),ctx.font)
 }
})

test('paragraphs preserve column breaks and normalize PDF positions',()=>{
 const page={getViewport:()=>({scale:1,width:600,height:800,convertToViewportPoint:(x,y)=>[x,800-y]})}
 const item=(str,x,y)=>({str,width:80,height:10,transform:[10,0,0,10,x,y]})
 const boxes=pdfLines(page,[item('Study',60,720),item('population',145,720),item('Methods',60,707),item('Results',330,720)])
 assert.deepEqual(boxes.map(b=>b.text),['Study population Methods','Results'])
 assert.equal(boxes[0].x,.1)
 assert.equal(boxes[1].x,.55)
})

test('layout requires the matching text cache and finite geometry',async()=>{
 const source=blocks([{text:'Abstract',x:10,y:20,w:80,h:8,scan:true}],100,100)
 const result=await translateBlocks(source,async body=>{
  assert.equal(body,'NARANHI_BLOCKS\n["Abstract"]')
  return '["초록"]'
 })
 assert.equal(result[0].scan,true)
 assert.deepEqual(decodeLayout(JSON.stringify(result),'초록'),result)
 assert.equal(decodeLayout(JSON.stringify(result),'old'),null)
 assert.equal(decodeLayout(JSON.stringify([{...result[0],x:'bad'}]),'초록'),null)
 await assert.rejects(translateBlocks(source,async()=>'[]'))
})

test('PDF byte offsets include compressed image streams',async()=>{
 const blob=await imagePDF([1,4],async()=>({width:300,height:500,canvas:{
  width:600,height:1000,toBlob:cb=>cb(new Blob([new Uint8Array([255,0,128])]))
 }}))
 const pdf=Buffer.from(await blob.arrayBuffer()).toString('latin1')
 assert.ok(pdf.includes('/Count 2'))
 const offset=Number(pdf.match(/startxref\n(\d+)/)[1])
 assert.equal(pdf.slice(offset,offset+4),'xref')
 const rows=pdf.slice(offset).split('\n')
 for(let i=1;i<=8;i++)assert.ok(pdf.slice(Number(rows[2+i].slice(0,10))).startsWith(i+' 0 obj'))
})

const page={getViewport:()=>({scale:1,width:600,height:800,convertToViewportPoint:(x,y)=>[x,y]}),
 commonObjs:{has:()=>true,get:name=>({bold:name.includes('B'),italic:name.includes('I')})}}
const item=(str,x,y,fontName='',width=20)=>({str,width,height:10,fontName,transform:[10,0,0,10,x,y]})

test('keeps aligned table cells distinct in both drawing orders and separates figure captions',()=>{
 const cells=[item('A',10,20),item('B',36,20),item('C',10,33),item('D',36,33)]
 for(const order of [[0,1,2,3],[0,2,1,3]]){
  const result=pdfLines(page,order.map(i=>cells[i]).concat(item('Fig. 1. Plot',10,46)))
  assert.deepEqual(result.map(b=>b.text),[...order.map(i=>cells[i].str),'Fig. 1. Plot'])
 }
 assert.equal(pdfLines(page,[item('Body',10,10),item('Table 2',10,22)]).length,2)
})

test('mixed emphasis follows translated phrases and stays out of plain text',async()=>{
 const source=pdfLines(page,[item('Key',10,20,'BI'),item('result',33,20),item('Note',10,50,'I')])
 const result=await translateBlocks(source,async body=>{
  assert.deepEqual(JSON.parse(body.split('\n')[1]),['[[nh3]]Key [[nh0]]result','Note'])
  return '["[[nh3]]주요 [[nh0]]결과","참고"]'
 })
 assert.deepEqual(result[0].runs,[{start:0,style:3},{start:3,style:0}])
 assert.equal(result[1].runs[0].style,2)
 assert.deepEqual(decodeLayout(JSON.stringify(result),'주요 결과\n\n참고'),result)
 const fallback=await translateBlocks(source,async()=>'["주요 결과","참고"]')
 assert.deepEqual(fallback[0].runs,[{start:0,style:0}])
 result[0].runs[1].start=99
 assert.equal(decodeLayout(JSON.stringify(result),'주요 결과\n\n참고'),null)
})

test('short text grows within limits and long words fit narrow boxes',()=>{
 const ctx={measureText(t){
  const size=parseFloat(this.font)
  return {width:t.length*size,actualBoundingBoxAscent:size*.44,actualBoundingBoxDescent:size*.44}
 }}
 const short=fitText(ctx,{text:'짧음'},100,10,10)
 assert.ok(short.size>10&&short.size<=11)
 const paragraph=fitText(ctx,{text:'짧음',rows:3},100,36,10)
 assert.ok(paragraph.size>11&&paragraph.size<=11.8)
 const long=fitText(ctx,{text:'longwordlongword'},30,20,10)
 assert.ok(long.size<10)
 assert.ok((long.lines.length*1.12-.12)*long.size<=20)
 assert.ok(long.lines.every(l=>l.at(-1).x+l.at(-1).w<=30))
})

test('scanned paragraphs mask only individual OCR lines',()=>{
 const source=blocks([{text:'A',x:10,y:10,w:60,h:10,scan:true},{text:'B',x:10,y:23,w:20,h:10,scan:true}],100,100)
 assert.deepEqual(source[0].masks,[[.1,.1,.6,.1],[.1,.23,.2,.1]])
})

test('Korean fills the remaining line without breaking an English name or punctuation',()=>{
 const ctx={measureText:t=>({width:[...t].length*parseFloat(ctx.font)})}
 function rows(text){
  const {lines}=fitText(ctx,{text,rows:2},60,21.2,10)
  return lines.map(line=>line.map(p=>p.text).join(''))
 }
 assert.deepEqual(rows('일이 가능하다고 본다.'),['일이 가능하','다고 본다.'])
 assert.deepEqual(rows('이번에는 Lee 연구'),['이번에는','Lee 연구'])
 assert.deepEqual(rows('하나\n\n둘'),['하나','둘'])
})
