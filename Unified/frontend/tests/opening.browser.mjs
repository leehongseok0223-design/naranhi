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
row('Social cognitive theory: an agentic perspective','사회인지이론: 행위주체적 관점',26,21,438,true)
row('Albert Bandura','Albert Bandura',85,15,210)
row('Department of Psychology, Stanford University','Department of Psychology, Stanford University',108,11,380)
row('E-mail: example@example.org','이메일: example@example.org',123,11,310)
row('Key Words social cognitive theory, collective efficacy,','핵심어 사회인지이론, 집단효능감, 창발적 속성,',161,12,367)
lines.at(-1).x=93
row('agency, self-efficacy','인간의 행위주체성, 자기효능감',177,12,310)
row('■ Abstract The capacity to exercise control over the nature and','■ 초록 자신의 삶의 성격과 질을 통제할 수 있는 능력은',215,12,440)
row('quality of life is the essence of humanness. Human agency','인간다움의 본질이다. 인간의 행위주체성은 여러 핵심',231,12,440)
row('is characterized by a number of core features.','특징으로 규정된다.',247,12,335)
row('Contents','목차',300,15,170,true)
row('Introduction ............ 2','서론 ............ 2',327,12,220)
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
    console.log(width,rows)
    if(process.argv[2]&&width===810){
      await tab.screenshot({path:process.argv[2]+'.png'})
      const pdf=await tab.evaluate(()=>window.pdf())
      await writeFile(process.argv[2]+'.pdf',Buffer.from(pdf.split(',')[1],'base64'))
    }
    console.log(await tab.locator('.tr-block').allTextContents())
    assert.ok(rows.every((r,i)=>!i||r[3]>=rows[i-1][4]))
    if(!process.argv[2]?.includes('before'))assert.equal(await tab.locator('.front-label').count(),2)
  }
}finally{await browser.close()}
