import test from 'node:test'
import assert from 'node:assert/strict'
import {pageLayout,renderTranslation,translationChunks} from './web/page-layout.mjs'
import {pageCount,pdfRevision,translationName} from './web/translation-pdf.mjs'

const viewport={width:600,height:800,scale:1,convertToViewportPoint:(x,y)=>[x,800-y]}
const line=(str,x,y,w,size=10)=>({str,transform:[size,0,0,size,x,800-y],width:w,hasEOL:true})

test('group text in alternating columns without absorbing a figure or table values',()=>{
 const items=[
  line('A research paper',45,42,270,22),
  line('Learning with feed-',45,96,180),line('Students used',300,96,180),
  line('back in class.',45,109,172),line('a guide.',300,109,130),
  line('15.5',45,280,24),line('p = 0.25',270,280,60),
  line('https://example.org',45,350,100)
 ]
 const layout=pageLayout({items},viewport)
 assert.deepEqual(layout.paragraphs,['A research paper','Learning with feedback in class.','Students used a guide.'])
 assert.equal(layout.rows.length,items.length)
 assert.equal(layout.blocks[0].bold,true)
 assert.equal(layout.blocks[1].height,23)
 assert.equal(layout.blocks[1].x,45)
 assert.equal(layout.blocks[2].x,300)
})

test('keep narrow numerical cells separate from each group label in a two-row table',()=>{
 const items=[
  line('Participants were assigned to two groups.',40,65,175),
  {...line('Control group',40,100,72),hasEOL:false},line('7',118,100,5),
  {...line('Treatment group',40,113,72),hasEOL:false},line('8',118,113,5)
 ]
 const layout=pageLayout({items},viewport)
 assert.deepEqual(layout.paragraphs,[items[0].str,'Control group','Treatment group'])
 assert.deepEqual(layout.rows.filter(r=>r.x===118).map(r=>r.text),['7','8'])
 assert.ok(layout.blocks.slice(1).every(b=>b.x+b.width<=112))
})

// Exercise the real placement and fallback decisions with a small canvas stub.
// The only artwork under the original text is a one-device-pixel grey rule.
async function renderSample(t){
 const {OPS}=await import('./web/pdf.min.mjs')
 const previous=globalThis.document
 t.after(()=>{if(previous===undefined)delete globalThis.document;else globalThis.document=previous})
 globalThis.document={createElement(){
  const canvas={getContext:()=>ctx}
  const ctx={
   canvas,measureText:text=>({width:Array.from(text).length*10}),
   save(){},restore(){},scale(){},drawImage(){},fillText(){},fillRect(){},
   getImageData(x,y,w,h){
    const data=new Uint8ClampedArray(w*h*4).fill(255)
    const row=this.ruleY-y,col=this.ruleX-x
    const grey=[229,229,229,255]
    if(row>=0&&row<h)for(let i=0;i<w;i++)data.set(grey,4*(row*w+i))
    if(col>=0&&col<w)for(let i=0;i<h;i++)data.set(grey,4*(i*w+col))
    return {data,width:w,height:h}
   }
  }
  return canvas
 }}
 return async({ruleY,ruleX,footnote})=>{
  const items=[line('Effect of the intervention',40,100,120)]
  if(footnote)items.push(line('1',154,footnote,4,6))
  const page={
   pageNumber:1,getViewport:({scale})=>({...viewport,scale}),
   getOperatorList:async()=>({fnArray:[OPS.constructPath,OPS.showText]}),
   render({canvasContext,viewport,operationsFilter}){
    if(!operationsFilter||operationsFilter(0)){
     canvasContext.ruleY=Math.floor(ruleY*viewport.scale)
     canvasContext.ruleX=Math.floor(ruleX*viewport.scale)
    }
    return {promise:Promise.resolve()}
   }
  }
  return renderTranslation(page,pageLayout({items},viewport),'효과')
 }
}

test('keep a faint hairline crossing translated glyphs intact without rejecting clear boxes',async t=>{
 const render=await renderSample(t)
 assert.equal((await render({ruleY:80,ruleX:30})).kind,'layout')
 for(const rule of [{ruleY:97},{ruleX:55}]){
  const result=await render(rule)
  assert.equal(result.kind,'combined')
  assert.ok(result.lines.some(r=>r.text==='효과'))
  assert.ok(result.lines.some(r=>r.text==='Effect of the intervention'))
 }
})

test('check the original erase margin for footnotes even when the translation is short',async t=>{
 const render=await renderSample(t)
 assert.equal((await render({footnote:112})).kind,'layout')
 // Original ends at y=102. The note starts at 102.4, beyond the letters
 // but inside the erase margin at the far right of the original line.
 const result=await render({footnote:107.2})
 assert.equal(result.kind,'combined')
 assert.ok(result.lines.some(r=>r.text==='1'&&r.x===154))
})

test('recognize reference pages, scans and text rotated independently of the paper',()=>{
 const ref=pageLayout({items:[line('References',40,100,79),line('Smith et al.',40,120,93)]},viewport)
 assert.equal(ref.keep,true)
 const scan=pageLayout({items:[{type:'beginMarkedContent'}]},viewport)
 assert.equal(scan.source,'')
 const angled={...line('Label',33,60,38),transform:[0,10,-10,0,33,740]}
 const result=pageLayout({items:[angled,line('Body',50,60,50)]},viewport)
 assert.deepEqual(result.paragraphs,['Body'])
 assert.equal(result.rows[0].angled,true)
})

test('batch translations by paragraph and preserve Unicode at the chunk boundary',()=>{
 assert.deepEqual(translationChunks(['ABC','DEF','GHI'],8),['ABC\n\nDEF','GHI'])
 const parts=translationChunks(['논문📚abc','end'],3)
 assert.deepEqual(parts,['논문📚','abc','end'])
 assert.ok(parts.every(s=>s.isWellFormed()))
})

test('distinguish saved PDFs by paper, provider, language, content and page count',async()=>{
 const key='a'.repeat(64)+'-codex_ko_pdf',cache={1:'가',3:'나'}
 const digest=await pdfRevision(key,3,cache)
 assert.match(digest,/^[0-9a-f]{64}$/)
 assert.equal(digest,await pdfRevision(key,3,{3:'나',1:'가'}))
 for(const k of [key.replace('ko','en'),key.replace('codex','claude'),key.replace('a','b')]){
  assert.notEqual(digest,await pdfRevision(k,3,cache))
 }
 assert.notEqual(digest,await pdfRevision(key,4,cache))
 assert.notEqual(digest,await pdfRevision(key,3,{...cache,2:'추가'}))
 assert.notEqual(digest,await pdfRevision(key,3,{...cache,3:'수정'}))
})

test('count only existing nonempty translations and keep partial files separate',()=>{
 assert.equal(pageCount({1:'가',2:' ',3:'나',4:'bad',0:'bad',extra:'bad'},3),2)
 const paper={title:'수업: 질문과 대답.PDF'}
 assert.equal(translationName(paper,'ko','codex',true,'pdf'),'수업_ 질문과 대답-번역-ko-codex-부분.pdf')
 assert.equal(translationName(paper,'fr','claude',false,'txt'),'수업_ 질문과 대답-번역-fr-claude.txt')
})
