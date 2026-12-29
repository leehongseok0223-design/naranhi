// Optional integration test. Run from frontend/ with Playwright Core, Chrome
// and a generated example audiobook folder. No external services are used.
import {build} from 'esbuild'
import {createRequire} from 'node:module'
import {readFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
import {join} from 'node:path'
const {chromium}=createRequire(import.meta.url)('playwright-core')
const [folder,out]=process.argv.slice(2)
const book=JSON.parse(await readFile(join(folder,'manifest.json'),'utf8'))
const tracks=await Promise.all(book.chapters.map(async c=>'data:audio/mpeg;base64,'+(await readFile(join(folder,c.file))).toString('base64')))
const buildUI=await build({stdin:{contents:`
  import {createRoot} from 'react-dom/client'
  import './src/styles.css'
  import Audiobook from './src/Audiobook'
  const paper={title:'Reading Time and Recall',id:'paper',pages:3,page:2}
  const tr={target:'한국어',options:{source:'en',target:'ko'},service:'chatgpt',completed:[1,3]}
  createRoot(document.querySelector('#root')).render(<div className="workspace"><footer><div className="status end">
    <div className="paper-options"><Audiobook paper={paper} tr={tr}/></div></div></footer></div>)
`,loader:'tsx',resolveDir:process.cwd()},bundle:true,write:false,jsx:'automatic',outfile:'app.js'})
const html=(await readFile('index.html','utf8')).replace('/src/main.tsx','/app.js').replace('</head>','<link rel="stylesheet" href="/app.css"></head>')
const browser=await chromium.launch({channel:'chrome'})
try{
 const page=await browser.newPage({viewport:{width:1120,height:820}})
 page.setDefaultTimeout(5500)
 const errors=[]
 page.on('pageerror',error=>errors.push(String(error)))
 page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text())})
 await page.route('**/*',route=>{
   const url=new URL(route.request().url())
   assert.equal(url.origin,'http://localhost')
   const file=buildUI.outputFiles.find(f=>f.path.endsWith(url.pathname)&&url.pathname!=='/')
   if(url.pathname==='/brand.png')return route.fulfill({path:'public/brand.png'})
   return route.fulfill(file?{body:file.text,contentType:file.path.endsWith('.css')?'text/css':'application/javascript'}:{body:html,contentType:'text/html'})
 })
 await page.addInitScript(({book,tracks})=>{
   const saved={...book,folder:'예시 오디오북',id:'fixture'}
   window.requests=[]
   let installed=false
   window.go={main:{App:{
     AudiobookStatus:async()=>({ready:installed,hasModel:true,private:false,message:'낭독 도구를 설치해 주세요.'}),
     SetupAudiobook:async()=>{installed=true},
     AudiobookPage:async(_,n,service,opts,translated)=>translated?['첫 번째 쪽의 번역입니다.','','세 번째 쪽입니다.'][n-1]:'Original page '+n,
     PreviewAudiobook:async()=>({titles:['서론','결론'],sentences:14,studyCount:1}),
     AudiobookProgress:async()=>({chapter:'연구 결과',total:20,done:5}),
     SampleAudiobook:async()=>tracks[0],
     CreateAudiobook:async(id,request,service)=>{
       window.requests.push({id,request,service})
       if(window.requests.length===1)return new Promise((_,reject)=>window.stopAudio=()=>reject('cancelled'))
       return saved
     },
     CancelAudiobook:async()=>window.stopAudio(),
     OpenAudiobook:async()=>saved,
     AudiobookChapter:async(id,index)=>tracks[index],
   }}}
 },{book,tracks})
 await page.goto('http://localhost/')
 const byName=name=>page.getByRole('button',{name,exact:true})
 const click=name=>byName(name).click()
 const shot=async name=>{if(out)await page.locator('dialog[open]').screenshot({path:join(out,name+'.png')})}
 await click('오디오북')
 await click('낭독 도구 설치')
 await byName('원고 확인').waitFor()
 await shot('source')
 await click('원고 확인')
 const script=page.getByLabel('낭독 원고')
 assert.equal(await script.inputValue(),'첫 번째 쪽의 번역입니다.\n\n세 번째 쪽입니다.')
 await page.getByText(/번역이 없는 1쪽 제외/).waitFor()
 await click('범위 다시 선택')
 await page.getByLabel('읽을 내용').selectOption('source')
 await page.getByLabel('쪽 범위').selectOption('page')
 await click('원고 확인')
 assert.equal(await script.inputValue(),'Original page 2')
 await script.fill('Edited locally.')
 await page.getByRole('combobox',{name:'목소리',exact:true}).selectOption('M2')
 await click('미리 듣기')
 await page.waitForFunction(()=>document.querySelector('audio')?.duration>0)
 await page.locator('audio').evaluate(el=>el.pause())
 await page.locator('.ab-plan').waitFor()
 await shot('review')
 await click('오디오북 만들기')
 await page.locator('.ab-working progress').waitFor()
 await click('창 접기')
 await page.locator('.audio-mini .ab-working progress').waitFor()
 await click('플레이어 펼치기')
 await click('작업 취소')
 await byName('범위 다시 선택').waitFor()
 const [first]=await page.evaluate(()=>window.requests)
 assert.equal(first.service,'')
 assert.equal(first.request.text,'Edited locally.')
 assert.equal(first.request.voice,'M2')
 assert.equal(first.request.language,'en')
 await page.getByLabel(/퀴즈 추가/).check()
 await page.getByText(/구독 사용량/).waitFor()
 await click('오디오북 만들기')
 assert.equal(await page.evaluate(()=>window.requests[1].service),'chatgpt')
 await click('재생')
 await byName('일시 정지').waitFor()
 await shot('player')
 await click('읽으며 듣기')
 await byName('일시 정지').waitFor()
 await shot('mini')
 await click('플레이어 펼치기')
 await click('일시 정지')
 await page.locator('.audio-script button').nth(1).click()
 await byName('일시 정지').waitFor()
 await click('오디오북 닫기')
 await click('오디오북')
 await byName('재생').waitFor()
 await page.waitForFunction(()=>document.querySelector('.audio-play:enabled') && Number(document.querySelector('.audio-time input').value)>0)
 await click('새로 만들기')
 await click('저장한 책 열기')
 await byName('재생').waitFor()
 await page.setViewportSize({width:500,height:500})
 await shot('narrow')
 assert.ok(await page.locator('dialog[open]').evaluate(d=>d.scrollWidth<=d.clientWidth))
 assert.deepEqual(errors,[])
 console.log('Passed: install, cache, range, editable draft, sample, cancellation, study consent, captions, playback, mini player, resume, reopen, 500px')
} finally {await browser.close()}
