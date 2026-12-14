// Run with playwright-core and Chromium installed. Pass the JSON for page 1
// produced by go run ./cmd/compare ../Resources/Example.pdf <outputDir>.
import {build} from 'esbuild'
import {createRequire} from 'node:module'
import {readFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'

const {chromium}=createRequire(import.meta.url)('playwright-core')
const first=JSON.parse(await readFile(process.argv[2],'utf8'))
const app=await build({
  stdin:{contents:`
    import {createRoot} from 'react-dom/client'
    import {useState} from 'react'
    import {MarkTools,MarkList,MarkProvider} from './src/Marks'
    import Pages from './src/Pages'
    import './src/styles.css'
    function App(){
      const [formats,setFormats]=useState([false,false])
      const [scope,setScope]=useState('chatgpt ko 본문')
      window.setScope=setScope
      const view={paper:{id:'demo',pages:3},page:window.sample}
      function changeFormat(i,f){setFormats(v=>v.map((x,j)=>i===j?f:x))}
      return <MarkProvider view={view} translationKey={scope} jump={(...jump)=>window.jump=jump}>
        <div className="app"><MarkTools/><main><Pages view={view} mode="both" result="" target="한국어"
          formats={formats} changeFormat={changeFormat}/><aside style={{width:290}} className="notes"><textarea/><MarkList/></aside></main></div>
      </MarkProvider>
    }
    createRoot(document.getElementById('root')).render(<App/>)
  `,loader:'tsx',resolveDir:process.cwd()},
  bundle:true,jsx:'automatic',outfile:'marks.js',write:false,
  define:{__EXAMPLE_HASH__:'""'}
})
const browser=await chromium.launch({channel:"chrome"})
try{
  const page=await browser.newPage({viewport:{width:1440,height:710}})
  page.setDefaultTimeout(5000)
  const errors=[]
  page.on('pageerror',error=>{errors.push(error);console.error(error)})
  await page.route('**/*',request=>request.fulfill({contentType:'text/html',body:'<!doctype html><div id="root"></div>'}))
  await page.goto('http://localhost/')
  await page.evaluate(sample=>{
    window.sample=sample
    window.stored=[]
    window.go={main:{App:{
      Marks:async()=>structuredClone(window.stored),
      SaveMarks:async(_,items)=>{window.stored=structuredClone(items)},
      Export:async(_,image)=>{window.exported=image;return true}
    }}}
    window.runtime={ClipboardSetText:async text=>{window.copied=text;return true}}
    navigator.clipboard.write=async items=>{window.imageBytes=(await items[0].getType('image/png')).size}
  },first)
  for(const file of app.outputFiles)if(file.path.endsWith('.css'))await page.addStyleTag({content:file.text})
  for(const file of app.outputFiles)if(file.path.endsWith('.js'))await page.addScriptTag({content:file.text})
  const click=name=>page.getByRole('button',{name,exact:true}).first().click()
  const drag=async(x,y,w,h)=>{
    await page.mouse.move(x,y)
    await page.mouse.down()
    await page.mouse.move(x+w,y+h,{steps:8})
    await page.mouse.up()
  }
  const saved=n=>page.waitForFunction(n=>window.stored.length===n,n)
  const title=page.locator('.text-layer span').nth(1)
  const original=page.locator('.sheet').first()
  const translated=page.locator('.sheet').last()
  await title.waitFor()
  const box=await title.boundingBox()
  const pane=await page.locator('.scroll').first().boundingBox()
  const visibleWidth=Math.min(box.width*.7,pane.x+pane.width-box.x-30)
  await drag(box.x+1,box.y+box.height/2,visibleWidth,0)
  await click('선택 복사')
  assert.match(await page.evaluate(()=>window.copied),/Reading/)
  await click('형광펜')
  await saved(1)
  assert.equal(await original.locator('.stroke-highlight').count(),1)
  assert.equal(await translated.locator('.stroke-highlight').count(),0)
  const markBefore=await original.locator('.stroke-highlight').boundingBox()
  assert.ok(markBefore.width>visibleWidth*.9)
  await click('파랑')
  await click('밑줄')
  const heading=await translated.getByText('읽기 시간과 회상 능력',{exact:true}).first().boundingBox()
  await drag(heading.x+3,heading.y+heading.height/2,80,0)
  await saved(2)
  const second=await page.evaluate(()=>window.stored[1])
  assert.equal(second.kind,'underline')
  assert.equal(second.side,'translated')
  assert.equal(second.translationKey,createHash('sha256').update('chatgpt ko 본문').digest('hex'))
  assert.equal(await page.evaluate(()=>window.stored[0].translationKey),undefined)
  assert.equal(second.color,'#3794ff')
  assert.ok(second.text.length>0)
  await translated.locator('.stroke-underline').first().waitFor()
  await click('영역 표시')
  for(const [i,pane] of [original,translated].entries()){
    const b=await pane.boundingBox()
    await drag(b.x+20,b.y+75,235,76)
    await saved(3+i)
    const image=await page.evaluate(i=>window.stored[i+2].image,i)
    assert.ok(image.startsWith('data:image/png;base64,')&&image.length>1500)
  }
  for(const other of ['claude ko 본문','chatgpt ja 본문','chatgpt ko 수정 본문']){
    await page.evaluate(key=>window.setScope(key),other)
    await page.getByText(/다른 번역/).first().waitFor()
    assert.equal(await translated.locator('[data-mark]').count(),0)
    assert.equal(await original.locator('.stroke-area').count(),1)
    assert.equal(await original.locator('.stroke-highlight').count(),1)
    assert.equal(await page.locator('.mark-card').count(),4)
    await page.evaluate(()=>window.setScope('chatgpt ko 본문'))
    await translated.locator('.stroke-area').waitFor()
    assert.ok(await translated.locator('.stroke-underline').count())
  }
  await click('영역 PNG 저장')
  assert.ok(await page.evaluate(()=>window.exported===window.stored[2].image))
  await page.getByRole('button',{name:'표시 복사'}).last().click()
  await page.waitForFunction(()=>window.imageBytes>0)
  await click('표시 삭제')
  await saved(3)
  await click('실행 취소')
  await saved(4)
  await page.locator('.mark-jump').first().click()
  assert.deepEqual(await page.evaluate(()=>window.jump),[1,'original','layout'])
  const origFormat=page.locator('.formats').first()
  await origFormat.getByText('텍스트',{exact:true}).click()
  assert.equal(await original.locator('.stroke-highlight').count(),0)
  await origFormat.getByText('원본 양식',{exact:true}).click()
  await click('확대')
  const scaled=await original.locator('.stroke-highlight').boundingBox()
  assert.ok(Math.abs(scaled.width/markBefore.width-1.1)<.01)
  await click('손')
  await drag(310,480,-45,-145)
  await page.waitForFunction(()=>document.querySelector('.scroll').scrollTop>100)
  assert.deepEqual(errors,[])
  console.log('PASS: selection, marks, clipboard, PNG capture, delete, undo, jump, format, zoom and pan')
} finally {
  await browser.close()
}
