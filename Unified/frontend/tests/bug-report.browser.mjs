// Chrome and playwright-core. No real Wails or network access.
import {build} from 'esbuild'
import {createRequire} from 'node:module'
import assert from 'node:assert/strict'

const {chromium}=createRequire(import.meta.url)('playwright-core')
const bundle=await build({stdin:{contents:`
  import {createRoot} from 'react-dom/client'
  import BugReport from './src/BugReport'
  createRoot(document.body).render(<BugReport enabled={true} onBusy={()=>{}}/>)
`,resolveDir:process.cwd(),loader:'tsx'},jsx:'automatic',bundle:true,write:false})
const browser=await chromium.launch({channel:'chrome'})
try{
  const page=await browser.newPage()
  const requests=[]
  await page.route('**/*',route=>{requests.push(route.request().url());return route.abort()})
  await page.evaluate(()=>{
    window.calls=[]
    window.go={main:{App:{
      BugReportInfo:async()=> '2.0.3 · windows',
      SubmitBugReport:async(...args)=>{
        window.calls.push(args)
        if(window.calls.length===1)throw '접수 실패'
      }
    }}}
  })
  await page.addScriptTag({content:bundle.outputFiles[0].text})
  await page.locator('select').selectOption('기타')
  await page.locator('textarea').fill('테스트')
  await page.locator('button').click()
  assert.equal(await page.evaluate(()=>window.calls.length),0)
  await page.locator('[name=storeConsent]').check()
  await page.locator('[type=checkbox]').last().check()
  await page.locator('[name=symptom]').selectOption('표시 오류')
  await page.locator('button').click()
  await page.getByText('접수 실패').waitFor()
  assert.equal(await page.locator('textarea').inputValue(),'테스트')
  await page.locator('button').click()
  await page.getByText('신고를 접수했습니다.').waitFor()
  assert.equal(await page.locator('textarea').inputValue(),'')
  const [a,b]=await page.evaluate(()=>window.calls)
  assert.deepEqual(a,b)
  assert.match(a[4],/^[a-f0-9]{32}$/)
  assert.deepEqual(a,['기타','테스트','','',a[4],'표시 오류',true,true])
  await page.locator('select').first().selectOption('번역')
  await page.locator('textarea').fill('추가')
  await page.locator('[name=storeConsent]').check()
  await page.locator('[type=checkbox]').last().check()
  await page.locator('[name=symptom]').selectOption('응답 없음')
  await page.locator('button').click()
  const c=await page.evaluate(()=>window.calls[2])
  assert.notEqual(c[4],a[4])
  assert.deepEqual(c.slice(5),['응답 없음',true,true])
  assert.deepEqual(requests,[])
}finally{await browser.close()}
