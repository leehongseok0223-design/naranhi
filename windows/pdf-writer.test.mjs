import test from 'node:test'
import assert from 'node:assert/strict'
import {createPDF} from './web/pdf-writer.mjs'

const revision='01abcdef'.repeat(8)
// A one-pixel RGB JPEG, including non-UTF-8 bytes.
const jpeg=Buffer.from('/9j/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/wAARCAABAAEDAREAAhEAAxEA/8QAJgABAAAAAAAAAAAAAAAAAAAAABABAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACAAMAAD8AA//Z','base64')
const page={width:595.25,height:842.5,pixelWidth:1,pixelHeight:1,jpeg,lines:[]}
const line={text:'한글 번역문',x:12.5,y:40,width:75,height:15}

test('PDF header, binary streams and all object offsets survive page buffer reuse',async()=>{
 const writer=createPDF(revision)
 const mutable=new Uint8Array(jpeg)
 writer.addPage({...page,jpeg:mutable,lines:[line]})
 mutable.fill(0)
 writer.addPage(page)
 const blob=writer.finish()
 assert.equal(blob.type,'application/pdf')
 const pdf=Buffer.from(await blob.arrayBuffer()).toString('latin1')
 assert.ok(pdf.startsWith('%PDF-1.7\n%Naranhi-Revision: '+revision+'\n'))
 const [,offset]=/startxref\n(\d+)\n%%EOF\s*$/.exec(pdf)
 const [xref,range,free,...entries]=pdf.slice(Number(offset)).split('\n')
 assert.equal(xref,'xref')
 assert.equal(free,'0000000000 65535 f ')
 const count=Number(range.split(' ')[1])
 assert.equal(entries[count-1],'trailer')
 for(let n=1;n<count;n++){
  assert.match(entries[n-1],/^\d{10} 00000 n $/)
  assert.ok(pdf.startsWith(n+' 0 obj\n',Number(entries[n-1].slice(0,10))))
 }
 const streams=Array.from(pdf.matchAll(/\/Length (\d+) >>\nstream\n/g))
 assert.equal(streams.length,6)
 for(const match of streams){
  assert.ok(pdf.startsWith('\nendstream',match.index+match[0].length+Number(match[1])))
 }
 assert.equal(pdf.split(jpeg.toString('latin1')).length-1,2)
})

test('PDF.js extracts Korean, special characters and surrogate pairs across font boundaries',async()=>{
 const pdfjs=await import('./web/pdf.min.mjs')
 pdfjs.GlobalWorkerOptions.workerSrc=new URL('./web/pdf.worker.min.mjs',import.meta.url).href
 const writer=createPDF(revision)
 const text='번역 (A\\B) <연구> % # / 😀 日本語 中文 café Ελληνικά'
 const many=Array.from({length:540},(_,i)=>String.fromCodePoint(0xac00+i)).join('')
 writer.addPage({...page,lines:[{...line,text,width:360},{...line,text:many,y:75,width:540,height:1}]})
 writer.addPage({...page,width:320,height:190})
 const task=pdfjs.getDocument({data:await writer.finish().arrayBuffer(),stopAtErrors:true})
 try{
  const doc=await task.promise
  assert.equal(doc.numPages,2)
  const first=await doc.getPage(1)
  assert.deepEqual(first.view,[0,0,page.width,page.height])
  const {items,styles}=await first.getTextContent({disableNormalization:true})
  assert.equal(items.map(item=>item.str).join(''),text+many)
  const {transform,fontName,height}=items[0]
  const {ascent,descent}=styles[fontName]
  assert.equal(transform[4],line.x)
  assert.ok(Math.abs(items[0].width-360)<0.01)
  assert.equal(transform[5]+height*ascent,page.height-line.y)
  assert.equal(transform[5]+height*descent,page.height-line.y-line.height)
  const second=await doc.getPage(2)
  assert.deepEqual(second.view,[0,0,320,190])
  assert.equal((await second.getTextContent()).items.length,0)
 }finally{await task.destroy()}
})

test('a blank page needs no font and long strings have bounded PDF operands',async()=>{
 const empty=createPDF(revision)
 empty.addPage({...page,lines:[{...line,text:'  '}]})
 assert.doesNotMatch(await empty.finish().text(),/\/Subtype \/Type3|\/ToUnicode/)
 const writer=createPDF(revision)
 const text='가😀'.repeat(20000)
 writer.addPage({...page,lines:[{...line,text}]})
 const blob=writer.finish()
 assert.equal(writer.finish(),blob)
 const runs=Array.from((await blob.text()).matchAll(/<([0-9a-f]+)> Tj/g),match=>match[1])
 assert.ok(runs.every(run=>run.length<=8192))
 assert.equal(runs.join(''),'0102'.repeat(20000))
})

test('invalid revisions and dimensions cannot enter the PDF syntax',()=>{
 for(const bad of [revision+'\n',revision.toUpperCase(),revision.slice(1),'',null]){
  assert.throws(()=>createPDF(bad))
 }
 const writer=createPDF(revision)
 for(const invalid of [{width:NaN},{height:0},{pixelWidth:0.5},{jpeg:new Uint8Array()},{lines:[{...line,x:Infinity}]}]){
  assert.throws(()=>writer.addPage({...page,...invalid}))
 }
 writer.addPage(page)
 writer.finish()
 assert.throws(()=>writer.addPage(page))
})
