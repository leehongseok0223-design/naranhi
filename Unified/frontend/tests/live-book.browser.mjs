// Open the real reader with a synthetic long book and local, scripted replies.
// Run from frontend with Chrome and playwright-core. No subscription is used.
import {build} from 'esbuild'
import {createRequire} from 'node:module'
import assert from 'node:assert/strict'
const {chromium}=createRequire(import.meta.url)('playwright-core')
const app=await build({
  entryPoints:['src/main.tsx'],bundle:true,jsx:'automatic',outfile:'reader.js',write:false,
  define:{__EXAMPLE_HASH__:'"fixture"',__SOURCE_REVISION__:'"a1b2c3d4"'}
})
const browser=await chromium.launch({channel:'chrome'})
try {
  const page=await browser.newPage({viewport:{width:1440,height:860}})
  const errors=[]
  page.setDefaultTimeout(6500)
  page.on('pageerror',e=>errors.push(e.message))
  await page.route('**/*',r=>r.request().url().endsWith('/brand.png')
    ?r.fulfill({contentType:'image/png',path:'public/brand.png'})
    :r.fulfill({contentType:'text/html',body:'<!doctype html><div id="root"></div>'}))
  await page.goto('http://localhost/')
  await page.evaluate(()=>localStorage.setItem('naranhi.startScreen','reader'))
  await page.evaluate(()=>{
    const paper={id:'book',page:106,pages:242,title:'Learning in groups',memo:''}
    const lines=['Students shared their notes.','Teachers discussed the results.'].map((text,i)=>({
      text,x:32+230*i,y:124,width:184,height:13,size:12,color:'#222',bold:false,italic:false
    }))
    const image='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="480" height="640"><rect width="480" height="640" fill="white"/></svg>')
    const view=n=>({paper:{...paper,page:n},page:{number:n,image,background:image,width:480,height:640,
      text:lines.map(l=>l.text).join('\n'),lines}})
    const noop=async()=>{},empty=async()=>[]
    window.starts=0
    window.book={id:'book',running:true,whole:true,grouped:true,service:'chatgpt',page:105,batchEnd:108,
      submitted:4,total:242,done:76,skipped:28,preview:[]}
    window.go={main:{App:{
      Privacy:async()=>false,InitializeLibrary:noop,List:empty,Pick:async()=>view(106),Read:async(_,n)=>view(n),
      UpdateEnabled:async()=>false,RefreshMetadata:noop,SaveMemo:noop,Marks:empty,FigureLabels:empty,
      LoadData:async()=>'',SaveData:noop,RegionHistory:empty,Metadata:async()=>({title:paper.title}),
      ReadingPageNumbers:empty,ReadingTranslation:async(_,n)=>({service:'chatgpt',body:window.saved?.[n]||''}),
      ServiceStatus:async id=>({id,ready:id==='chatgpt',installed:true,name:id==='chatgpt'?'ChatGPT':'Claude'}),
      StartBookAuto:async()=>{window.starts++},TranslationProgress:async()=>structuredClone(window.book)
    }}}
    window.runtime={EventsEmit(){},EventsOn(name,fn){
      if(name==='translation-progress')window.notify=fn
      return ()=>{}
    }}
  })
  for(const f of app.outputFiles)if(f.path.endsWith('.css'))await page.addStyleTag({content:f.text})
  for(const f of app.outputFiles)if(f.path.endsWith('.js'))await page.addScriptTag({content:f.text})
  // No document to resume, so startup falls back to the empty library.
  const library=page.locator('.catalog')
  await library.getByRole('button',{name:'보관함 설정',exact:true}).click()
  await page.getByText('빌드 a1b2c3d4').waitFor()
  await page.getByLabel('설정 닫기').click()
  await library.getByRole('button',{name:'PDF 열기',exact:true}).first().click()
  const footer=page.locator('footer')
  await footer.getByText('105~108쪽 번역 중',{exact:false}).waitFor()
  const update=changes=>page.evaluate(async changes=>{Object.assign(window.book,changes);await window.notify()},changes)
  const right=page.locator('.pane').last()
  const p={page:106,body:'학생들은 필기를 공유했다.'}
  await update({preview:[p]})
  await right.locator('[data-preview=partial] .tr-preview p').getByText(p.body).waitFor()
  p.body+='\n\n교사들은 결과를 논의했다.'
  await update({preview:[p]})
  await right.locator('.tr-preview p').nth(1).waitFor()
  p.complete=true
  const next={page:107,body:'다음 쪽의 첫 문단'}
  await update({preview:[p,next]})
  await right.locator('[data-preview=complete] .tr-block').first().waitFor()
  assert.equal(await page.getByLabel('쪽 번호',{exact:true}).inputValue(),'106')
  // Snap the running book next to a word processor, then maximise it again.
  const resize=async(width,height)=>{
    await page.setViewportSize({width,height})
    await page.waitForFunction(small=>document.querySelector('main').classList.contains('compact')===small,width<=1000)
  }
  const mode=name=>page.locator('.modes').getByRole('button',{name,exact:true})
  const starts=await page.evaluate(()=>window.starts)
  await mode('나란히').click()
  const wideNotes=await page.locator('.notes').isVisible()
  const wideLibrary=await page.locator('.library').isVisible()
  for(const width of [980,800,768,683,640,560,500,484]){
    await resize(width,500)
    assert.equal(await mode('번역').getAttribute('aria-pressed'),'true')
    assert.ok(!await page.locator('.notes').isVisible() && !await page.locator('.library').isVisible())
    assert.ok(await page.locator('.workspace').evaluate(el=>el.clientWidth===innerWidth))
    assert.deepEqual(await page.locator('header,.mark-tools,.second-bar,.pane>.tools,footer,.status').evaluateAll(
      nodes=>nodes.filter(n=>n.scrollWidth>n.clientWidth+1).map(n=>n.className)),[], 'clipped actions at '+width)
  }
  await page.getByRole('button',{name:'논문 보관함',exact:true}).click()
  await page.locator('.library').waitFor()
  await page.locator('header').getByRole('button',{name:'메모',exact:true}).click()
  assert.ok(!await page.locator('.library').isVisible())
  const memo=page.getByLabel('논문 메모',{exact:true})
  await memo.fill('폭을 바꿔도 유지할 메모')
  await page.keyboard.press('Escape')
  for(const name of ['원문','번역','나란히']){
    await mode(name).click()
    assert.equal(await page.locator('.pane').count(),name==='나란히'?2:1)
    assert.ok(await page.locator('.pane>.tools').evaluateAll(nodes=>nodes.every(n=>n.scrollWidth<=n.clientWidth+1)))
  }
  await resize(1440,860)
  assert.equal(await page.locator('.notes').isVisible(),wideNotes)
  assert.equal(await page.locator('.library').isVisible(),wideLibrary)
  assert.equal(await memo.inputValue(),'폭을 바꿔도 유지할 메모')
  assert.equal(await page.getByLabel('쪽 번호',{exact:true}).inputValue(),'106')
  assert.equal(await page.evaluate(()=>window.starts),starts)
  await right.locator('[data-preview=complete] .tr-block').first().waitFor()
  await footer.getByRole('button',{name:'107쪽 보기'}).click()
  await right.locator('.tr-preview').getByText(next.body).waitFor()
  await page.evaluate(()=>{window.saved={107:'저장한 최종 번역'}})
  await update({preview:[],page:109,batchEnd:112,done:80,batchOnly:true})
  await footer.getByText(/묶음 완료 후 표시/).waitFor()
  await right.locator('.sheet:not([data-preview]) .tr-block').first().waitFor()
  assert.equal((await right.locator('.tr-block').allTextContents()).join('').replace(/\s/g,''),'저장한최종번역')
  assert.equal(await footer.locator('.live-page').count(),0)
  await update({running:false,done:214,skipped:28,batchOnly:false})
  await footer.getByText('전체 번역 완료 · 214쪽 번역 · 28쪽 제외').waitFor()
  assert.equal(await page.evaluate(()=>window.starts),1)

  // A slow PDF page used to discard all notches between the turn and
  // the arrival of the new page. Release the mocked read deterministically.
  await resize(768,600)
  await mode('번역').click()
  await page.evaluate(()=>{
    const api=window.go.main.App
    const read=api.Read
    window.turns=[]
    api.Read=async(id,n)=>{
      window.turns.push(n)
      await new Promise(resolve=>window.releasePage=resolve)
      return read(id,n)
    }
  })
  const scroll=page.locator('.scroll')
  const toolbar=()=>page.evaluate(()=>{
    const open=document.querySelector('header .primary')
    const {x,y,width,height}=open.getBoundingClientRect()
    const style=getComputedStyle(open)
    return {disabled:open.disabled,opacity:style.opacity,color:style.backgroundColor,x,y,width,height,
      status:document.querySelector('footer .status').innerText}
  })
  const steady=await toolbar()
  const roll=dy=>scroll.evaluate((el,deltaY)=>el.dispatchEvent(new WheelEvent('wheel',{deltaY,cancelable:true})),dy)
  const waitRead=()=>page.waitForFunction(()=>!!window.releasePage)
  const arrive=async n=>{
    await page.evaluate(()=>{window.releasePage();window.releasePage=null})
    await page.waitForFunction(n=>Number(document.querySelector('.pager input').value)===n,n)
  }
  await scroll.evaluate(el=>el.scrollTop=el.scrollHeight-el.clientHeight-8)
  await roll(90)
  await waitRead()
  assert.deepEqual(await toolbar(),steady,'a page turn changed the PDF button or translation status')
  await roll(64)
  await roll(48)
  await arrive(108)
  assert.equal(await scroll.evaluate(el=>el.scrollTop),112)
  await scroll.evaluate(el=>el.scrollTop=0)
  await roll(-90)
  await waitRead()
  assert.deepEqual(await toolbar(),steady,'moving back flashed the toolbar')
  await roll(-72)
  await arrive(107)
  assert.equal(await scroll.evaluate(el=>el.scrollHeight-el.clientHeight-el.scrollTop),72)
  await scroll.evaluate(el=>el.scrollTop=el.scrollHeight)
  await roll(90)
  await waitRead()
  for(let i=0;i<8;i++)await roll(100)
  await arrive(108)
  assert.ok(await scroll.evaluate(el=>el.scrollTop>0 && el.scrollTop<=el.clientHeight*.4+1))
  assert.deepEqual(await page.evaluate(()=>window.turns),[108,107,108])
  assert.equal(await page.evaluate(()=>window.starts),1)
  // A real file-open click must wait for the outstanding page, then run
  // exactly once. Cancelling the dialog keeps the new page and notes.
  await page.evaluate(()=>{
    window.picks=0
    window.go.main.App.Pick=async()=>{window.picks++;return null}
    const api=window.go.main.App
    const delayed=api.Read
    api.Read=async(...args)=>{
      api.Read=delayed
      throw Error('일시적인 쪽 읽기 오류')
    }
  })
  await scroll.evaluate(el=>el.scrollTop=0)
  await roll(-80)
  await page.locator('.error').filter({hasText:'일시적인 쪽 읽기 오류'}).waitFor()
  assert.equal(await page.getByLabel('쪽 번호',{exact:true}).inputValue(),'108')
  await roll(-80)
  await waitRead()
  await page.locator('header .primary').click()
  assert.equal(await page.evaluate(()=>window.picks),0)
  await arrive(107)
  await page.waitForFunction(()=>window.picks===1 && !document.querySelector('header .primary').disabled)
  assert.equal(await memo.inputValue(),'폭을 바꿔도 유지할 메모')
  assert.equal(await page.evaluate(()=>window.starts),1)
  assert.deepEqual(errors,[])
  console.log('PASS: paragraph updates, snapped layout, memo restore, slow turns, steady toolbar and file picker')
} finally { await browser.close() }
