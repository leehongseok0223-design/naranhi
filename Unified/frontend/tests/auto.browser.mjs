// Run from frontend with playwright-core and Chrome installed.
// Every Wails method is mocked. Browser traffic is intercepted.
import {build} from 'esbuild'
import {createRequire} from 'node:module'
import assert from 'node:assert/strict'

const {chromium}=createRequire(import.meta.url)('playwright-core')
const app=await build({
  stdin:{contents:`
    import './src/styles.css'
    import './src/Translation.css'
    import {useState} from 'react'
    import {createRoot} from 'react-dom/client'
    import {useTranslation} from './src/Settings'
    import {useRegion} from './src/Region'
    function App(){
      window.renders=(window.renders??0)+1
      const [id,open]=useState(window.opening??'restored')
      const [page,turn]=useState(1)
      const [pages,setPages]=useState(3)
      const [restored,restore]=useState(true)
      const [loading,load]=useState(!!window.booting)
      const [enabled,enable]=useState(!window.booting)
      const paper={id,page,pages,title:'Example',memo:''}
      const view={paper,page:{number:page,image:'',width:500,height:600}}
      const report=e=>window.errors.push(String(e))
      const tr=useTranslation(paper,loading,report,enabled,restored,window.management)
      const r=useRegion(view,tr.service,tr.options,enabled,true,report)
      return <main>
        <div>{tr.settings}{r.tools}
          <button id="next" onClick={()=>turn(n=>n%pages+1)}>Next</button>
          <button id="book-page" onClick={()=>{setPages(242);turn(20)}}>Page 20</button>
          <button id="open" onClick={()=>{restore(false);open('new')}}>Open</button>
          <button id="privacy" onClick={()=>enable(!enabled)}>Privacy</button>
          <button id="loaded" onClick={()=>{enable(!window.isPrivate);load(false)}}>Loaded</button>
          <button id="demo" onClick={()=>open('demo')}>Demo</button>
          <button id="resume" onClick={tr.resume}>Resume</button>
          <button id="pause" onClick={tr.pause}>Pause</button>
          <span id="action">{tr.action}</span>
          <span id="complete">{tr.completed.join(',')}</span>
          <span id="result">{tr.provider} {tr.result}</span>
          <span id="preview" data-complete={!!tr.preview?.complete} data-pending={tr.pending}>{tr.preview?.body}</span>
          <span id="status">{tr.status}</span>
        </div>
        <div className="sheet" style={{height:600,width:500,flexShrink:0}}>
          <article className="tr-page"><div className="scan"/></article>{r.layer}{r.overlay}
        </div>
      </main>
    }
    createRoot(document.getElementById('root')).render(<App/>)
  `,loader:'tsx',resolveDir:process.cwd()},
  bundle:true,jsx:'automatic',outfile:'auto.js',write:false
})
const browser=await chromium.launch({channel:'chrome'})
try{
  const page=await browser.newPage({viewport:{width:1200,height:825}})
  page.setDefaultTimeout(5000)
  const errors=[]
  page.on('pageerror',e=>errors.push(String(e)))
  await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><html lang="ko"><div id="root"></div></html>'}))
  await page.goto('http://localhost/provider')
  await page.evaluate(()=>{
    window.calls=[]
    window.referenceCalls=[]
    window.errors=[]
    window.running=false
    const label={area:{x:.2,y:.3,width:.2,height:.04},source:'Event Log'}
    window.go={main:{App:{
      ServiceStatus:async id=>{
        if(id==='claude'&&!window.checked)await new Promise(resolve=>{window.finishCheck=resolve})
        return {id,name:id==='chatgpt'?'ChatGPT':'Claude',installed:true,ready:true}
      },
      ReadingTranslation:async(id,n,svc,opts)=>n===3 && opts.target==='ko'?
        {service:window.imported?'apple':'claude',body:'저장한 번역'}:{body:'',service:''},
      ReadingPageNumbers:async()=>[1,3],
      ReadingPages:async()=>{throw Error('Progress loaded complete page bodies')},
      StartBookAuto:async(...args)=>{window.calls.push(args);window.running=true},
      StartBookWithReferences:async(...args)=>{window.referenceCalls.push(args);window.calls.push(args);window.running=true},
      TranslationProgress:async()=>({running:window.running,id:window.calls.at(-1)[0],service:window.calls.at(-1)[1],
        page:2,whole:true,submitted:2,done:1,total:3,error:'',skipped:0}),
      StopTranslation:async()=>{window.running=false},
      FigureLabels:async()=>[],
      TranslateFigure:async()=>[{...label,text:'이벤트 로그'}],
      RegionHistory:async()=>[],
      ExtractRegion:async(id,page,area,forced)=>({key:'fake',area,forced,ocr:forced,labels:forced?[label]:[],text:'Selected words'}),
      TranslateRegion:async()=>'선택한 글자'
    }}}
  })
  async function mount(){
    for(const f of app.outputFiles)if(f.path.endsWith('.css'))await page.addStyleTag({content:f.text})
    for(const f of app.outputFiles)if(f.path.endsWith('.js'))await page.addScriptTag({content:f.text})
  }
  await mount()
  const calls=()=>page.evaluate(()=>window.calls)
  const settings=()=>page.click('.translation-settings-trigger')
  const action=value=>page.waitForFunction(v=>document.querySelector('#action')?.textContent===v,value)
  const act=name=>page.getByRole('button',{name,exact:true}).click()
  const markerKey='naranhi.translation.runningBook'
  const marker=()=>page.evaluate(key=>localStorage.getItem(key),markerKey)
  const savedMarker=()=>page.waitForFunction(key=>!!localStorage.getItem(key),markerKey)
  const references=page.getByRole('checkbox',{name:'앞 장의 인용 문헌 활용',exact:true})

  await action('restored')
  await settings()
  assert.equal(await references.isChecked(),false)
  await references.check()
  await act('닫기')
  await settings()
  assert.equal(await references.isChecked(),false,'closing without saving enabled reference sharing')
  await references.check()
  await act('설정 저장')
  await action('restored')
  assert.equal((await calls()).length,0,'saving the reference preference submitted a restored book')
  await settings()
  assert.equal(await references.isChecked(),true)
  assert.equal(await page.evaluate(()=>localStorage.getItem('naranhi.translation.bookReferences')),'on')
  await references.uncheck()
  await act('설정 저장')
  await action('restored')
  assert.equal(await page.innerText('#complete'),'1,3')
  await page.click('#next')
  assert.equal((await calls()).length,0,'read position did not authorize a translation')
  await page.click('#open')
  await page.waitForFunction(()=>window.calls.length===1)
  await page.evaluate(()=>{window.checked=true;window.finishCheck()})
  await page.click('#next')
  await page.waitForFunction(()=>document.querySelector('#result').textContent==='Claude 저장한 번역')
  assert.equal(await page.innerText('#status'),'2쪽 한 번에 번역 중')
  await page.evaluate(()=>{window.imported=true;window.dispatchEvent(new Event('naranhi-imported'))})
  await page.waitForFunction(()=>document.querySelector('#result').textContent==='Apple 번역 저장한 번역')
  assert.equal((await calls()).length,1,'import restarted queue')
  await settings()
  assert.equal(await page.locator('.ts-auto,.ts-speed,.ts-controls').count(),0)
  assert.ok(await references.isDisabled())
  await act('닫기')
  await page.click('#pause')
  await action('paused')
  assert.equal((await calls()).length,1,'page turn restarted queue')
  // The first run had no Wails event API. For the second run, suppress the
  // fallback timer so progress can only arrive via a real listener wake-up.
  await page.evaluate(()=>{
    const api=window.go.main.App
    const {TranslationProgress,ReadingTranslation}=api
    const timeout=window.setTimeout
    window.setTimeout=(fn,ms,...args)=>ms===650?0:timeout(fn,ms,...args)
    window.runtime={EventsOn(name,fn){
      if(name!=='translation-progress')throw Error('Unexpected progress event')
      window.wake=fn
      return ()=>{delete window.wake}
    }}
    window.polls=0
    api.TranslationProgress=async()=>{
      window.polls++
      const current=await TranslationProgress()
      if(window.saved)current.done=2
      if(window.holdPoll)await new Promise(resolve=>{window.releasePoll=resolve})
      return current
    }
    api.ReadingTranslation=async(...args)=>window.saved?
      {body:'방금 저장한 번역',service:'chatgpt'}:ReadingTranslation(...args)
    window.restorePoll=()=>{
      window.setTimeout=timeout
      delete window.runtime
      Object.assign(api,{TranslationProgress,ReadingTranslation})
    }
  })
  await page.click('#resume')
  await page.waitForFunction(()=>window.calls.length===2)
  await page.waitForFunction(()=>window.wake && window.polls===1 && document.querySelector('#status').textContent.includes('2쪽 한 번에 번역 중'))
  const unchanged=await page.evaluate(async()=>{
    const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve))
    await frame()
    const before=window.renders
    window.wake()
    await frame()
    await frame()
    return [window.polls,window.renders-before]
  })
  assert.deepEqual(unchanged,[2,0],'unchanged progress re-rendered the reader')
  await page.evaluate(()=>{window.holdPoll=true;window.wake()})
  await page.waitForFunction(()=>!!window.releasePoll)
  assert.equal(await page.evaluate(()=>{
    window.wake()
    window.wake()
    window.holdPoll=false
    window.saved=true
    window.releasePoll()
    return window.polls
  }),3,'overlapping progress checks')
  await page.waitForFunction(()=>document.querySelector('#result').textContent==='ChatGPT 방금 저장한 번역')
  assert.equal(await page.evaluate(()=>window.polls),4,'missed or duplicated pending progress event')
  await page.click('#pause')
  await page.evaluate(()=>window.wake())
  await action('paused')
  await page.waitForFunction(()=>!window.wake)
  await page.evaluate(()=>window.restorePoll())

  await page.click('.region-trigger')
  await act('이 쪽 전체 OCR')
  await act('그림 문구만 번역')
  await page.getByText('이벤트 로그').first().waitFor()
  await act('영역 번역 닫기')
  const label=page.locator('.sheet .region-figure-labels span')
  await label.waitFor()
  assert.equal(await label.innerText(),'이벤트 로그')
  assert.equal((await label.boundingBox()).width,100)
  await page.evaluate(()=>{
    const blocker=document.createElement('div')
    blocker.className='tr-block'
    blocker.style='left:20%;top:30%;width:20%;height:4%;'
    document.querySelector('.sheet .tr-page').appendChild(blocker)
  })
  await page.waitForFunction(()=>document.querySelector('.sheet .region-figure-labels span').style.opacity==='0')
  await page.evaluate(()=>document.querySelector('.sheet .tr-block').remove())
  await page.waitForFunction(()=>document.querySelector('.sheet .region-figure-labels span').style.opacity==='1')

  await settings()
  await page.getByRole('button',{name:/Claude Code/}).click()
  await page.locator('.ts-languages select').last().selectOption('ja')
  await page.locator('.ts-glossary').click()
  await page.fill('.translation-settings textarea','AI = 人工知能')
  await act('설정 저장')
  await page.waitForFunction(()=>window.calls.length===3)
  assert.ok(!(await page.innerText('#result')).includes('저장한 번역'),'stale translation after language change')
  assert.deepEqual((await calls())[2],['new','claude',{source:'auto',target:'ja',glossary:'AI = 人工知能'}])
  await page.click('#pause')
  await page.waitForFunction(()=>!window.running)
  await action('paused')
  await page.click('#privacy')
  await page.click('#privacy')
  await page.click('.region-trigger')
  await act('영역 드래그')
  const box=await page.locator('.region-layer').boundingBox()
  await page.mouse.move(box.x+50,box.y+150)
  await page.mouse.down()
  await page.mouse.move(box.x+450,box.y+240)
  await page.mouse.up()
  await act('이 영역 번역')
  await page.getByText('선택한 글자').waitFor()
  await act('영역 번역 닫기')
  assert.equal((await calls()).length,3,'paused batch restarted')
  // A preference change alone must leave the book paused. One click then
  // starts all batches, even when the reader stays on the same page.
  await page.click('#book-page')
  assert.deepEqual(await page.evaluate(()=>window.referenceCalls),[],'sent references without opt-in')
  await settings()
  await references.check()
  await act('설정 저장')
  await action('paused')
  assert.equal((await calls()).length,3,'saving reference preference restarted a paused job')
  await page.evaluate(()=>{
    window.book={id:'new',service:'claude',running:true,whole:true,grouped:true,
      page:20,batchEnd:24,submitted:5,total:242,done:15,skipped:4,error:''}
    const api=window.go.main.App
    const timeout=window.setTimeout
    window.setTimeout=(fn,ms,...args)=>ms===650?0:timeout(fn,ms,...args)
    window.runtime={EventsOn(name,fn){
      if(name!=='translation-progress')throw Error('Unexpected book event')
      window.wake=fn
      return ()=>{delete window.wake}
    }}
    window.bookReads=0
    api.TranslationProgress=async()=>({...window.book})
    api.ReadingTranslation=async(id,n)=>{
      window.bookReads++
      if(n===20 && window.book.done>=20){
        await new Promise(resolve=>{window.finishRead=resolve})
        return {body:'저장된 최종 번역',service:'claude'}
      }
      return {body:'',service:''}
    }
  })
  await page.click('#resume')
  const status=async value=>page.waitForFunction(s=>document.querySelector('#status').textContent===s,value)
  const update=changes=>page.evaluate(async changes=>{Object.assign(window.book,changes);await window.wake()},changes)
  const preview=body=>page.waitForFunction(s=>document.querySelector('#preview').textContent===s,body)
  await status('20~24쪽 번역 중 · 15쪽 번역 · 4쪽 제외')
  assert.deepEqual(await page.evaluate(()=>window.referenceCalls),[(await calls())[2]],
    'the opt-in must use the reference endpoint with unchanged translation options')
  await page.waitForFunction(()=>window.bookReads>0)
  const reads=await page.evaluate(()=>window.bookReads)
  const first={page:20,body:'첫 문단'}
  const second={page:20,body:'첫 문단\n\n둘째 문단'}
  await update({preview:[{page:21,body:'다른 쪽'},first]})
  await preview(first.body)
  await update({preview:[second]})
  await preview(second.body)
  assert.equal(await page.getAttribute('#preview','data-complete'),'false')
  assert.equal(await page.evaluate(()=>window.bookReads),reads,'paragraph events reloaded saved pages')
  assert.equal(await page.innerText('#complete'),'1,3')
  assert.equal((await page.innerText('#result')).trim(),'Claude','partial result exposed as saved')
  await update({service:'chatgpt'})
  await preview('')
  await update({service:'claude'})
  await preview(second.body)
  await page.click('#next')
  await preview('')
  await page.click('#book-page')
  await preview(second.body)
  await update({preview:[{...second,complete:true}]})
  await page.waitForFunction(()=>document.querySelector('#preview').dataset.complete==='true')
  await update({page:27,batchEnd:30,submitted:4,done:20,skipped:6,preview:[]})
  await status('27~30쪽 번역 중 · 20쪽 번역 · 6쪽 제외')
  await page.waitForFunction(()=>!!window.finishRead)
  assert.equal(await page.textContent('#preview'),second.body,'source flashed while reading saved translation')
  await page.evaluate(()=>window.finishRead())
  await page.waitForFunction(()=>document.querySelector('#result').textContent==='Claude 저장된 최종 번역')
  await preview('')
  assert.equal(await page.getAttribute('#preview','data-pending'),'false')
  await page.click('#next')
  await update({running:false,page:242,done:158,skipped:84,submitted:0})
  await status('전체 번역 완료 · 158쪽 번역 · 84쪽 제외')
  assert.equal(await marker(),null,'completed book kept its restart marker')
  assert.equal((await calls()).length,4,'the UI must not submit a second book job')
  // Stop and privacy must hide even a late response from the still-running job.
  await page.evaluate(()=>Object.assign(window.book,{running:true,page:21,batchEnd:24,submitted:4,preview:[{page:21,body:'임시 번역'}]}))
  await page.click('#resume')
  await preview('임시 번역')
  await savedMarker()
  await page.click('#pause')
  await preview('')
  assert.equal(await marker(),null,'paused book kept its restart marker')
  await update({running:false,stopped:true})
  await action('paused')
  await page.evaluate(()=>Object.assign(window.book,{running:true,stopped:false}))
  await page.click('#resume')
  await preview('임시 번역')
  await savedMarker()
  await page.click('#privacy')
  await preview('')
  assert.equal(await marker(),null,'privacy kept a restart marker')
  await update({running:false,stopped:true})
  await page.waitForFunction(()=>!window.wake)
  await page.click('#demo')
  await page.click('#privacy')
  await settings()
  assert.equal(await page.locator('.ts-switch').count(),0)
  await act('닫기')
  await action('idle')
  assert.equal((await calls()).length,6,'demo transmitted')
  assert.deepEqual(errors,[])
  assert.deepEqual(await page.evaluate(()=>window.errors),[])

  // Reload the reader with fresh mocks and the same local storage.
  // Privacy starts enabled until startup checks resolve.
  async function restart(opening='book',isPrivate=false,offline=false){
    await page.reload()
    await page.evaluate(({opening,isPrivate,offline})=>{
      Object.assign(window,{opening,isPrivate,offline,booting:true,calls:[],errors:[]})
      window.management={privacy:false,ready:async()=>true,refresh:async()=>{}}
      window.runtime={EventsOn(name,fn){window.wake=fn;return ()=>{delete window.wake}}}
      window.go={main:{App:{
        ServiceStatus:async id=>({id,installed:true,ready:!window.offline}),
        StorageInfo:async()=>({bytes:0,path:'mock'}),UpdateEnabled:async()=>false,
        RestoreLibrary:async()=>true,
        ReadingTranslation:async()=>({body:'',service:''}),
        ReadingPageNumbers:async()=>[1],
        FigureLabels:async()=>[],RegionHistory:async()=>[],
        StartBookWithReferences:async(...args)=>{
          window.usedReferences=true
          return window.go.main.App.StartBookAuto(...args)
        },
        StartBookAuto:async(...args)=>{
          window.calls.push(args)
          window.book={id:args[0],service:args[1],whole:true,grouped:true,running:true,page:2,batchEnd:3,
            submitted:2,total:3,done:1,skipped:0,error:''}
        },
        TranslationProgress:async()=>({...window.book}),
        StopTranslation:async()=>{window.book.running=false;window.book.stopped=true;window.wake()}
      }}}
    },{opening,isPrivate,offline})
    await mount()
    assert.equal((await calls()).length,0,'sent a request before privacy was checked')
    await page.click('#loaded')
  }
  const opts={source:'auto',target:'ja',glossary:'AI = 人工知能',discipline:'education',specialty:'학습 분석'}
  await page.evaluate(opts=>localStorage.setItem('naranhi.translation.options',JSON.stringify(opts)),opts)
  await restart()
  await action('restored')
  assert.equal((await calls()).length,0,'a partially translated library book is not consent')
  await page.click('#next')
  await page.click('#resume')
  await savedMarker()
  const token=await marker()
  assert.match(token,/^[a-f0-9]{64}$/,'restart marker must only contain a digest')
  await restart()
  await savedMarker()
  assert.deepEqual(await calls(),[['book','claude',opts]],'interrupted book did not resume once')
  assert.equal(await page.evaluate(()=>window.usedReferences),true,'restarted without selected references')
  await page.click('#next')
  assert.equal((await calls()).length,1,'page turn restarted an interrupted book')
  await update({running:false,error:'mock failure'})
  await action('retry')
  assert.equal(await marker(),null,'failed book kept a marker')
  // Toggling disclosure alone must prevent an unconfirmed restart in either direction.
  await page.evaluate(({key,token})=>{
    localStorage.setItem(key,token)
    localStorage.setItem('naranhi.translation.bookReferences','off')
  },{key:markerKey,token})
  await restart()
  await action('restored')
  assert.deepEqual(await calls(),[])
  await page.click('#resume')
  await savedMarker()
  const ordinary=await marker()
  assert.notEqual(ordinary,token)
  await restart()
  await savedMarker()
  assert.deepEqual(await calls(),[['book','claude',opts]])
  assert.equal(await page.evaluate(()=>!!window.usedReferences),false)
  await page.evaluate(()=>localStorage.setItem('naranhi.translation.bookReferences','on'))
  await restart()
  await action('restored')
  assert.deepEqual(await calls(),[])
  for(const change of [{id:'different'},{service:'chatgpt'},{source:'en'},{target:'ko'},{glossary:''},
      {discipline:'custom'},{specialty:'교육 심리'},{privacy:true},{offline:true},{auto:'off'}]){
    const {id,service,privacy,auto,offline,...overrides}=change
    await page.evaluate(({key,token,service,auto,options})=>{
      localStorage.setItem(key,token)
      localStorage.setItem('service',service??'claude')
      localStorage.setItem('naranhi.translation.auto',auto??'on')
      localStorage.setItem('naranhi.translation.options',JSON.stringify(options))
    },{key:markerKey,token,service,auto,options:{...opts,...overrides}})
    await restart(id,privacy,offline)
    if(privacy)await page.click('#privacy')
    if(offline){
      await action('connect')
      await page.evaluate(()=>{window.offline=false})
      await settings()
      await act('다시 확인')
      await act('닫기')
    }
    await action(auto?'manual':'restored')
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
    assert.deepEqual(await calls(),[],'restarted after '+JSON.stringify(change))
    assert.equal(await marker(),null,'stale restart marker after '+JSON.stringify(change))
  }
  await settings()
  await act('보관함 및 백업')
  await act('복원')
  await page.fill('[aria-label="백업 암호"]','mock-only-password')
  await page.evaluate(({key,token})=>localStorage.setItem(key,token),{key:markerKey,token})
  await Promise.all([page.waitForEvent('load'),act('파일 선택 후 복원')])
  assert.equal(await marker(),null,'backup restore preserved a stale restart marker')
  // A new computer may have no CLI at all when the PDF opens. The real
  // setup call returns as soon as it launches the external installer.
  async function freshPDF(preferred){
    await page.evaluate(preferred=>{
      localStorage.clear()
      if(preferred)localStorage.setItem('service',preferred)
    },preferred)
    await restart('book',false,true)
    await action('connect')
    await page.evaluate(()=>{
      window.checks=[]
      window.ready=[]
      window.setup=[]
      window.go.main.App.ServiceStatus=async id=>{
        window.checks.push(id)
        return {id,name:id==='claude'?'Claude':'ChatGPT',installed:!!window.installed,ready:window.ready.includes(id)}
      }
      window.go.main.App.ConfigureProvider=async(id,action)=>{
        window.setup.push([id,action])
        if(action==='install')window.installed=true
      }
    })
    await page.click('#open')
    await page.waitForFunction(()=>window.checks.length===2)
    await action('connect')
  }
  const returnToApp=ready=>page.evaluate(ready=>{
    window.ready=ready
    window.checks=[]
    window.dispatchEvent(new Event('focus'))
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('focus'))
  },ready)
  const claude=page.locator('.ts-provider').filter({hasText:'Claude'})
  await freshPDF()
  await settings()
  await claude.getByText('설치',{exact:true}).click()
  // The installer finished without taking focus.
  await claude.getByText('로그인',{exact:true}).click()
  await returnToApp(['claude'])
  await savedMarker()
  assert.deepEqual(await page.evaluate(()=>window.setup),[['claude','install'],['claude','login']])
  assert.deepEqual(await page.evaluate(()=>window.checks),['chatgpt','claude'],'focus burst duplicated checks')
  assert.equal(await claude.locator('.ts-choice').getAttribute('aria-pressed'),'true')
  await act('설정 저장')
  assert.equal(await page.evaluate(()=>localStorage.getItem('service')),'claude')
  assert.deepEqual((await calls()).map(c=>c[1]),['claude'],'saving the open dialog switched providers')
  assert.equal(await page.evaluate(()=>window.book.running),true)
  await page.click('#pause')
  await action('paused')
  await returnToApp(['chatgpt','claude'])
  await page.waitForTimeout(300)
  assert.deepEqual(await page.evaluate(()=>window.checks),[],'already connected subscription was checked again')
  assert.equal((await calls()).length,1,'restarting after an explicit stop')
  await freshPDF()
  await settings()
  await claude.getByText('설치',{exact:true}).click()
  await act('설정 저장')
  assert.equal(await page.evaluate(()=>localStorage.getItem('service')),'claude','saved before installation finished')
  await returnToApp(['chatgpt','claude'])
  await savedMarker()
  assert.deepEqual((await calls()).map(c=>c[1]),['claude'])
  // The unsaved choice must take precedence when both logins become ready.
  await freshPDF()
  await settings()
  await claude.locator('.ts-choice').click()
  await returnToApp(['chatgpt','claude'])
  await claude.getByText(/연결됨/).waitFor()
  assert.equal(await claude.locator('.ts-choice').getAttribute('aria-pressed'),'true')
  assert.deepEqual(await calls(),[],'submitted to a different provider while selecting a subscription')
  await act('설정 저장')
  await savedMarker()
  assert.deepEqual((await calls()).map(c=>c[1]),['claude'])
  await freshPDF('chatgpt')
  await returnToApp(['claude'])
  await page.waitForFunction(()=>window.checks.length===2)
  await action('connect')
  assert.deepEqual(await calls(),[],'switched away from the saved subscription')
  await page.click('#privacy')
  await action('idle')
  await returnToApp(['chatgpt'])
  await page.waitForTimeout(300)
  assert.deepEqual(await page.evaluate(()=>window.checks),[],'checked CLI status in privacy mode')
  assert.deepEqual(await calls(),[])
  assert.deepEqual(errors,[])
  console.log('PASS automatic translation, scoped restart, paragraph previews, saved-page handoff, OCR overlay, overlap protection and privacy controls')
}finally{await browser.close()}
