// From frontend/: NODE_PATH=<directory containing playwright-core> node tests/paperNotes.browser.mjs
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {build} from 'esbuild'

const {chromium}=createRequire(import.meta.url)('playwright-core')
const app=await build({
  stdin:{contents:`
    import {useState} from 'react'
    import {createRoot} from 'react-dom/client'
    import './src/styles.css'
    import PaperNotes from './src/PaperNotes'
    function Harness(){
      const [privacy,setPrivacy]=useState(true)
      const [hidden,setHidden]=useState(false)
      const [id,setPaper]=useState('p1')
      const paper={id,title:id==='p1'?'Study of paired reading':'A different study',page:3,pages:10,memo:''}
      return <div className="app"><main>
        <div className="workspace">
          <div>
            <button id="privacy" onClick={()=>setPrivacy(!privacy)}>Privacy</button>
            <button id="hidden" onClick={()=>setHidden(!hidden)}>Tab</button>
            <button id="paper" onClick={()=>setPaper(id==='p1'?'p2':'p1')}>Paper</button>
          </div>
          <div className="pages"><section className="pane"><div className="scroll">
            <div data-page="3" data-current="true"><div className="sheet" data-read-side="original">
              <p id="quote">Partners compared their notes.</p><div className="marks-layer" data-side="original"/>
            </div></div>
          </div></section></div>
        </div>
        <aside className="notes" style={{width:320}}>
          <PaperNotes key={paper.id} paper={paper} service="chatgpt" privacy={privacy} hidden={hidden}
            reveal={(page,text,side)=>{window.revealed={page,text,side}}}/>
        </aside>
      </main></div>
    }
    createRoot(document.getElementById('root')).render(<Harness/>)
  `,loader:'tsx',resolveDir:process.cwd()},
  outfile:'test.js',bundle:true,write:false,jsx:'automatic'
})

const browser=await chromium.launch({channel:'chrome',args:['--disable-background-networking']})
try{
  const page=await browser.newPage({viewport:{width:980,height:740},serviceWorkers:'block'})
  page.setDefaultTimeout(5000)
  const errors=[]
  page.on('pageerror',e=>errors.push(String(e)))
  await page.route('**/*',route=>{
    if(route.request().url()==='http://localhost/')return route.fulfill({
      contentType:'text/html',body:'<!doctype html><html lang="ko"><meta charset="utf-8"><div id="root"></div></html>'
    })
    errors.push('Unexpected request '+route.request().url())
    return route.abort()
  })
  async function boot(saved={}){
    await page.goto('http://localhost/')
    await page.evaluate(saved=>{
      window.store=saved
      window.chats=[]
      window.loads=[]
      window.exports=[]
      window.go={main:{App:{
        Metadata:async()=>({authors:'Lee',year:'2025',journal:'Test Journal',doi:'10.1234/example'}),
        LoadData:async(scope,id)=>{
          window.loads.push([scope,id])
          return window.store[scope+'/'+id]??''
        },
        SaveData:async(scope,id,body)=>{
          if(window.failSave)throw Error('저장할 수 없습니다.')
          JSON.parse(body)
          window.store[scope+'/'+id]=body
        },
        Chat:async request=>{
          window.chats.push(request)
          if(window.defer)await new Promise(resolve=>window.resumeDraft=resolve)
          return {text:'[연구 목적] 목적입니다.\n[연구 방법] 방법입니다.\n[주요 결과] 결과입니다.\n[한계와 시사점] 한계입니다.',
            warning:'일부 인용을 제외했습니다.',sources:[{id:request.id,page:4,text:'Evidence from the original.'}]}
        },
        CancelChat:async()=>{window.cancels=(window.cancels??0)+1},
        Export:async(name,body)=>{window.exports.push({name,body});return true}
      }}}
    },saved)
    for(const file of app.outputFiles){
      if(file.path.endsWith('.css'))await page.addStyleTag({content:file.text})
      if(file.path.endsWith('.js'))await page.addScriptTag({content:file.text})
    }
    await loaded('p1')
  }
  const notes=page.locator('aside.notes')
  const field=name=>notes.getByLabel(name,{exact:true})
  const button=name=>notes.getByRole('button',{name,exact:true})
  const labels=['연구 목적','연구 방법','주요 결과','한계와 시사점','내 생각']
  const values=()=>Promise.all(labels.map(name=>field(name).inputValue()))
  const stored=()=>page.evaluate(()=>window.store)
  const saved=(id,...texts)=>page.waitForFunction(({id,texts})=>
    texts.every(text=>window.store['review/'+id]?.includes(text)),{id,texts})
  async function loaded(id){
    await page.waitForFunction(id=>window.loads.some(([scope,key])=>scope==='review'&&key===id),id)
    await field('연구 목적').waitFor()
  }
  async function fits(){
    assert.ok(await notes.evaluate(el=>{
      const bounds=el.getBoundingClientRect()
      return bounds.width===320&&el.scrollWidth<=el.clientWidth+1&&
        [...el.querySelectorAll('button,textarea')].every(control=>{
          const r=control.getBoundingClientRect()
          return !r.width||(r.left>=bounds.left-1&&r.right<=bounds.right+1)
        })
    }),'notes and controls fit the 320px sidebar')
  }

  await boot({'review/p1':JSON.stringify({existing:'keep this review data'})})
  const ai=button('AI 초안 만들기')
  assert.ok(await ai.isDisabled())
  await ai.evaluate(el=>el.click())
  const purpose='직접 적은 연구 목적입니다.'
  const thought='추가로 검토할 생각입니다.'
  await field('연구 목적').fill(purpose)
  await field('내 생각').fill(thought)
  await saved('p1',purpose,thought)
  assert.deepEqual(await page.evaluate(()=>window.chats),[])
  await fits()
  await page.click('#hidden')
  await field('연구 목적').waitFor({state:'hidden'})
  await page.click('#hidden')
  assert.equal(await field('연구 목적').inputValue(),purpose)

  await page.click('#privacy')
  const beforeDraft=await stored()
  await ai.click()
  await button('빈 항목에 적용').waitFor()
  const calls=await page.evaluate(()=>window.chats)
  assert.deepEqual(calls.map(q=>[q.id,q.service,q.page]),[['p1','chatgpt',0]])
  assert.ok(!JSON.stringify(calls).includes(thought))
  assert.deepEqual(await stored(),beforeDraft,'preview must not change the saved notes')
  assert.deepEqual(await values(),[purpose,'','','',thought])
  assert.match(await notes.getByRole('alert').innerText(),/일부 인용/)
  assert.match(await notes.innerText(),/방법입니다\./)
  await fits()
  await button('빈 항목에 적용').click()
  const applied=[purpose,'방법입니다.','결과입니다.','한계입니다.',thought]
  assert.deepEqual(await values(),applied)
  await saved('p1',...applied)
  await notes.locator('button').filter({hasText:'4쪽'}).first().click()
  assert.deepEqual(await page.evaluate(()=>window.revealed),{page:4,text:'Evidence from the original.',side:'original'})

  const selected=await page.locator('#quote').evaluate(el=>{
    window.getSelection().selectAllChildren(el)
    return el.textContent
  })
  await button('선택한 문장 담기').click()
  await saved('p1',selected)
  await notes.locator('button').filter({hasText:selected}).click()
  assert.deepEqual(await page.evaluate(()=>window.revealed),{page:3,text:selected,side:'original'})
  await fits()

  // Start from a fresh JS context with only the successful writes restored.
  await boot(await stored())
  assert.deepEqual(await values(),applied)
  await page.click('#paper')
  await loaded('p2')
  assert.deepEqual(await values(),['','','','',''])
  assert.doesNotMatch(await notes.innerText(),/Partners compared|Evidence from the original/)
  const other='다른 논문의 독립적인 기록입니다.'
  await field('연구 목적').fill(other)
  await saved('p2',other)
  await page.click('#paper')
  await field('연구 목적').waitFor()
  assert.deepEqual(await values(),applied)

  const revised='저장 실패 후에도 남아 있어야 할 생각입니다.'
  await page.evaluate(()=>{window.failSave=true})
  await field('내 생각').fill(revised)
  await button('저장 재시도').waitFor()
  assert.equal(await field('내 생각').inputValue(),revised)
  assert.ok(!(await stored())['review/p1'].includes(revised))
  await page.evaluate(()=>{window.failSave=false})
  await button('저장 재시도').click()
  await saved('p1',revised)
  assert.equal(JSON.parse((await stored())['review/p1']).existing,'keep this review data')
  assert.ok((await stored())['review/p2'].includes(other))
  await button('내보내기').click()
  await page.waitForFunction(()=>window.exports.length===1)
  const [{name,body}]=await page.evaluate(()=>window.exports)
  assert.match(name,/\.md$/)
  for(const text of [purpose,'방법입니다.','결과입니다.','한계입니다.',revised,selected,'Evidence from the original.','3쪽','4쪽']){
    assert.ok(body.includes(text),text)
  }
  assert.ok(!body.includes(other))
  assert.ok(body.includes('Lee · 2025 · Test Journal'))
  assert.deepEqual(await page.evaluate(()=>window.chats),[])
  await boot()
  await page.click('#privacy')
  await page.evaluate(()=>{window.defer=true})
  await ai.click()
  await button('초안 작성 중지').waitFor()
  await page.click('#paper')
  await loaded('p2')
  assert.equal(await page.evaluate(()=>window.cancels),1)
  await page.evaluate(()=>{window.defer=false})
  await ai.click()
  await button('빈 항목에 적용').waitFor()
  await page.evaluate(()=>window.resumeDraft())
  await button('빈 항목에 적용').click()
  await saved('p2','방법입니다.')
  assert.equal((await stored())['review/p1'],undefined)
  await page.click('#paper')
  await loaded('p1')
  await page.evaluate(()=>{window.defer=true})
  await ai.click()
  await button('초안 작성 중지').click()
  await page.evaluate(()=>window.resumeDraft())
  assert.equal(await page.evaluate(()=>window.cancels),2)
  assert.equal(await button('빈 항목에 적용').count(),0)
  assert.deepEqual(errors,[])
  console.log('PASS paper notes privacy, preview, sources, selection, persistence, retry, export and sidebar width')
}finally{await browser.close()}
