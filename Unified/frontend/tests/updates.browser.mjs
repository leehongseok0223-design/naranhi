// The mocked bridge makes this test independent of public releases.
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'
const { chromium } = createRequire(import.meta.url)('playwright-core')
const bundle = await build({
  stdin: { loader: 'tsx', resolveDir: process.cwd(), contents: `
    import { createRoot } from 'react-dom/client'
    import './src/styles.css'
    import UpdateNotice from './src/UpdateNotice'
    const root = createRoot(document.getElementById('root'))
    window.render = privacy => root.render(<UpdateNotice privacy={privacy}/>)
    window.render(false)
  ` },
  bundle:true, jsx:'automatic', outfile:'updates.js', write:false,
})
const browser = await chromium.launch({channel:'chrome'})
try {
  const page = await browser.newPage({viewport:{width:800,height:720}})
  page.setDefaultTimeout(3000)
  await page.route('**/*', req => req.fulfill({contentType:'text/html', body:'<!doctype html><html lang="ko"><div id="root"></div><dialog id="settings">설정</dialog></html>'}))
  await page.goto('http://localhost/')
  await page.evaluate(() => {
    window.calls=[]
    window.enabled=false
    window.notes=['긴 문서도 남은 쪽부터 이어서 번역해요.','번역한 문단을 완성되는 대로 보여 줘요.',
      '학문 분야와 세부 전공에 맞춰 용어를 골라요.','스캔한 논문의 원문과 번역이 겹치지 않게 했어요.']
    const original=window.setInterval.bind(window)
    window.setInterval=(fn,ms,...args)=>{
      if(ms===86400000)window.daily=fn
      return original(fn,ms,...args)
    }
    window.go={main:{App:{
      UpdateEnabled:async()=>{window.loaded=true;return window.enabled},
      NotifyUpdate:async version=>{(window.toasts??=[]).push(version)},
      CheckUpdate:async force=>{
        window.calls.push(force)
        if(window.failCheck)throw Error('mock')
        if(window.hold)await new Promise(resolve=>{window.release=resolve})
        return {version:window.version??'3.4.5',url:'https://untrusted.invalid/',notes:window.notes,install:window.direct,setup:window.setup}
      },
      OpenUpdate:async version=>{if(window.failOpen)throw Error('mock');window.opened=version},
      InstallUpdate:async version=>{window.installed=version;throw Error('failed verification')},
    }}}
  })
  for (const f of bundle.outputFiles) if (f.path.endsWith('.css')) await page.addStyleTag({content:f.text})
  for (const f of bundle.outputFiles) if (f.path.endsWith('.js')) await page.addScriptTag({content:f.text})
  const send = type => page.evaluate(type=>window.dispatchEvent(new Event('naranhi-update-'+type)),type)
  const calls = () => page.evaluate(()=>window.calls)
  const notice = page.locator('.update-notice')
  await page.waitForFunction(()=>window.loaded)
  assert.deepEqual(await calls(),[])
  await page.evaluate(()=>{window.enabled=true})
  await send('settings')
  await notice.waitFor()
  assert.deepEqual(await calls(),[false])
  assert.equal(await notice.evaluate(n=>n.matches(':modal')),true)
  assert.equal(await notice.locator('li').count(),4)
  await notice.getByText('v3.4.5').waitFor()
  if(process.argv[2])await writeFile(process.argv[2],await page.screenshot(),{flag:'wx'})
  await page.setViewportSize({width:340,height:480})
  assert.ok(await notice.evaluate(n=>n.scrollWidth<=n.clientWidth && n.offsetHeight<=innerHeight))
  await page.setViewportSize({width:800,height:720})
  await page.getByText('나중에',{exact:true}).click()
  await page.evaluate(()=>window.daily())
  await page.evaluate(()=>window.dispatchEvent(new Event('online')))
  assert.equal(await notice.count(),0,'same version repeated automatically')
  assert.deepEqual(await page.evaluate(()=>window.toasts),['3.4.5'])
  await page.evaluate(()=>document.querySelector('#settings').showModal())
  await send('check')
  await notice.waitFor()
  assert.equal(await notice.evaluate(n=>n.contains(document.activeElement)),true,'manual notice behind settings')
  await page.getByText('이 버전 건너뛰기').click()
  assert.equal(await page.evaluate(()=>localStorage.getItem('naranhi.unified.dismissedVersion')),'3.4.5')
  await send('settings')
  assert.deepEqual(await calls(),[false,false,false,true,false])
  assert.equal(await notice.count(),0)
  await page.evaluate(()=>{
    window.version='3.4.6';window.notes=['<img src=x onerror=alert(1)>','B','C','D','E']
    const now=Date.now
    Date.now=()=>now()+86400001
    window.dispatchEvent(new Event('focus'))
    Date.now=now
  })
  await page.getByText('v3.4.6').waitFor()
  assert.equal(await notice.locator('li').count(),4)
  assert.equal(await notice.locator('li').first().textContent(),'<img src=x onerror=alert(1)>')
  assert.equal(await page.locator('img,a').count(),0)
  await page.evaluate(()=>{window.failOpen=true})
  await page.getByText('배포 페이지 열기').click()
  await page.getByText(/배포 페이지를 열 수 없습니다/).waitFor()
  await page.evaluate(()=>{window.failOpen=false})
  await page.getByText('배포 페이지 열기').click()
  assert.equal(await page.evaluate(()=>window.opened),'3.4.6')
  await page.evaluate(()=>{window.version='3.4.5';window.notes=undefined})
  await send('check')
  await page.getByText(/변경 사항과 설치 파일/).waitFor()
  assert.equal(await notice.locator('li').count(),0)
  await page.getByLabel('업데이트 알림 닫기').click()
  await page.evaluate(()=>{window.version='3.4.8';window.direct=true})
  await send('check')
  await page.getByText(/기존 앱을 교체/).waitFor()
  await page.getByText('업데이트하기').click()
  await page.getByText(/업데이트를 시작하지 못했습니다/).waitFor()
  assert.equal(await page.evaluate(()=>window.installed),'3.4.8')
  await page.getByText('직접 설치').click()
  assert.equal(await page.evaluate(()=>window.opened),'3.4.8')
  await page.evaluate(()=>{window.version='3.4.9';window.setup=true})
  await send('check')
  await page.getByText(/설치 마법사/).waitFor()
  await page.getByText('업데이트하기').click()
  await page.getByText(/업데이트를 시작하지 못했습니다/).waitFor()
  assert.equal(await page.evaluate(()=>window.installed),'3.4.9')
  assert.equal(await page.evaluate(()=>window.opened),'3.4.8')
  await page.getByLabel('업데이트 알림 닫기').click()
  await page.evaluate(()=>{window.version='';window.direct=false;window.setup=false})
  await send('check')
  await page.getByText(/새 통합판이 없습니다/).waitFor()
  await page.keyboard.press('Escape')
  await notice.waitFor({state:'detached'})
  assert.equal(await page.locator('#settings:modal').count(),1)
  await page.evaluate(()=>{window.failCheck=true})
  await send('check')
  await page.getByText(/공식 배포 정보를 확인할 수 없습니다/).waitFor()
  await page.getByLabel('업데이트 알림 닫기').click()
  await page.evaluate(()=>{window.failCheck=false;window.hold=true;window.version='3.4.7'})
  await send('check')
  await page.waitForFunction(()=>!!window.release)
  await page.getByText('공식 배포 버전을 확인하고 있습니다.').waitFor()
  await page.evaluate(()=>window.render(true))
  await notice.waitFor({state:'detached'})
  const before=await calls()
  await page.evaluate(()=>window.release())
  await send('check')
  assert.deepEqual(await calls(),before)
  assert.deepEqual(await page.evaluate(()=>window.toasts),['3.4.5','3.4.6'])
  assert.equal(await notice.count(),0)
  console.log('Update preference, 24-hour timer, dismissal, new version, manual check and privacy passed.')
} finally { await browser.close() }
