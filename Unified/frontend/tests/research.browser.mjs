// From frontend/, run with playwright-core and Chrome. Optional argument: screenshot directory.
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
const { chromium } = createRequire(import.meta.url)('playwright-core')
const bundle = await build({
  stdin: { loader: 'tsx', resolveDir: process.cwd(), contents: `
    import { createRoot } from 'react-dom/client'
    import './src/styles.css'
    import Research from './src/Research'
    import {flushWrites} from './src/bridge'
    window.flush = flushWrites
    const root = createRoot(document.getElementById('root'))
    window.show = () => root.render(<Research current="a" papers={window.papers}
      openPaper={(id,n) => window.opened=[id,n]} close={() => root.render(null)} refresh={async () => {}}/>)
    window.show()
  ` },
  bundle:true, jsx:'automatic', outfile:'research.js', write:false,
})
const browser = await chromium.launch({ channel:'chrome' })
try {
  const page = await browser.newPage({viewport:{width:1370,height:820}})
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', e => { errors.push(e); console.error(e) })
  await page.route('**/*', req => req.fulfill({contentType:'text/html', body:'<!doctype html><div id="root"></div>'}))
  await page.goto('http://localhost/')
  await page.evaluate(() => {
    window.papers = [
      {id:'a',title:'학습 시간과 회상 능력의 관계에 관한 연구',memo:'표본 크기를 확인할 것'},
      {id:'b',title:'저널 읽기와 학습 습관',memo:'추적 연구'},
    ]
    window.stored = {
      evidencea: JSON.stringify({result:'과거에 저장한 연구 결과', note:'과거 연구 기록', extra:'기타 보관 자료'})
    }
    window.exports = []
    const sample = {authors:'Kim, J.; 이정민',journal:'교육 연구',pages:'1-8',year:'2026',volume:'12',issue:'1'}
    window.go = {main:{App:{
      Metadata:async id => window.stored[id] ?? {...sample,title:window.papers.find(p => p.id===id).title,doi:'10.1000/' + id},
      SaveMetadata:async (id,m) => {
        if (window.full) throw Error('full')
        window.stored[id] = m
      },
      LoadData:async (scope,id) => window.stored[scope+id] ?? '',
      SaveData:async (scope,id,body) => {window.stored[scope+id] = body},
      LookupDOI:async doi => ({...sample,title:'조회한 제목',doi}),
      Excerpts:async () => ['[PDF 1쪽] 서론 발췌','[PDF 2쪽] 연구 방법 발췌','[PDF 3쪽] 결과 발췌',''],
      Marks:async () => [{id:'mark',page:3,kind:'highlight',side:'original',text:'Mean score 8.1'}],
      Export:async (name,body) => {window.exports.push([name,body]);return true},
    }}}
    window.runtime = {ClipboardSetText:async text => {window.copied=text;return true}}
  })
  for (const f of bundle.outputFiles) if (f.path.endsWith('.css')) await page.addStyleTag({content:f.text})
  for (const f of bundle.outputFiles) if (f.path.endsWith('.js')) await page.addScriptTag({content:f.text})
  const button = name => page.getByRole('button',{name,exact:true}).first().click()
  const label = name => page.getByLabel(name,{exact:true})
  const snap = async name => {if(process.argv[2]) await page.screenshot({path:process.argv[2]+'/'+name+'.png'})}

  await button('Crossref 서지 조회')
  await button('취소')
  await page.evaluate(() => {window.full=true})
  await label('호').fill('2')
  await page.getByText('저장 실패 · 재시도').waitFor()
  await assert.rejects(page.evaluate(() => window.flush()))
  await page.evaluate(() => {window.full=false;return window.flush()})
  assert.equal(await page.evaluate(()=>window.stored.a.issue),'2')
  await page.getByLabel('서지를 원문과 대조했습니다').check()
  await button('인용 복사')
  assert.equal(await page.evaluate(() => window.copied),'(Kim & 이정민, 2026)')
  await snap('metadata')
  await button('RIS')
  assert.ok((await page.evaluate(() => window.exports.at(-1)[1])).startsWith('TY  - JOUR'))
  assert.equal(await page.getByRole('button',{name:'근거표'}).count(),0)
  assert.deepEqual(await label('자료 내보내기').locator('option').evaluateAll(options=>options.map(o=>o.value)),['','ris','bib'])
  const old = await page.evaluate(()=>JSON.parse(window.stored.evidencea))
  assert.ok(old.verified)
  assert.equal(old.result,'과거에 저장한 연구 결과')
  assert.equal(old.note,'과거 연구 기록')
  assert.equal(old.extra,'기타 보관 자료')
  const researchTools = page.getByRole('navigation',{name:'연구 도구'}).getByRole('button')
  assert.deepEqual(await researchTools.allTextContents(),['서지 관리','글쓰기'])
  assert.equal(await page.getByRole('button',{name:/논문 비교|비교 원고 만들기/}).count(),0)
  assert.equal(await page.locator('.rs-table').count(),0)
  await label('자료 내보내기').selectOption('bib')
  await page.waitForFunction(() => window.exports.length===2)
  assert.ok((await page.evaluate(() => window.exports.at(-1)[0])).endsWith('.bib'))
  await page.getByLabel('서지를 원문과 대조했습니다').waitFor()
  await button('글쓰기')
  await label('원고 제목').fill('예비 연구')
  await label('원고 본문').fill('학습 결과가 다르게 나타났다.')
  const editor = label('원고 본문')
  await editor.press('Control+a')
  await button('굵게')
  await editor.locator('strong').waitFor()
  await editor.press('ArrowRight')
  await editor.press('Control+b')
  await editor.press('Enter')
  await editor.press('Control+i')
  await page.keyboard.insertText('추가 검토')
  await editor.locator('em').waitFor()
  await editor.press('Control+i')
  await button('인용 삽입 (Kim & 이정민, 2026)')
  await button('메모 삽입')
  const excerpts = page.locator('.rs-excerpts summary')
  assert.equal(await page.getByText('[PDF 3쪽] 결과 발췌',{exact:true}).isVisible(),false)
  await excerpts.click()
  await button('발췌 삽입')
  await excerpts.click()
  await button('삽입')
  const body = await editor.innerText()
  assert.match(body,/\[PDF 3쪽\] 결과 발췌/)
  assert.match(body,/Mean score 8.1/)
  assert.doesNotMatch(await page.locator('.rs-workspace').innerText(),/과거에 저장한|근거표|근거 편집/)
  await snap('writing')
  await button('미리보기')
  const preview = await page.locator('.rs-preview').innerText()
  assert.ok(preview.includes('참고문헌') && preview.includes('표본 크기'))
  await label('원고 내보내기').selectOption('docx')
  const doc = await page.evaluate(()=>window.exports.at(-1)[1])
  assert.ok(doc.startsWith('NARANHI-DOCX/1\n'))
  assert.ok(JSON.parse(doc.split('\n')[1]).some(b=>b.runs.some(r=>r.bold && r.text.includes('학습 결과'))))
  await label('원고 내보내기').selectOption('md')
  assert.match(await page.evaluate(()=>window.exports.at(-1)[1]),/\*\*학습 결과가 다르게 나타났다\.\*\*/)
  await label('원고 내보내기').selectOption('hwpx')
  assert.equal(await page.evaluate(() => window.exports.at(-1)[0]),'예비 연구.hwpx')
  await button('연구실 닫기')
  await page.locator('.rs-workspace').waitFor({state:'detached'})
  await page.evaluate(() => window.show())
  await button('글쓰기')
  await editor.locator('strong').waitFor()
  assert.equal(await label('원고 제목').inputValue(),'예비 연구')
  await button('미리보기')
  assert.equal(await page.locator('.rs-preview').innerText(),preview)
  await page.setViewportSize({width:980,height:600})
  await snap('writing-small')
  await button('서지 관리')
  assert.deepEqual(await researchTools.allTextContents(),['서지 관리','글쓰기'])
  assert.equal(await page.getByLabel('서지를 원문과 대조했습니다').isChecked(),true)
  await button('글쓰기')
  assert.equal(await page.locator('.rs-preview').innerText(),preview)
  assert.deepEqual(await page.evaluate(()=>JSON.parse(window.stored.evidencea)),old)
  assert.deepEqual(errors,[])
  console.log('Research workspace: metadata, retained legacy data, two tabs, excerpts, drafting, export and reopen passed.')
} finally { await browser.close() }
