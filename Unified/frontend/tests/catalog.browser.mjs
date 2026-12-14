// Run from frontend with playwright-core and Chrome available. All browser
// storage is synthetic, including the file dialogs and search results.
import {build} from 'esbuild'
import {createRequire} from 'node:module'
import assert from 'node:assert/strict'

const {chromium}=createRequire(import.meta.url)('playwright-core')
const app=await build({
  stdin:{contents:`
    import {createRoot} from 'react-dom/client'
    import Catalog from './src/Catalog'
    import './src/styles.css'
    const root=createRoot(document.getElementById('root'))
    window.showPapers=(key=0)=>root.render(<Catalog key={key} papers={window.papers} current="a" privacy={false}
      openPaper={(id,page)=>window.opened=[id,page]} close={()=>window.closedPanel=true}
      refresh={async()=>window.refreshed=true} research={id=>window.research=id}
      onSearch={()=>window.paperSearch=true} onAnnotate={id=>window.annotate=id}
      onRemove={paper=>window.remove=paper.id} onPick={()=>window.picked=true}/>)
    window.showPapers()
  `,loader:'tsx',resolveDir:process.cwd()},
  bundle:true,jsx:'automatic',outfile:'catalog.js',write:false
})
const browser=await chromium.launch({channel:'chrome'})
try{
  const page=await browser.newPage({viewport:{width:1310,height:795}})
  page.setDefaultTimeout(5000)
  const errors=[]
  page.on('pageerror',e=>{console.error(e);errors.push(e)})
  await page.route('**/*',req=>req.fulfill({contentType:'text/html',body:'<!doctype html><div id="root"></div>'}))
  await page.goto('http://localhost/')
  await page.evaluate(()=>{
    window.papers=['온라인 수학 수업과 학습 동기','Motivation in online mathematics','Reading Time and Recall','데이터 기반 학습 설계 연구'].map((title,i)=>({
      id:'abcd'[i],title,page:i+1,pages:10+i,filename:'paper-'+i+'.pdf',memo:''
    }))
    window.stored={
      'folders:':[{id:'root',name:'교육 연구'},{id:'math',parentID:'root',name:'수업 설계'}],
      'organization:a':{folderIDs:['root','math'],tags:['수학','동기']},
      'organization:b':{folderIDs:['math'],tags:['수학']},
      'reading:a':{readPages:[1,2,3]},
      'evidence:a':{method:'설문 연구'},
      'review:c':{decision:'unsure',reason:'',fullTextReviewed:false}
    }
    window.go={main:{App:{
      LookupBibliography:async doi=>({source:'Crossref',meta:{doi,year:'2024',pages:'56',journal:'Crossref journal'}}),
      SearchWorks:async c=>[{meta:{title:c.title,doi:'10.1234/found',authors:'Lee',year:'2024'}}],
      Metadata:async id=>({title:papers.find(p=>p.id===id).title,authors:id==='a'?'김나리; 이수아':'Smith, Ava',
        year:id==='b'?'2023':'2025',journal:id==='b'?(window.repaired||'Education'):'Journal of Learning',volume:'2',issue:'1',pages:'10–20',doi:'ab'.includes(id)?'10.1234/edu':'10.1234/'+id}),
      LoadData:async (s,id)=>JSON.stringify(stored[s+':'+id])||'',
      SaveData:async (s,id,body)=>{stored[s+':'+id]=JSON.parse(body)},
      Usage:async()=>16493,
      SaveMemo:async (id,text)=>{stored['memo:'+id]=text},
      SaveMetadata:async (id,m)=>{stored['meta:'+id]=m},
      SearchLibrary:async(ids,q)=>{window.search=[ids,q];return [{id:'a',page:4,text:'교육 데이터'}]},
      Marks:async id=>[{id,side:'original',kind:'highlight',text:'Introduction to research',page:3,color:'#ffcc00'}],
      Export:async(name,body)=>{window.exported={name,body};return true},
      Reveal:async id=>{window.revealed=id}
    }}}
  })
  for(const f of app.outputFiles)if(f.path.endsWith('.css'))await page.addStyleTag({content:f.text})
  for(const f of app.outputFiles)if(f.path.endsWith('.js'))await page.addScriptTag({content:f.text})
  const button=name=>page.getByRole('button',{name,exact:true}).first()
  const click=name=>button(name).click()
  const rows=page.locator('tbody tr')
  const folder=name=>page.locator('.ct-folder-name').filter({hasText:name})
  await rows.first().waitFor()
  assert.equal(await rows.count(),4)
  if(process.argv[2])await page.screenshot({path:process.argv[2]})
  await click('논문 검색')
  await click('메모·형광펜')
  await page.waitForFunction(()=>window.paperSearch&&window.annotate==='a')
  const columns=()=>page.locator('th[data-column]').evaluateAll(nodes=>nodes.map(n=>n.dataset.column))
  assert.deepEqual(await columns(),['title','authors','journal','year','read'])
  await page.evaluate(()=>{window.repaired='Academic Studies';window.papers=[...window.papers];window.showPapers()})
  await page.locator('td[data-column=journal]').filter({hasText:'Academic Studies'}).waitFor()
  await click('학술지 정렬')
  assert.equal(await rows.first().locator('.ct-title').textContent(),'Motivation in online mathematics')
  await click('학술지 정렬')
  assert.equal(await page.locator('th[data-column=journal]').getAttribute('aria-sort'),'descending')
  assert.equal(await rows.last().locator('.ct-title').textContent(),'Motivation in online mathematics')
  await button('학술지 정렬').dragTo(button('제목 정렬'))
  assert.deepEqual(await columns(),['journal','title','authors','year','read'])
  const handle=page.getByRole('separator',{name:'학술지 열 너비'})
  const width=async()=>Number(await handle.getAttribute('aria-valuenow'))
  const initial=await width()
  const box=await handle.boundingBox()
  await page.mouse.move(box.x+4,box.y+12)
  await page.mouse.down()
  await page.mouse.move(box.x+46,box.y+12,{steps:4})
  await page.mouse.up()
  assert.equal(await width(),initial+42)
  await handle.press('ArrowRight')
  assert.equal(await width(),initial+54)
  await button('학술지 정렬').press('Alt+ArrowRight')
  assert.deepEqual(await columns(),['title','journal','authors','year','read'])
  const previous=await rows.first().elementHandle()
  await page.evaluate(()=>window.showPapers(1))
  await page.waitForFunction(row=>!row.isConnected,previous)
  await rows.first().waitFor()
  assert.deepEqual(await columns(),['title','journal','authors','year','read'])
  assert.equal(await width(),initial+54)
  assert.equal(await page.getByLabel('정렬',{exact:true}).inputValue(),'journal-reverse')
  await click('표 설정 초기화')
  assert.equal(await page.getByLabel('정렬',{exact:true}).inputValue(),'recent')
  assert.deepEqual(await columns(),['title','authors','journal','year','read'])
  await folder('교육 연구').click()
  assert.equal(await rows.count(),2)
  await click('새 폴더')
  await page.getByLabel('폴더 이름').fill('분석 방법')
  await click('만들기')
  await folder('분석 방법').waitFor()
  await folder('전체 논문').click()
  await rows.nth(2).dragTo(folder('분석 방법'))
  await page.waitForFunction(()=>window.stored['organization:c']?.folderIDs.length===1)
  await click('분석 방법 폴더 편집')
  await page.getByLabel('폴더 이름').fill('분석 연구')
  await click('변경 저장')
  assert.equal(await rows.count(),1)
  await click('교육 연구 폴더 편집')
  await click('폴더 삭제')
  await click('폴더 삭제')
  await page.waitForFunction(()=>window.stored['organization:a'].folderIDs.length===1)
  assert.ok(await page.evaluate(()=>window.stored['folders:'].every(f=>!f.parentID)))
  await folder('전체 논문').click()
  await button('온라인 수학 수업과 학습 동기 상세 정보').click()
  await click('분류 편집')
  await page.getByPlaceholder('교육, 인공지능, 논문 검토').fill('수학, 동기, 설계')
  await click('분류 저장')
  await page.getByLabel('서지 정보 검색').fill('설계 김나리')
  assert.equal(await rows.count(),1)
  await click('본문 검색')
  await page.getByLabel('원문에서 찾기').fill('데이터')
  await click('검색')
  await page.locator('.ct-hit').click()
  await page.waitForFunction(()=>!!window.opened)
  assert.deepEqual(await page.evaluate(()=>window.search),[['a'],'데이터'])
  assert.deepEqual(await page.evaluate(()=>window.opened),['a',4])
  await click('닫기')
  await page.getByLabel('서지 정보 검색').fill('')
  await click('서지 업데이트')
  await page.getByText('발행 연도 변경 적용').click()
  assert.equal(await page.getByLabel('발행 연도',{exact:true}).inputValue(),'2024')
  await click('취소')
  await click('서지 편집')
  await page.getByLabel('DOI',{exact:true}).fill('')
  await click('제목으로 DOI 찾기')
  await page.locator('.ct-results button').first().click()
  assert.equal(await page.getByLabel('DOI',{exact:true}).inputValue(),'10.1234/found')
  await click('취소')
  await click('서지 편집')
  const year=page.getByLabel('발행 연도',{exact:true})
  const originalYear=await year.inputValue()
  await page.getByLabel('학술지',{exact:true}).fill('')
  await click('DOI 재조회')
  await page.getByText(/항목을 채웠습니다/).waitFor()
  assert.equal(await year.inputValue(),originalYear)
  assert.equal(await page.getByLabel('학술지',{exact:true}).inputValue(),'Crossref journal')
  await page.getByLabel('학술지',{exact:true}).fill('교육학연구')
  await click('서지 저장')
  await page.getByLabel('원문 대조 완료').check()
  await click('1쪽 읽음 해제')
  await click('메모')
  await click('크게 편집')
  await page.getByLabel('메모 크게 편집').fill('연구 메모')
  await click('완료')
  await click('표시')
  await page.locator('.ct-mark>button').click()
  await page.waitForFunction(()=>window.opened[1]===3)
  await page.locator('.ct-switch button').nth(1).click()
  assert.equal(await rows.count(),2)
  for(const cb of await page.locator('tbody input').all())await cb.check()
  await page.getByLabel('대표 문헌').selectOption('b')
  await click('2편 묶기')
  await page.waitForFunction(()=>window.stored['duplicates:']?.[0].primary==='b')
  await page.locator('.ct-unlink').first().click()
  await page.setViewportSize({width:900,height:620})
  assert.equal(await page.evaluate(()=>document.querySelector('.catalog').scrollWidth),900)
  assert.equal(await page.locator('th[data-column]:visible').count(),5)
  await button('진행 정렬').focus()
  await page.waitForFunction(()=>document.querySelector('.ct-scroll').scrollLeft>0)
  assert.ok(await page.locator('.ct-top').evaluate(el=>el.scrollWidth<=el.clientWidth))
  if(process.argv[2])await page.screenshot({path:process.argv[2].replace('.png','-small.png')})
  await click('이어 읽기')
  await page.waitForFunction(()=>window.closedPanel && window.refreshed)
  const db=await page.evaluate(()=>window.stored)
  assert.deepEqual(db['reading:a'].readPages,[2,3])
  assert.deepEqual(db['duplicates:'],[])
  assert.equal(db['memo:a'],'연구 메모')
  assert.equal(db['meta:a'].journal,'교육학연구')
  assert.equal(db['evidence:a'].result,undefined)
  assert.equal(db['evidence:a'].method,'설문 연구')
  assert.ok(db['evidence:a'].verified)
  assert.equal(db['review:c'].decision,'unsure')
  assert.equal(await page.locator('button').filter({hasText:/근거표|선별/}).count(),0)
  // A direct instruction in the ordinary question box updates the real
  // catalog view. A plain answer, cancellation or stale response never does.
  await page.setViewportSize({width:1240,height:755})
  await page.evaluate(()=>{
    window.stored={}
    window.papers[0].title='Reading Time and Recall (Fictional Sample)'
    window.plans=[]
    window.writes=[]
    window.go.main.App.Chat=async q=>({text:'분류 기준에 대한 답변',sources:[]})
    window.go.main.App.PlanOrganization=async q=>{
      plans.push(q)
      const result={summary:'교육 분야로 분류',changes:q.items.map(p=>({id:p.id,folderPath:['교육·학습 연구','독서 시간과 기억 회상']}))}
      if(window.defer)return new Promise(resolve=>{window.finishPlan=()=>resolve(result)})
      return result
    }
    window.go.main.App.ApplyOrganization=async batch=>{
      if(window.conflict)throw Error('보관함 변경 충돌')
      writes.push(batch)
      stored['folders:']=batch.after
      for(const e of batch.edits)stored['organization:'+e.id]=e.after.organization
    }
    window.showPapers(2)
  })
  await folder('미분류').click()
  await click('Reading Time and Recall (Fictional Sample) 상세 정보')
  await click('채팅')
  const input=page.getByLabel('보관함 채팅 입력')
  const request='논문 폴더 만들어서 분류해줘'
  await input.fill('논문을 폴더로 분류하는 방법을 알려줘')
  await input.press('Enter')
  await page.getByText('분류 기준에 대한 답변').waitFor()
  assert.equal(await page.evaluate(()=>plans.length),0)
  await input.fill(request)
  await button('보관함에 분류').evaluate(b=>{b.click();b.click()})
  await page.getByText('보관함에 1편을 분류했습니다.').waitFor()
  assert.equal(await page.locator('dialog[open]').count(),0)
  assert.equal(await folder('독서 시간과 기억 회상').getAttribute('aria-current'),'true')
  assert.equal(await rows.count(),1)
  assert.match(await folder('미분류').innerText(),/3/)
  assert.equal(await page.evaluate(()=>plans.length),1)
  const plan=await page.evaluate(()=>plans[0])
  assert.equal(plan.foldersOnly,true)
  assert.deepEqual(plan.items.map(p=>p.id),['a'])
  assert.equal(await page.evaluate(()=>writes.length),1)
  assert.equal(await page.evaluate(()=>stored['folders:'][1].parentID===stored['folders:'][0].id),true)
  assert.equal(await page.evaluate(()=>stored['organization:a'].folderIDs[0]===stored['folders:'][1].id),true)
  if(process.argv[2])await page.screenshot({path:process.argv[2].replace('.png','-filed.png')})
  await input.fill(request)
  await input.press('Enter')
  await page.getByText('이미 해당 폴더에 분류되어 있습니다.').waitFor()
  assert.equal(await page.evaluate(()=>writes.length),1)
  await click('직전 정리 1편 되돌리기')
  await page.getByText('첫 폴더 만들기').waitFor()
  assert.equal(await rows.count(),4)
  assert.deepEqual(await page.evaluate(()=>stored['organization:a'].folderIDs),[])
  await page.evaluate(()=>{window.conflict=true})
  await input.fill(request)
  await input.press('Enter')
  await page.getByText(/보관함 변경 충돌/).waitFor()
  assert.equal(await input.inputValue(),request)
  assert.equal(await page.evaluate(()=>writes.length),2)
  await page.evaluate(()=>{window.conflict=false;window.defer=true})
  await input.press('Enter')
  await page.waitForFunction(()=>!!window.finishPlan)
  await click('메모')
  await page.evaluate(()=>window.finishPlan())
  await click('채팅')
  assert.equal(await page.evaluate(()=>writes.length),2)
  await page.evaluate(()=>{window.defer=false})
  await page.getByLabel('채팅 범위').selectOption('all')
  await input.fill(request)
  await input.press('Enter')
  await page.getByText('보관함에 4편을 분류했습니다.').waitFor()
  await page.evaluate(()=>window.showPapers(3))
  await folder('독서 시간과 기억 회상').click()
  assert.equal(await rows.count(),4)
  assert.equal(await page.evaluate(()=>stored['folders:'].length),2)
  console.log('PASS direct chat folder filing, membership, undo, conflict, stale answer and multi-paper reopening')
  await page.evaluate(()=>{
    window.papers=[{id:'z',title:'Study of learning',pages:5,page:1,memo:''}]
    Object.assign(window.go.main.App,{
      Metadata:async()=>({title:'Study of learning',authors:'Kim',doi:'10.1234/test',year:'',issue:'',volume:'',journal:'',pages:''}),
      ZoteroPage:async()=>[{title:'Study of learning',authors:'Doe',doi:'10.1234/test',year:'2024'}],
      ApplyOrganization:async b=>{window.importBatch=b},
    })
    window.showPapers(4)
  })
  await page.locator('tbody').getByText('Study of learning').first().waitFor()
  await click('서지 가져오기')
  for(const [name,data] of [
    ['items.ris','TY  - JOUR\nTI  - Study of learning\nDO  - 10.1234/test\nPY  - 2020\nER  - \n'],
    ['items.bib','@article{learn, title={Study of learning}, year={2021}, doi={10.1234/test}}'],
    ['items.xml','<xml><records><record><titles><title>Study of learning</title></titles><dates><year>2022</year></dates><electronic-resource-num>10.1234/test</electronic-resource-num></record></records></xml>'],
    ['items.json','[{"title":"Study of learning","DOI":"10.1234/test","issued":{"date-parts":[[2023]]}}]']
  ]){
    await page.locator('.ct-import input[type=file]').setInputFiles({name,mimeType:'text/plain',buffer:Buffer.from(data)})
    await page.locator('.ct-proposals').getByText(new RegExp('발행 연도.*'+data.match(/202./)[0])).waitFor()
  }
  await click('Zotero 연결')
  await page.locator('.ct-proposals').getByText(/발행 연도.*2024/).waitFor()
  if(process.env.IMPORT_SHOT)await page.locator('dialog[open]').last().screenshot({path:process.env.IMPORT_SHOT})
  await click('1편 서지 저장')
  await page.getByText(/최근 가져오기 · Zotero/).waitFor()
  const meta=await page.evaluate(()=>window.importBatch.edits[0].after.meta)
  assert.equal(meta.year,'2024')
  assert.equal(meta.authors,'Kim')
  await page.evaluate(()=>{
    window.papers=[{id:'t',title:'Journal reading habits',pages:4,page:1,memo:''}]
    Object.assign(window.go.main.App,{
      Metadata:async()=>({title:'Journal reading habits',authors:'',year:'',issue:'',volume:'',pages:'',journal:'',doi:''}),
      SearchWorks:async ({title})=>[{source:'Crossref',meta:{title,doi:'10.1234/test',year:'2025',authors:'Kim'}}],
    })
    window.showPapers(5)
  })
  await page.locator('tbody').getByText('Journal reading habits').first().waitFor()
  await click('서지 가져오기')
  assert.ok(await button('공개 DB에서 서지 조회').isDisabled())
  await page.getByLabel(/DOI 없는 논문 제목/).check()
  await click('공개 DB에서 서지 조회')
  const pick=page.locator('.ct-proposals input')
  await pick.waitFor()
  assert.equal(await pick.isChecked(),false)
  await pick.check()
  if(process.env.TITLE_SHOT)await page.locator('dialog[open]').last().screenshot({path:process.env.TITLE_SHOT})
  await click('1편 서지 저장')
  await page.getByText(/최근 가져오기 · Crossref/).waitFor()
  assert.equal(await page.evaluate(()=>window.importBatch.edits[0].after.meta.doi),'10.1234/test')
  console.log('PASS local RIS, BibTeX, EndNote XML, CSL JSON, Zotero review and save')
  assert.deepEqual(errors,[])
  console.log('PASS: catalog columns, sort, pointer/keyboard resize and reorder, restored settings, responsive view, search, metadata, memo, marks, duplicates and retained old data')
}finally{await browser.close()}
