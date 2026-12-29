// Run with Playwright Core and desktop Chrome after cmd/compare produced
// the example page fixtures. This uses no external APIs and no user data.
import {build} from 'esbuild'
import {checkInsights} from './insights.mjs'
import {createRequire} from 'node:module'
import {readFile,writeFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
import {join} from 'node:path'
const {chromium}=createRequire(import.meta.url)('playwright-core')
const dir=process.argv[2]
const fixtures=await Promise.all([1,2,3].map(async n=>JSON.parse(await readFile(join(dir,n+'.json'),'utf8'))))
const app=await build({entryPoints:['src/main.tsx'],bundle:true,jsx:'automatic',outfile:'test.js',write:false,define:{__EXAMPLE_HASH__:'"fixture"'}})
const browser=await chromium.launch({channel:'chrome'})
const out=process.argv[3]
try{
 const page=await browser.newPage({viewport:{width:1520,height:925}})
 const errors=[]
 page.on('pageerror',e=>{errors.push(e);console.error(e)})
 page.setDefaultTimeout(6500)
 await page.route('**/*',r=>r.request().url().endsWith('/brand.png')?
   r.fulfill({contentType:'image/png',path:'public/brand.png'}):
   r.fulfill({contentType:'text/html',body:'<!doctype html><div id="root"></div>'}))
 const start=async(title="Reading Time and Recall",screen='reader')=>{
   await page.goto('http://localhost/')
   await page.evaluate(s=>{
     if(s==='reader')localStorage.setItem('naranhi.startScreen',s)
     window.resumes=0
   },screen)
   await page.evaluate(({f,title,side})=>{
     const sidemarks=side?[{id:'a',kind:'highlight',text:'Students recalled more after reading.',color:'#ffcc08',page:1,side:'original',rects:[[.1,.2,.4,.03]]},{id:'b',kind:'underline',text:'연구 참여자는 총 48명이었다.',color:'#60c567',page:2,side:'translated',rects:[[.1,.2,.4,.03]]},{id:'c',kind:'area',text:'',image:f[0].image,color:'#3794ff',page:2,side:'original',rects:[[.1,.3,.4,.08]]}]:[]
     const paper={title,id:'demo',page:1,pages:3,memo:''}
     const papers=[paper,{...paper,id:'b',title:'Learning by Reading'}]
     const store={'folders':[{id:'f',name:'학습'}],'organizationdemo':{folderIDs:['f'],tags:['교육']}}
     const noop=async()=>{}
     window.writes=[]
     window.go={main:{App:{
       InitializeLibrary:noop,List:async()=>papers,Resume:async()=>{window.resumes++;return {paper,page:f[paper.page-1]}},Privacy:async()=>false,
       Read:async(id,n)=>{paper.page=n;return {paper,page:f[n-1]}},Preview:async(_,n)=>f[n-1],
       PageText:async(_,n)=>f[n-1].text,RefreshMetadata:async()=>0,UpdateEnabled:async()=>false,
       Metadata:async id=>({title:papers.find(p=>p.id===id).title,authors:'Kim, Ara',year:'2025',journal:'Journal of Education',volume:'1',issue:'1',pages:'1–3',doi:''}),
       Marks:async()=>sidemarks,FigureLabels:async()=>[],RegionHistory:async()=>[],Usage:async()=>511,
       SaveMemo:async(_,body)=>{paper.memo=body;window.memo=body},
       LoadData:async(s,id)=>JSON.stringify(store[s+id])||'',SaveData:async(s,id,body)=>{store[s+id]=JSON.parse(body)},
       ServiceStatus:async id=>({id,ready:id==='chatgpt',installed:true,name:id==='chatgpt'?'ChatGPT':'Claude'}),
       StorageInfo:async()=>({bytes:8192,path:'Test',external:false}),CompactLibrary:noop,
       Export:async (name,body)=>{window.saved={name,body};return true},
       HasPaperSearch:async()=>false, SearchWorks:async()=>[{meta:{title:'Reading Strategies',authors:'A',journal:'Education',year:'2025'},source:'Crossref'}],
       Chat:async q=>{window.sent=q;return {text:'학생 48명이 참여했다.',sources:[{id:'demo',page:1,text:'48 students'}],examined:1}},
       PlanOrganization:async q=>{window.proposed=q;return {summary:'태그 추가 및 분류',changes:[{id:'demo',newFolder:'독서 연구',addTags:['독서'],journal:'Reading'}]}},
       ApplyOrganization:async plan=>{window.writes.push(plan)}
     }}}
   },{f:fixtures,title,side:!!process.env.MARK_SIDEBAR})
   for(const f of app.outputFiles)if(f.path.endsWith('.css'))await page.addStyleTag({content:f.text})
   for(const f of app.outputFiles)if(f.path.endsWith('.js'))await page.addScriptTag({content:f.text})
   if(screen==='catalog')await page.locator('.catalog').waitFor()
   else await page.locator('.tr-page').first().waitFor()
 }
 if(process.env.MARK_SIDEBAR){
   await start()
   const panel=page.locator('aside.library')
   await panel.waitFor()
   const clickButton=name=>page.getByRole('button',{name,exact:true}).first().click()
   if(process.env.MARK_SIDEBAR!=='before'){
     const toggle=page.getByRole('button',{name:'표시 모음',exact:true})
     assert.equal(await panel.locator('.aside-head .marks-toggle').count(),1)
     assert.equal(await page.locator('.mark-tools .marks-toggle').count(),0)
     await panel.locator('.mark-card').first().waitFor()
     await page.evaluate(()=>{window.runtime={...window.runtime,ClipboardSetText:async t=>{window.clip=t;return true}}})
     assert.equal(await panel.locator('.mark-card').count(),3)
     await panel.getByLabel('표시 검색').fill('연구')
     assert.equal(await panel.locator('.mark-card').count(),1)
     await panel.getByLabel('표시 검색').fill('')
     await clickButton('노랑 필터')
     await clickButton('표시 복사')
     assert.match(await page.evaluate(()=>window.clip),/Students/)
     await clickButton('노랑 필터')
     await panel.locator('input[type=checkbox]').first().check()
     await panel.locator('input[type=checkbox]').last().check()
     await clickButton('2개 메모에 추가')
     await page.waitForFunction(()=>window.memo?.includes('Students')&&window.memo.includes('[영역'))
     await page.locator('.memo-areas img').waitFor()
     await clickButton('표시 모음')
     assert.equal(await panel.isVisible(),false)
     await clickButton('도구 모음 접기')
     assert.equal(await toggle.getAttribute('aria-expanded'),'false')
     assert.ok(await page.locator('.pane .marks-toggle').isVisible())
     await toggle.click()
     assert.ok(await panel.isVisible())
     await clickButton('도구 모음 펼치기')
   }
   if(!await page.locator('#reader-notes').isVisible())await clickButton('메모')
   await clickButton('논문 채팅')
   await page.locator('.chat-log').waitFor()
   if(out)await page.screenshot({path:join(out,'marks-chat.png')})
   assert.deepEqual(errors,[])
   await browser.close()
   process.exit(0)
 }
 await start(undefined,'catalog')
 assert.equal(await page.evaluate(()=>window.resumes),0)
 await page.getByRole('button',{name:'보관함 설정'}).click()
 await page.getByText('보관함 및 백업',{exact:true}).click()
 const startup=page.getByLabel('시작 화면',{exact:true})
 assert.equal(await startup.inputValue(),'catalog')
 await startup.selectOption('reader')
 await page.getByLabel('설정 닫기',{exact:true}).click()
 await page.getByText('이어 읽기',{exact:true}).click()
 await page.locator('.tr-page').first().waitFor()
 assert.equal(await page.evaluate(()=>window.resumes),1)
 await start(undefined,'saved')
 assert.equal(await page.locator('.catalog').count(),0)
 const button=(name,scope=page)=>scope.locator('button').filter({hasText:new RegExp('^'+name+'$')}).first()
 const click=async(name,scope=page)=>button(name,scope).click()
 const catalog=page.locator('.catalog')
 const shots=async name=>{if(out)await page.screenshot({path:join(out,name+'.png')})}
 const tools=page.locator('#reader-tools')
 assert.equal(await tools.locator('[aria-label="실행 취소"] + [aria-label="본문 찾기"]').count(),1)
 const height=await page.locator('main').first().evaluate(el=>el.clientHeight)
 await page.getByLabel('도구 모음 접기',{exact:true}).click()
 assert.ok(await tools.isHidden())
 assert.ok(await page.locator('main').first().evaluate(el=>el.clientHeight)>height)
 assert.ok(await page.locator('header .reader-nav').isVisible())
 await page.getByLabel('도구 모음 펼치기',{exact:true}).click()
 for(const width of [900,1120,1280,1520]){
   await page.setViewportSize({width,height:925})
   assert.ok(await page.locator('header').first().evaluate(el=>el.scrollWidth<=el.clientWidth),'header overflow '+width)
 }
 await shots('reader-toolbar')
 const showFonts=async()=>{
   await page.getByRole('button',{name:'설정',exact:true}).click()
   await click('글씨체')
 }
 const hideFonts=()=>page.getByLabel('설정 닫기').click()
 const ink=selector=>page.locator(selector).first().evaluate(n=>{
   const s=getComputedStyle(n)
   return [s.fontWeight,s.color]
 })
 const toneButtons=page.getByRole('group',{name:'본문 진하기'})
 // An older saved preference has no tone. Keep its face and size.
 await page.evaluate(()=>localStorage.setItem('naranhi.reading.typography',JSON.stringify({name:'system',custom:'',size:17})))
 await start()
 await showFonts()
 assert.equal(await page.locator('.reading-preferences select').inputValue(),'system')
 assert.equal(await page.locator('.reading-preferences input[type=range]').inputValue(),'17')
 assert.equal(await button('보통',toneButtons).getAttribute('aria-pressed'),'true')
 const heading=await ink('h2.tr-block')
 const family=selector=>page.locator(selector).first().evaluate(n=>getComputedStyle(n).fontFamily)
 const systemFamily=await family('.reader-sample')
 assert.equal(await family('p.tr-block'),systemFamily)
 assert.equal(await family('h2.tr-block'),systemFamily)
 // Since Windows 2.0.21, only multi-line Korean body paragraphs are justified.
 const bodyAlignment=await page.locator('p.tr-block').evaluateAll(nodes=>nodes.map(n=>({
   body:!!n.dataset.body&&Number(n.dataset.count)>1&&/[가-힣]/.test(n.textContent),
   justified:getComputedStyle(n).textAlign==='justify'
 })))
 assert.ok(bodyAlignment.some(n=>n.body))
 assert.ok(bodyAlignment.every(n=>n.justified===n.body))
 await page.locator('.reading-preferences select').selectOption('custom')
 await page.getByLabel('설치된 글꼴 이름').fill('Naranhi Unknown Font 240')
 await page.locator('.reading-preferences [role=status]').filter({hasText:'찾을 수 없어'}).waitFor()
 await page.locator('.reading-preferences select').selectOption('system')
 assert.equal(heading[0],'700')
 const baseInk=['400','rgb(37, 42, 46)']
 const lightInk=['350','rgb(80, 87, 93)']
 const darkInk=['600','rgb(11, 13, 15)']
 assert.deepEqual(await ink('p.tr-block'),baseInk)
 await click('연하게',toneButtons)
 assert.deepEqual(await ink('p.tr-block'),lightInk)
 assert.deepEqual(await ink('.reader-sample'),lightInk)
 assert.deepEqual(await ink('h2.tr-block'),heading)
 await hideFonts()
 await start()
 assert.deepEqual(await ink('p.tr-block'),lightInk)
 await showFonts()
 await click('진하게',toneButtons)
 assert.deepEqual(await ink('p.tr-block'),darkInk)
 assert.deepEqual(await ink('h2.tr-block'),heading)
 await hideFonts()
 await click('텍스트',page.locator('.pane').last())
 assert.deepEqual(await ink('.doc-reading'),darkInk)
 assert.equal(await family('.doc-reading'),systemFamily)
 await showFonts()
 await click('기본값 복원')
 assert.deepEqual(await ink('.doc-reading'),baseInk)
 await hideFonts()
 await page.evaluate(()=>localStorage.clear())
 await start()
 const notes=page.locator('aside.notes')
 const side=page.getByRole('button',{name:'메모 사이드바',exact:true})
 assert.ok(await notes.isVisible())
 assert.equal(await side.getAttribute('aria-expanded'),'true')
 await side.click()
 assert.ok(!await notes.isVisible())
 await side.click()
 assert.ok(await notes.isVisible())
 assert.equal(await notes.evaluate(n=>n.offsetWidth),310)
 assert.ok(await notes.evaluate(n=>!n.contains(document.activeElement)))
 {
   // Save on both sides and return from another page to the correct text layer.
   await click('논문 정리',notes)
   await notes.getByLabel('연구 목적').fill('읽기 시간과 회상 점수의 관계')
   await shots('paper-notes')
   const captureEvidence=async(selector,label)=>{
     const text=await page.locator(selector).first().evaluate(el=>{
       window.getSelection().selectAllChildren(el)
       return window.getSelection().toString().trim()
     })
     assert.ok(text)
     await click('선택한 문장 담기',notes)
     const entry=notes.locator('.pn-quote').filter({hasText:label})
     await entry.waitFor()
     return {entry,text}
   }
   const original=await captureEvidence('.sheet[data-read-side=original] [data-pdf-run="1"]','1쪽 · 원문')
   await page.getByLabel('다음 쪽').click()
   await page.waitForFunction(()=>document.querySelector('.pager input').value==='2')
   const translated=await captureEvidence('[data-page="2"] .sheet[data-read-side=translated] .tr-block[data-body]','2쪽 · 번역')
   for(const [e,side,n] of [[original,'original',1],[translated,'translated',2],[original,'original',1]]){
     await e.entry.locator('button').first().click()
     await page.waitForFunction(({text,side,n})=>{
       const sel=window.getSelection()
       return document.querySelector('.pager input').value===String(n)&&
         sel.anchorNode?.parentElement?.closest('.sheet')?.dataset.readSide===side&&
         sel.toString().replace(/\s/g,'')===text.replace(/\s/g,'')
     },{text:e.text,side,n})
   }
   assert.equal(await notes.getByLabel('연구 목적').inputValue(),'읽기 시간과 회상 점수의 관계')
   await click('메모',notes)
   assert.equal(await notes.getByLabel('논문 메모',{exact:true}).inputValue(),'')
   console.log('PASS paper notes captures and reveals original and translated sentences across pages without editing the memo')
 }
 for(const width of [900,1150,1300,1520]){
   await page.setViewportSize({width,height:850})
   assert.ok(await page.locator('.mark-tools').evaluate(e=>e.scrollWidth<=e.clientWidth+1),'toolbar overflow '+width)
   assert.ok(await page.locator('header').evaluate(e=>e.scrollWidth<=e.clientWidth+1),'header overflow '+width)
 }
 await shots('reader-main')
 const fits=async()=>page.locator('.scroll').evaluateAll(panes=>panes.every(n=>{
   const style=getComputedStyle(n)
   const available=n.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight)
   return Math.abs(available-n.querySelector('.sheet').getBoundingClientRect().width)<1
 }))
 await page.setViewportSize({width:1800,height:850})
 const widths=()=>page.locator('.scroll .sheet').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().width))
 const modes=page.locator('.modes')
 const big=page.getByRole('button',{name:'큰 화면',exact:true})
 const fit=page.getByLabel('너비에 맞춤',{exact:true})
 await click('원문',modes)
 const [single]=await widths()
 await click('나란히',modes)
 const normal=await widths()
 assert.ok(await fits())
 assert.equal(normal.length,2)
 await page.locator('.scroll').last().evaluate(n=>n.scrollTop=75)
 await page.waitForFunction(()=>[...document.querySelectorAll('.scroll')].every(n=>Math.abs(n.scrollTop-75)<2))
 await page.getByLabel('확대',{exact:true}).click()
 await big.click()
 const fullSpread=async()=>{
   const pair=await widths()
   assert.ok(await fits())
   assert.ok(pair.length===2&&pair.every(w=>w>page.viewportSize().width/2-12),'maximize without clipping '+JSON.stringify(pair))
   assert.ok(await page.locator('.scroll').evaluateAll(nodes=>nodes.every(n=>n.scrollWidth===n.clientWidth)))
   assert.ok(!await notes.isVisible() && !await page.locator('aside.library').isVisible())
 }
 await fullSpread()
 await page.waitForFunction(()=>[...document.querySelectorAll('.scroll')].every(n=>n.scrollTop>75))
 await shots('reader-large')
 assert.equal(await side.getAttribute('aria-expanded'),'false')
 await side.click()
 assert.ok(await notes.isVisible())
 assert.ok(!await page.locator('aside.library').isVisible())
 assert.equal(await big.getAttribute('aria-pressed'),'true')
 assert.ok(await fits())
 await side.click()
 await fullSpread()
 await page.setViewportSize({width:1300,height:760})
 await fullSpread()
 await page.setViewportSize({width:1800,height:850})
 await click('텍스트',page.locator('.pane').last())
 await fullSpread()
 await click('원본 양식',page.locator('.pane').last())
 await page.getByLabel('확대',{exact:true}).click()
 assert.ok(!await fits())
 await fit.click()
 await fullSpread()
 await page.keyboard.press('Escape')
 assert.equal(await big.getAttribute('aria-pressed'),'false')
 assert.ok(await fits())
 assert.deepEqual(await widths(),normal)
 for(const mode of ['원문','번역']){
   await click(mode,page.locator('.modes'))
   assert.equal(await side.count(),1)
   assert.ok(await side.isVisible())
   for(const width of [940,980,1060,1100,1800]){
     await page.setViewportSize({width,height:850})
     assert.ok(await page.locator('.pane>.tools').evaluate(n=>n.scrollWidth<=n.clientWidth+1),mode+' sidebar button clipped at '+width)
   }
   assert.ok(await fits(),mode+' should fill its pane')
   await page.getByLabel('확대',{exact:true}).click()
   assert.ok(!await fits())
   await page.getByLabel('너비에 맞춤',{exact:true}).click()
   assert.ok(await fits())
 }
 const grip=await notes.locator('.grip').boundingBox()
 await page.mouse.move(grip.x+3,grip.y+180)
 await page.mouse.down()
 await page.mouse.move(grip.x-97,grip.y+180,{steps:5})
 await page.mouse.up()
 assert.equal(await notes.evaluate(n=>n.offsetWidth),410)
 assert.ok(await fits())
 const [resized]=await widths()
 assert.equal(resized,single-100)
 await click('나란히',modes)
 assert.ok(await fits())
 await big.click()
 await fullSpread()
 await start()
 await fullSpread()
 await big.click()
 assert.equal(await notes.evaluate(n=>n.offsetWidth),410)
 await start()
 assert.equal(await notes.evaluate(n=>n.offsetWidth),410)
 assert.ok(await fits())
 await page.getByLabel('논문 메모',{exact:true}).fill('시험 메모')
 await page.waitForFunction(()=>window.memo==='시험 메모')
 await page.getByTitle('메모와 논문 반반').click()
 await page.getByTitle('메모 전체 화면').click()
 await page.locator('.notes.full').waitFor()
 await page.getByLabel('메모 닫기').click()
 await start()
 assert.ok(!await notes.isVisible(),'explicit close should survive next launch')
 await click('메모')
 assert.equal(await notes.evaluate(n=>n.offsetWidth),410)
 await page.getByLabel('메모 닫기').click()
 await page.setViewportSize({width:1520,height:850})
 const wheel=async(side,delta)=>{
   const box=await page.locator('.scroll').nth(side).boundingBox()
   await page.mouse.move(box.x+box.width/2,box.y+box.height/2)
   await page.mouse.wheel(0,delta)
 }
 const atPage=n=>page.waitForFunction(n=>Number(document.querySelector('.pager input').value)===n,n)
 const edge=bottom=>page.waitForFunction(bottom=>[...document.querySelectorAll('.scroll')].every(
   el=>bottom?el.scrollTop>=el.scrollHeight-el.clientHeight-1:el.scrollTop<=1),bottom)
 assert.ok(await page.locator('.scroll').first().evaluate(n=>n.scrollHeight>n.clientHeight+100))
 await wheel(0,60)
 await page.waitForFunction(()=>[...document.querySelectorAll('.scroll')].every(el=>el.scrollTop>30))
 // Simulate a dense translated page whose text view is much longer than
 // the original. The first wheel over either pane must not rewind the other.
 const translated=page.locator('.pane').last()
 const dense=await page.addStyleTag({content:'.sheet[data-format="text"] .reading {min-height:4200px}'})
 const offsets=()=>page.locator('.scroll').evaluateAll(nodes=>nodes.map(n=>n.scrollTop))
 const settled=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
 const beforeText=await offsets()
 await click('텍스트',translated)
 await settled()
 const heights=await page.locator('.scroll').evaluateAll(nodes=>nodes.map(n=>n.scrollHeight-n.clientHeight))
 assert.ok(heights[1]>heights[0]*3,'mixed format fixture needs unequal scroll ranges')
 let last=await offsets()
 assert.ok(Math.abs(last[0]-beforeText[0])<2 && Math.abs(last[0]/heights[0]-last[1]/heights[1])<.01,'text view must keep relative position')
 for (const [side,delta] of [[1,48],[1,48],[0,20],[1,60],[0,18]]) {
   await wheel(side,delta)
   await page.waitForFunction(({side,last})=>document.querySelectorAll('.scroll')[side].scrollTop>last[side],{side,last})
   await settled()
   const next=await offsets()
   assert.ok(next.every((n,i)=>n>=last[i]),'downward wheel must not move a pane upwards')
   assert.ok(Math.abs(next[0]/heights[0]-next[1]/heights[1])<.01,'different scroll heights must stay synchronized')
   last=next
 }
 await click('원본 양식',translated)
 await dense.evaluate(n=>n.remove())
 await settled()
 assert.ok((await offsets()).every(n=>Math.abs(n-last[0])<3),'returning to layout lost reading position')
 await wheel(1,-1500)
 await edge(false)
 await wheel(1,1500)
 await edge(true)
 await wheel(1,100)
 await atPage(2)
 await edge(false)
 // The next tick must scroll the newly visible page, even in the same burst.
 await wheel(1,60)
 await page.waitForFunction(()=>[...document.querySelectorAll('.scroll')].every(el=>el.scrollTop>30))
 await wheel(0,-1500)
 await edge(false)
 await wheel(0,-100)
 await atPage(1)
 await edge(true)
 await wheel(0,-60)
 await page.waitForFunction(()=>[...document.querySelectorAll('.scroll')].every(el=>el.scrollTop<el.scrollHeight-el.clientHeight-30))
 // A fitted page has no native scroll distance. A burst of trackpad
 // deltas should turn once, and an immediate reverse should work.
 await page.setViewportSize({width:1320,height:1200})
 await page.waitForFunction(()=>[...document.querySelectorAll('.scroll')].every(el=>el.clientHeight>=el.scrollHeight))
 await page.locator('.scroll').first().evaluate(el=>{
   for(let i=0;i<20;i++)el.dispatchEvent(new WheelEvent('wheel',{deltaY:1,bubbles:true,cancelable:true}))
 })
 await atPage(2)
 await wheel(1,40)
 await wheel(1,12)
 await wheel(1,5)
 assert.equal(await page.getByLabel('쪽 번호').inputValue(),'2')
 await wheel(1,-100)
 await atPage(1)
 // A single pixel of rounding on the fitted side must not skip the longer pane.
 const uneven=await page.addStyleTag({content:`
   .pane:first-child .page-frame {min-height:calc(100% + 1px)}
   .pane:last-child .page-frame {min-height:calc(100% + 500px)}
 `})
 await settled()
 assert.deepEqual(await page.locator('.scroll').evaluateAll(nodes=>nodes.map(n=>n.scrollHeight-n.clientHeight)),[1,500])
 await page.locator('.scroll').last().evaluate(n=>n.scrollTop=0)
 await edge(false)
 await wheel(0,64)
 await page.waitForFunction(()=>document.querySelectorAll('.scroll')[1].scrollTop>30)
 assert.equal(await page.getByLabel('쪽 번호').inputValue(),'1')
 await uneven.evaluate(n=>n.remove())
 await page.setViewportSize({width:1520,height:850})
 for (const mode of ['원문','번역']) {
   await click(mode,modes)
   await settled()
   const single=page.locator('.scroll')
   assert.equal(await single.count(),1)
   await single.evaluate(n=>n.scrollTop=n.scrollHeight)
   await edge(true)
   await wheel(0,100)
   await atPage(2)
   await edge(false)
   await wheel(0,64)
   await page.waitForFunction(()=>document.querySelector('.scroll').scrollTop>30)
   await wheel(0,-3000)
   await edge(false)
   await wheel(0,-100)
   await atPage(1)
   await edge(true)
 }
 await click('나란히',modes)
 await page.getByLabel('다음 쪽').click()
 await page.getByLabel('쪽 번호').waitFor()
 await page.waitForFunction(()=>document.querySelector('.pager input').value==='2')
 await page.getByLabel('다음 쪽').click()
 await page.waitForFunction(()=>document.querySelector('.pager input').value==='3')
 await page.locator('.located-cell').first().waitFor()
 const pane=page.locator('.pane').last()
 await click('텍스트',pane)
 await pane.locator('table').waitFor()
 await click('원본 양식',pane)
 await shots('reader-table')
 await showFonts()
 await click('연하게',toneButtons)
 await hideFonts()
 assert.ok(await page.locator('.located-cell').evaluateAll(nodes=>nodes.some(n=>getComputedStyle(n).fontWeight==='350')))
 await page.evaluate(()=>{
   const fill=CanvasRenderingContext2D.prototype.fillText
   window.exportInk=new Set()
   CanvasRenderingContext2D.prototype.fillText=function(...args){
     window.exportInk.add(this.fillStyle)
     return fill.apply(this,args)
   }
   window.restoreFill=()=>{CanvasRenderingContext2D.prototype.fillText=fill}
 })
 await page.getByTitle('번역 저장',{exact:true}).click()
 await click('원본 양식 PDF')
 await page.waitForFunction(()=>window.saved?.body?.startsWith('data:application/pdf;base64,'),undefined,{timeout:20000})
 const b=Buffer.from(await page.evaluate(()=>window.saved.body.split(',')[1]),'base64')
 assert.equal(b.subarray(0,5).toString(),'%PDF-')
 if(out)await writeFile(join(out,'test-export.pdf'),b)
 await page.keyboard.press('Escape')
 assert.ok(await page.evaluate(()=>{window.restoreFill();return window.exportInk.has('#50575d')}),'PDF did not use the selected ink')
 await showFonts()
 await click('기본값 복원')
 await hideFonts()
 await click('보관함')
 await catalog.locator('.ct-switch').getByRole('button',{name:'검색',exact:true}).click()
 const discovery=page.locator('.discover')
 const inputSearch=discovery.locator('input').first()
 await page.evaluate(()=>{
   const api=window.go.main.App
   const initial=api.SearchWorks
   api.Visit=async url=>{window.destination=url}
   api.SearchWorks=async c=>{
     window.criteria=c
     if(c.query==='learning')return initial(c)
     if(c.author==='김')return []
     return [{meta:{title:'국내 학술지 논문',year:'2021',authors:'저자',journal:'교육연구'},source:'Crossref'},
       {meta:{title:'기후변화와 지역 사회',year:'2024',authors:'저자'},source:'OpenAlex',url:'https://doi.org/10.1111/example',preview:'연구 초록 예시입니다.'}]
   }
 })
 await inputSearch.fill('기후변화')
 await discovery.getByRole('checkbox').first().check()
 await inputSearch.press('Enter')
 await discovery.getByText('검색 결과 1편').waitFor()
 await discovery.getByLabel('초록이 있는 논문만').uncheck()
 await inputSearch.press('Enter')
 await discovery.getByText('검색 결과 2편').waitFor()
 await discovery.getByLabel('결과 정렬').selectOption('recent')
 assert.equal(await discovery.locator('.work-result strong').first().textContent(),'기후변화와 지역 사회')
 await click('RISS',discovery)
 assert.equal(new URL(await page.evaluate(()=>window.destination)).searchParams.get('query'),'기후변화')
 assert.equal(await discovery.getByText('PDF 내려받아 열기').count(),0)
 await discovery.getByText('초록',{exact:true}).click()
 await discovery.getByText('연구 초록 예시입니다.').waitFor()
 await shots('reader-abstract')
 await click('원문 링크',discovery)
 assert.equal(await page.evaluate(()=>window.destination),'https://doi.org/10.1111/example')
 assert.equal(await discovery.locator('.work-result').count(),2)
 const scope=discovery.getByLabel('검색 범위',{exact:true})
 for(const key of ['author','journal','title','keyword']){
   await scope.selectOption(key)
   await inputSearch.fill('인공지능연구')
   await inputSearch.press('Enter')
   await page.waitForFunction(k=>k==='keyword'?window.criteria.keyword&&window.criteria.query==='인공지능연구':
      window.criteria[k]==='인공지능연구'&&!window.criteria.query,key)
 }
 await scope.selectOption('auto')
 await inputSearch.fill('10.1111/example')
 await click('상세 검색',discovery)
 await discovery.getByLabel('저자',{exact:true}).fill('김')
 await discovery.getByLabel('학술지',{exact:true}).fill('환경')
 await discovery.getByLabel('학술지',{exact:true}).press('Enter')
 await page.waitForFunction(()=>window.criteria.author==='김' && window.criteria.journal==='환경')
 await click('조건을 풀고 다시 검색',discovery)
 await page.waitForFunction(()=>window.criteria.query==='10.1111/example'&&!window.criteria.author&&!window.criteria.open)
 await click('초기화',discovery)
 await shots('reader-search')
 await page.locator('.discover input').first().fill('learning')
 await click('검색',page.locator('.discover'))
 await page.getByText('Reading Strategies').waitFor()
 await page.keyboard.press('Escape')
 if(!await catalog.isVisible())await click('보관함')
 await click('채팅',catalog)
 const input=page.getByLabel('보관함 채팅 입력')
 await page.getByLabel('채팅 범위').selectOption('folder:f')
 await input.fill('참여자 수는?')
 await page.getByLabel('질문 보내기').click()
 await page.getByText('학생 48명이 참여했다.').waitFor()
 assert.deepEqual(await page.evaluate(()=>window.sent.ids),['demo'])
 await shots('reader-chat')
 await click('자료 정리',catalog)
 await page.getByLabel('채팅 범위').selectOption('all')
 await input.fill('독서 연구로 정리해 줘')
 await page.getByLabel('변경안 만들기').click()
 await page.locator('.lc-changes').waitFor()
 assert.equal(await page.evaluate(()=>window.proposed.items.length),2)
 assert.equal(await page.evaluate(()=>window.writes.length),0)
 await shots('reader-preview')
 await click('변경 적용')
 await page.getByText('직전 정리 1편 되돌리기').click()
 const [edit,undo]=await page.evaluate(()=>window.writes)
 assert.deepEqual(edit.edits[0].after,undo.edits[0].before)
 assert.deepEqual(edit.before,undo.after)
 await click('질문',catalog)
 await page.getByLabel('채팅 범위').selectOption('one')
 await click('선택 논문 메모에 추가')
 assert.match(await page.getByLabel('보관함 논문 메모').inputValue(),/48 students/)
 await click('채팅',catalog)
 await page.locator('.lc article button').first().click()
 await page.waitForFunction(()=>window.getSelection().toString().includes('48 students'))
 const gear=page.getByRole('button',{name:'설정',exact:true})
 await gear.click()
 assert.equal(await page.locator('.translation-settings-trigger').textContent(),'')
 assert.equal(await page.locator('.identity').textContent(),'')
 await click('글씨체')
 await page.locator('.reading-preferences select').selectOption('system')
 assert.equal(await page.evaluate(()=>document.documentElement.style.getPropertyValue('--reader-serif')),'var(--ui)')
 await page.locator('.reading-preferences input[type=range]').press('ArrowRight')
 assert.equal(await page.evaluate(()=>document.documentElement.style.getPropertyValue('--text-size')),'19px')
 await page.getByLabel('설정 닫기').click()
 await gear.click()
 await click('글씨체')
 await shots('reader-fonts')
 assert.equal(await page.locator('.reading-preferences select').inputValue(),'system')
 await click('기본값 복원')
 await click('개인정보 및 업데이트')
 await page.getByLabel('새 버전 알림',{exact:true}).waitFor()
 await click('보관함 및 백업')
 await shots('reader-preferences')
 await click('용량 정리')
 await page.locator('.storage-status').filter({hasText:'정리 전'}).waitFor()
 await page.getByLabel('설정 닫기').click()
 await page.evaluate(()=>localStorage.clear())
 await page.setViewportSize({width:980,height:700})
 await start()
 assert.ok(!await notes.isVisible(),'start compact on narrow windows')
 assert.equal(await button('번역',modes).getAttribute('aria-pressed'),'true')
 assert.equal((await widths()).length,1)
 await click('나란히',modes)
 await page.getByLabel('다음 쪽').click()
 await atPage(2)
 assert.equal((await widths()).length,2)
 await page.evaluate(()=>localStorage.setItem('reader.notes.v1',JSON.stringify({open:true,width:522})))
 await page.setViewportSize({width:1480,height:980})
 await start()
 assert.equal(await button('번역',modes).getAttribute('aria-pressed'),'true')
 assert.equal((await widths()).length,1)
 await page.evaluate(()=>localStorage.clear())
 await page.setViewportSize({width:1520,height:760})
 await start('A longitudinal study of motivation and self-regulation in online learning across multiple cohorts of secondary school students and their teachers')
 assert.equal(await button('나란히',modes).getAttribute('aria-pressed'),'true')
 assert.ok(await notes.locator('strong').first().evaluate(n=>n.scrollHeight<=n.clientHeight && n.scrollWidth<=n.clientWidth),'long title should wrap without clipped text')
 // Open a non-demo PDF and advance the queue independently of page turns.
 await page.evaluate(async()=>{
   const api=window.go.main.App
   const paper=(await api.List())[1]
   window.done=0
   api.Read=async(id,n)=>({paper:{...paper,page:n},page:await api.Preview(id,n)})
   api.Pick=()=>new Promise(resolve=>{window.finishPick=()=>resolve(api.Read(paper.id,1))})
   window.bookStarts=0
   api.StartBookAuto=async()=>{window.bookStarts++}
   // A completed group is saved before the reader requests the next group.
   api.TranslationProgress=async()=>({running:window.done<paper.pages,id:paper.id,service:'chatgpt',
     whole:true,grouped:true,page:Math.min(window.done+1,paper.pages),batchEnd:Math.min(window.done+2,paper.pages),
     submitted:Math.min(2,paper.pages-window.done),done:window.done,skipped:0,total:paper.pages})
   api.ReadingPageNumbers=async()=>[1,2,3].slice(0,window.done)
   api.ReadingTranslation=async(id,n)=>({service:'chatgpt',body:n>window.done?'':(await api.PageText(id,n))
     .replace('Reading Time and Recall','읽기 시간과 회상 능력').replace('Interpreting the Scores','검사 점수의 해석')})
 })
 const originalOnRight=async n=>{
   await atPage(n)
   assert.equal(await translated.locator('.translation-empty:visible,.tr-block:visible').count(),0,'waiting must leave the original unobstructed')
   const scan=translated.locator('.sheet img.scan')
   assert.ok(await scan.isVisible(),'the right pane must show a scan as soon as page '+n+' opens')
   assert.ok(await scan.evaluate(async(img,src)=>{
     await img.decode()
     return img.naturalWidth>0 && img.currentSrc===src && img.clientWidth===img.closest('.sheet').clientWidth
   },fixtures[n-1].image),'right pane should show the original for page '+n)
 }
 await click('PDF 열기')
 await page.locator('.opening-pdf').waitFor()
 await page.waitForFunction(()=>!!window.finishPick)
 await page.evaluate(()=>window.finishPick())
 await page.locator('.opening-pdf').waitFor({state:'detached'})
 await page.locator('footer').getByText('1~2쪽 번역 중 · 0쪽 번역 · 0쪽 제외').waitFor()
 await originalOnRight(1)
 await page.evaluate(()=>{
   const api=window.go.main.App
   const read=api.Read, list=api.List
   window.listCalls=0
   api.List=async()=>{window.listCalls++;return list()}
   api.Read=async(id,n)=>{
     api.Read=read
     await new Promise(resolve=>window.resumeRead=resolve)
     return read(id,n)
   }
 })
 await page.getByLabel('다음 쪽').click()
 await page.waitForFunction(()=>!!window.resumeRead)
 assert.ok(await page.locator('header .primary').isEnabled())
 assert.match(await page.locator('footer').innerText(),/1~2쪽 번역 중/)
 await page.evaluate(()=>window.resumeRead())
 await originalOnRight(2)
 await page.evaluate(()=>{window.done=2})
 await page.locator('footer').getByText('3쪽 번역 중 · 2쪽 번역 · 0쪽 제외').waitFor()
 await translated.locator('.tr-page .tr-block').filter({hasText:'검사 점수의 해석'}).waitFor()
 await page.getByLabel('다음 쪽').click()
 await originalOnRight(3)
 await page.evaluate(()=>{window.done=3})
 await page.locator('footer').getByText('전체 번역 완료 · 3쪽 번역 · 0쪽 제외').waitFor()
 assert.equal(await page.evaluate(()=>window.bookStarts),1,'page turns must not restart the whole translation')
 assert.equal(await page.evaluate(()=>window.listCalls),0,'page turns must not reload the library')
 await page.evaluate(()=>localStorage.clear())
 await start()
 await checkInsights(page,shots)
 assert.deepEqual(errors,[])
 console.log('PASS: responsive toolbar, memo persistence, width fitting, page navigation, original while translating, translated table and PDF, search, chat scope, proposal+undo, citations and storage')
}finally{await browser.close()}
