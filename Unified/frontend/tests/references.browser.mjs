// Run from frontend using Chrome and playwright-core. No live lookups.
import {build} from 'esbuild'
import {createRequire} from 'node:module'
import assert from 'node:assert/strict'
const {chromium}=createRequire(import.meta.url)('playwright-core')
const app=await build({
  stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
    import {createRoot} from 'react-dom/client'
    import Insights from './src/Insights'
    createRoot(document.querySelector('main')).render(
      <Insights paper={{id:'example'}} service="chatgpt" memo="" connected />)
  `},bundle:true,jsx:'automatic',outfile:'refs.js',write:false
})
const browser=await chromium.launch({channel:'chrome'})
try{
  const p=await browser.newPage({offline:true})
  p.setDefaultTimeout(6000)
  await p.route('**/*',r=>r.abort())
  await p.setContent('<!doctype html><html lang="ko"><body><main></main></body></html>')
  await p.evaluate(()=>{
    const works=Array.from({length:50},(_,i)=>({meta:{title:'Study '+i,doi:'10.1234/ref'+i},
      abstract:'',relation:'reference',url:'',pdf:''}))
    window.batches=[]
    window.go={main:{App:{
      Bibliography:async()=>({works,total:works.length}),
      ReferenceDetails:async ids=>{
        window.batches.push(ids)
        if(window.batches.length===1)throw Error('unavailable')
        const i=window.batches.length===2?30:0
        return [{...works[i],abstract:'An abstract for study '+i}]
      },
      AskGrouping:async(_,titles)=>{window.titles=titles;return {question:'분류 기준 선택',options:[]}},
      GroupAbstracts:async({studies})=>studies.map((s,i)=>({index:i+1,label:'실험',reason:'근거',quote:s.abstract}))
    }}}
  })
  for(const f of app.outputFiles)if(f.path.endsWith('.js'))await p.addScriptTag({content:f.text})
  const click=name=>p.getByRole('button',{name,exact:true}).click()
  await click('참고문헌 전체 보기')
  await p.getByText(/공개 초록 1 \/ 50편/).waitFor()
  assert.equal(await p.getByText('초록 비교·분류').count(),0)
  await click('누락 초록 다시 찾기')
  await p.getByText(/공개 초록 2 \/ 50편/).waitFor()
  assert.ok(await p.evaluate(()=>window.batches.slice(2).flat().every(id=>id!=='10.1234/ref30')))
  await click('초록 비교·분류')
  await p.getByText('분류 기준 선택',{exact:true}).waitFor()
  assert.deepEqual(await p.evaluate(()=>window.titles),['Study 0','Study 30'])
  await click('주제별 자동 분류')
  await click('분류 시작')
  await p.getByText(/근거 확인 2편 · 미분류 48편/).waitFor()
  console.log('PASS partial failure in 50 references, missing-only retry and evidence-backed grouping')
}finally{await browser.close()}
