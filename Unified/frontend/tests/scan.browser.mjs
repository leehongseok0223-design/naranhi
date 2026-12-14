// Run with Chrome and playwright-core from frontend. Only synthetic data.
// Optional fixture, generated from Unified with an English OCR engine:
// NARANHI_TEST_OCR=1 NARANHI_SCAN_FIXTURE=/new/file.json go test -count=1 -run TestAutomaticScanAndCacheSize .
// Then run from frontend: node tests/scan.browser.mjs /new/file.json
import {build} from 'esbuild'
import {createRequire} from 'node:module'
import {readFile,writeFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
const {chromium}=createRequire(import.meta.url)('playwright-core')
const app=await build({
  stdin:{contents:`
    import {createRoot} from 'react-dom/client'
    import {MarkProvider} from './src/Marks'
    import Pages from './src/Pages'
    import {translatedPDF} from './src/pdfExport'
    import './src/styles.css'
    const root=createRoot(document.getElementById('root'))
    const {id,page,text}=window.fixture
    window.show=(n,overrides={},result=text)=>{
      const view={paper:{id,page:n,pages:2},page:{...page,number:n,...overrides}}
      root.render(<MarkProvider view={view} jump={()=>{}}>
        <div style={{height:700,display:'flex'}}>
          <Pages view={view} mode="both" result={result} target="한국어" formats={[false,false]} changeFormat={()=>{}} turn={()=>{}}/>
        </div>
      </MarkProvider>)
    }
    window.show(1)
    window.save=(entries=[[1,text],[2,text]])=>translatedPDF(id,entries,true,()=>{})
  `,resolveDir:process.cwd(),loader:'tsx'},
  bundle:true,jsx:'automatic',outfile:'scan.js',write:false,define:{__EXAMPLE_HASH__:'"demo"'}
})
const browser=await chromium.launch({channel:'chrome'})
try{
  const p=await browser.newPage({viewport:{width:1500,height:800}})
  p.setDefaultTimeout(5000)
  const errors=[]
  p.on('pageerror',e=>errors.push(String(e)))
  await p.route('**/*',req=>req.fulfill({contentType:'text/html',body:'<!doctype html><html lang="ko"><div id="root"></div></html>'}))
  await p.goto('http://localhost/')
  await p.evaluate(data=>{
    if(!data){
      const canvas=document.createElement('canvas')
      canvas.width=500;canvas.height=670
      const ctx=canvas.getContext('2d')
      ctx.fillStyle='#fff'
      ctx.fillRect(0,0,500,670)
      ctx.fillStyle='#222'
      ctx.font='20px serif'
      ctx.fillText('Reading Time and Recall',50,87)
      data={id:'a'.repeat(64),page:{width:500,height:670,lines:[],text:'',image:canvas.toDataURL()},
        text:'읽기 시간과 회상',layout:{boxes:[[800,900,5200,520]],preserve:[false],text:'Reading Time and Recall'}}
    }
    window.fixture=data
    window.go={main:{App:{
      Marks:async()=>[],MarkTranslationKey:async()=>'mock',
      ScanLayout:async(_,n)=>n===1?data.layout:null,
      Preview:async(_,n)=>({...data.page,number:n})
    }}}
  },process.argv[2]?JSON.parse(await readFile(process.argv[2],'utf8')):null)
  for(const f of app.outputFiles)if(f.path.endsWith('.css'))await p.addStyleTag({content:f.text})
  for(const f of app.outputFiles)if(f.path.endsWith('.js'))await p.addScriptTag({content:f.text})
  const cell=p.locator('.scan-cell').filter({hasText:'읽기 시간과 회상'})
  await cell.waitFor()
  assert.equal(await p.locator('.scan-layout img,.scan-layout .tr-mask').count(),0,'never lay OCR text over the original scan')
  assert.equal(await p.locator('.pane').first().locator('img.scan').count(),1)
  assert.ok(await cell.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&el.scrollHeight<=el.clientHeight+1))
  if(process.argv[3])await p.screenshot({path:process.argv[3]+'.png'})
  await p.evaluate(()=>window.show(2))
  await p.locator('.scan-text p').filter({hasText:'읽기 시간과 회상'}).waitFor()
  assert.equal(await p.locator('.scan-text .tr-mask').count(),0)
  const pdf=Buffer.from((await p.evaluate(()=>window.save())).split(',')[1],'base64')
  assert.match(pdf.toString('latin1'),/\/Type \/Pages \/Count 2 /)
  assert.ok(pdf.includes(Buffer.from('읽'.charCodeAt(0).toString(16))))
  if(process.argv[3])await writeFile(process.argv[3]+'.pdf',pdf)
  await p.evaluate(()=>window.show(1,{scanned:true,text:'Sample',
    lines:[{text:'Sample',x:45,y:70,width:390,height:14,size:18,color:'#111111'}]}))
  const translation=p.locator('.pane').last()
  await translation.locator('.doc-reading').filter({hasText:'읽기 시간과 회상'}).waitFor()
  assert.equal(await translation.locator('img.scan,.tr-mask').count(),0)
  assert.equal(await p.locator('.pane').first().locator('img.scan').count(),1)
  assert.equal(await translation.getByText('텍스트',{exact:true}).getAttribute('aria-pressed'),'true')

  // A tiled scan can expose selectable OCR rows without a clean background.
  // The English ink sits above the extracted coordinates in both columns.
  const result='학생들이 자료를 읽었다.\n근거를 찾아 표시했다.\n모둠별로 토론했다.\n결론을 비교했다.'
  await p.evaluate(result=>{
    const canvas=document.createElement('canvas')
    canvas.width=500;canvas.height=670
    const ctx=canvas.getContext('2d')
    ctx.fillStyle='white'
    ctx.fillRect(0,0,500,670)
    ctx.fillStyle='black'
    ctx.font='14px serif'
    const lines=['Students read the sources.','They marked the evidence.','Groups discussed the text.','They compared conclusions.'].map((text,i)=>{
      const x=i<2?30:265,y=100+(i%2)*24
      ctx.fillText(text,x,y-36)
      return {text,x,y,width:198,height:14,size:14,color:'#111111'}
    })
    // A red registration mark away from all text detects full-source painting in the PDF.
    ctx.fillStyle='red'
    ctx.fillRect(16,632,20,20)
    const page={number:2,width:500,height:670,scanned:false,background:'',image:canvas.toDataURL(),
      text:lines.map(l=>l.text).join('\n'),lines}
    window.go.main.App.Preview=async()=>page
    window.show(2,page,result)
  },result)
  const original=p.locator('.pane').first()
  await original.locator('.text-layer span').filter({hasText:'Students read the sources.'}).waitFor()
  assert.equal(await original.locator('img.scan').count(),1)
  for(const line of result.split('\n'))assert.ok((await translation.locator('.sheet').innerText()).includes(line))
  assert.equal(await translation.locator('.sheet img,.tr-mask').count(),0,'source image or masks left under translated columns')
  const output=Buffer.from((await p.evaluate(text=>window.save([[2,text]]),result)).split(',')[1],'base64')
  assert.match(output.toString('latin1'),/\/Type \/Pages \/Count 1 /)
  for(const char of ['학','모'])assert.ok(output.includes(Buffer.from('<'+char.charCodeAt(0).toString(16)+'>')))
  const start=output.indexOf(Buffer.from([0xff,0xd8]))
  const end=output.indexOf(Buffer.from([0xff,0xd9]),start)
  assert.ok(start>=0 && end>start)
  const pixel=await p.evaluate(async jpeg=>{
    const img=new Image()
    img.src='data:image/jpeg;base64,'+jpeg
    await img.decode()
    const canvas=document.createElement('canvas')
    canvas.width=500;canvas.height=670
    const ctx=canvas.getContext('2d')
    ctx.drawImage(img,0,0,500,670)
    return Array.from(ctx.getImageData(26,642,1,1).data)
  },output.subarray(start,end+2).toString('base64'))
  assert.ok(pixel.slice(0,3).every(v=>v>235),'export painted the source scan under the translation')

  // Both OCR runs report the same baseline. The reader already switches
  // to flow. Check what actually gets painted into the PDF as well.
  const baselines=await p.evaluate(async()=>{
    const body='학생들은 수업에 참여했다.\n각 모둠은 기록을 공유했다.\n숨겨진 글'
    const clean='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="480" height="640"><rect width="480" height="640" fill="white"/></svg>')
    const lines=['Students attended the lesson.','Each group shared its notes.'].map(text=>({
      x:80,y:138,text,width:220,height:12,size:12,color:'#222',bold:false,italic:false
    }))
    lines.push({...lines[0],text:'Clipped text',y:250,clipped:true})
    const page={number:2,width:480,height:640,lines,text:lines.map(l=>l.text).join('\n'),image:clean,background:clean}
    window.go.main.App.Preview=async()=>page
    window.show(2,page,body)
    const ys=[]
    const original=CanvasRenderingContext2D.prototype.fillText
    CanvasRenderingContext2D.prototype.fillText=function(text,x,y,...rest){
      if(text==='학'||text==='각'||text==='숨')ys.push([text,this.getTransform().transformPoint({x,y}).y])
      return original.call(this,text,x,y,...rest)
    }
    try {
      await window.save([[2,body]])
      page.background=''
      await window.save([[2,body]])
    }
    finally { CanvasRenderingContext2D.prototype.fillText=original }
    return ys
  })
  await translation.locator('.doc-reading').getByText('학생들은 수업에 참여했다.',{exact:false}).first().waitFor()
  assert.equal(await translation.locator('.doc-reading').getByText('숨겨진 글',{exact:false}).count(),0)
  assert.deepEqual(baselines.map(([char])=>char),['학','각','학','각'],'both fallback paths must omit clipped text')
  for(const i of [0,2])assert.ok(baselines[i+1][1]-baselines[i][1]>10,'exported two sentences on the same line '+baselines.join(','))
  assert.deepEqual(errors,[])
  console.log('PASS scanned reader coordinates, fallback, two-page PDF export and offset OCR columns')
}finally{await browser.close()}
