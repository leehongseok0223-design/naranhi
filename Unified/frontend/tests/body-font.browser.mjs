import {createRequire} from 'node:module'
import {build} from 'esbuild'
import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'
const {chromium}=createRequire(import.meta.url)('playwright-core')
const app=await build({stdin:{loader:'tsx',resolveDir:process.cwd(),contents:`
import {createRoot} from 'react-dom/client'
import Document from './src/Document'
import {translatedPDF} from './src/pdfExport'
import './src/styles.css'
const blank=document.createElement('canvas').toDataURL()
const lines=[],target=[]
function row(text,translated,y,size,width,bold=false){
  lines.push({x:50,y,width,size,height:size,text,bold,color:'#111111',italic:false})
  target.push(translated)
}
row('1. Introduction','1. 서론',24,16,165,true)
const prose='학생들은 목표를 세우고 자신의 학습 과정을 점검했다. '
for(const [y,n,size,leading,length] of [[65,6,12,15,29],[183,6,11.8,14,55],[300,2,12,15,32]]){
  for(let i=0;i<n;i++)row('The participants reviewed their learning goals and the results of the study'+(i===n-1?'.':''),
    prose.repeat(3).slice(0,length),y+i*leading,size,i===n-1?320:440)
}
row('Note. Sample only.','주. 예시 자료.',370,8,200)
const cite='Annu. Rev. Psychol. 2001.52:1-26. '
const site='arjournals.annualreviews.org'
row(cite+'Downloaded from '+site,cite+site+'에서 다운로드함',385,8,380)
row('by Sample University on 01/25/09. For personal use only.','다운로드 기관: Sample University, 01/25/09. 개인적 용도로만 사용 가능.',395,8,380)
const page={width:540,height:410,number:1,image:blank,background:blank,lines,text:lines.map(l=>l.text).join('\\n')}
const text=target.join('\\n')
window.go.main.App.Preview=async()=>page
window.pdf=()=>translatedPDF('a'.repeat(64),[[1,text]],true,()=>{})
createRoot(document.querySelector('.sheet')).render(<Document page={page} text={text} id="test"/>)
`},bundle:true,jsx:'automatic',outfile:'fixture.js',write:false,define:{__EXAMPLE_HASH__:'"fixture"'}})
const browser=await chromium.launch({channel:'chrome'})
try{
  const tab=await browser.newPage()
  await tab.setContent('<!doctype html><div class="sheet" style="width:100%;aspect-ratio:540/410"></div>')
  await tab.evaluate(()=>window.go={main:{App:{}}})
  for(const f of app.outputFiles)await (f.path.endsWith('.css')?tab.addStyleTag({content:f.text}):tab.addScriptTag({content:f.text}))
  await tab.waitForSelector('.tr-block',{timeout:3000})
  for(const width of [810,540,1080]){
    await tab.setViewportSize({width,height:Math.ceil(width*410/540)})
    await tab.evaluate(async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))})
    const rows=await tab.locator('.tr-block').evaluateAll(nodes=>nodes.map(p=>{
      const s=getComputedStyle(p),r=p.getBoundingClientRect()
      return [Number(p.dataset.count),parseFloat(s.fontSize),s.transform,r.top,r.bottom]
    }))
    const edges=await tab.locator('.tr-block').evaluateAll(nodes=>nodes.map(p=>{
      const rect=p.getBoundingClientRect(), range=document.createRange()
      range.selectNodeContents(p)
      const ends=new Map()
      for(const r of range.getClientRects())if(r.width){
        const y=Math.round(r.top)
        ends.set(y,Math.max(ends.get(y)??0,r.right))
      }
      return {align:getComputedStyle(p).textAlign,gaps:[...ends.values()].map(x=>rect.right-x)}
    }))
    const prose=edges.slice(1,-1)
    assert.ok(prose.every(p=>p.align==='justify'))
    const gaps=prose.flatMap(p=>p.gaps.slice(0,-1))
    assert.ok(gaps.length && gaps.every(g=>Math.abs(g)<1),JSON.stringify(gaps))
    assert.ok(prose.some(p=>p.gaps.at(-1)>10),'last lines should not be stretched')
    assert.ok([edges[0],edges.at(-1)].every(p=>p.align!=='justify'))
    console.log(width,rows)
    if(process.argv[2]&&width===810){
      await tab.screenshot({path:process.argv[2]+'.png'})
      const pdf=await tab.evaluate(()=>window.pdf())
      await writeFile(process.argv[2]+'.pdf',Buffer.from(pdf.split(',')[1],'base64'))
    }
    assert.deepEqual(rows.map(r=>r[0]),[1,6,6,2,1])
    const body=rows.slice(1,-1)
    assert.ok(body.every(r=>r[1]===body[0][1]&&r[2]==='none'))
    assert.ok(rows[0][1]>body[0][1]&&rows.at(-1)[1]<body[0][1])
    assert.ok(rows.every((r,i)=>!i||r[3]>=rows[i-1][4]))
  }
}finally{await browser.close()}
