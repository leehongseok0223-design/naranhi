// Exercise both chat surfaces without opening a real service or user document.
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {build} from 'esbuild'
const {chromium}=createRequire(import.meta.url)('playwright-core')
const app=await build({
  stdin:{contents:`
    import {useState} from 'react'
    import {createRoot} from 'react-dom/client'
    import './src/styles.css'
    import Chat from './src/Chat'
    import LibraryChat from './src/LibraryChat'
    const item={id:'paper',page:3,title:'Study',meta:{title:'Study'},organization:{tags:[]}}
    const threads=new Map()
    function Harness(){
      const [privacy,toggle]=useState(true)
      const keep=text=>window.memo=text
      const props={papers:[item],privacy,service:'chatgpt',add:keep,note:keep}
      return <>
        <button id="privacy" onClick={()=>toggle(!privacy)}>Privacy</button>
        <Chat {...props} paper={item}/>
        <LibraryChat {...props} item={item} visible={[item]} folders={[]} threads={threads}/>
      </>
    }
    createRoot(document.getElementById('root')).render(<Harness/>)
  `,loader:'tsx',resolveDir:process.cwd()},
  outfile:'test.js',bundle:true,write:false,jsx:'automatic'
})
const browser=await chromium.launch({channel:'chrome'})
try{
  const page=await browser.newPage()
  page.setDefaultTimeout(4000)
  const errors=[]
  page.on('pageerror',e=>errors.push(String(e)))
  await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><div id="root"></div>'}))
  await page.goto('http://localhost/')
  await page.evaluate(()=>{
    window.calls=[]
    window.go={main:{App:{Chat:q=>{
      window.calls.push(q)
      return new Promise((resolve,reject)=>{
        window.answer=(text='예제 답변',sources=[])=>resolve({text,sources})
        window.fail=()=>reject('연결 오류')
      })
    }}}}
  })
  for(const f of app.outputFiles){
    if(f.path.endsWith('.css'))await page.addStyleTag({content:f.text})
    if(f.path.endsWith('.js'))await page.addScriptTag({content:f.text})
  }
  await page.addStyleTag({content:'body{overflow:auto} #root{width:285px} .chat,.lc{height:580px;display:flex;flex-direction:column}'})
  const reader=page.locator('.chat')
  const library=page.locator('.lc')
  const suggestions=[reader.locator('.chat-log button'),library.locator('.lc-ideas button')]
  const calls=()=>page.evaluate(()=>window.calls)
  await reader.getByText('보호 모드에서는 질문을 보낼 수 없습니다.').waitFor()
  for(const list of suggestions){
    assert.equal(await list.count(),3)
    for(const btn of await list.all())assert.ok(await btn.isDisabled())
  }
  assert.equal((await calls()).length,0)
  await page.click('#privacy')
  assert.doesNotMatch(await reader.innerText(),/에 전송됩니다/)
  await reader.locator('select').selectOption('page')
  const rows=await suggestions[0].evaluateAll(buttons=>buttons.map(b=>b.getBoundingClientRect()))
  assert.ok(rows.every((row,i)=>!i||row.top>=rows[i-1].bottom))
  await reader.getByRole('button',{name:'선택한 글 질문하기'}).click()
  await reader.getByRole('alert').waitFor()
  await page.evaluate(()=>{
    const sheet=document.createElement('div')
    sheet.className='sheet'
    sheet.textContent='선택한 원문 '.repeat(80)
    document.body.append(sheet)
    window.getSelection().selectAllChildren(sheet)
    window.getSelection().setBaseAndExtent(sheet.firstChild,0,sheet.firstChild,sheet.textContent.length)
  })
  await reader.getByRole('button',{name:'선택한 글 질문하기'}).click()
  await reader.getByRole('alert').waitFor({state:'hidden'})
  assert.ok(await reader.evaluate(el=>el.scrollWidth<=el.clientWidth))
  await reader.getByRole('button',{name:/선택 해제/}).click()
  await reader.getByRole('button',{name:'선택한 글 질문하기'}).waitFor()
  for(const [i,container] of [reader,library].entries()){
    const draft=container.locator('textarea')
    await draft.fill('작성 중인 질문')
    const buttons=suggestions[i]
    const question=await buttons.nth(1).innerText()
    const before=(await calls()).length
    await buttons.nth(1).evaluate(b=>{b.click();b.click()})
    await container.getByRole('status').waitFor()
    assert.equal((await calls()).length,before+1)
    assert.equal((await calls()).at(-1).question,question)
    assert.equal((await calls()).at(-1).page,i===0?3:0)
    assert.ok(await buttons.first().isDisabled())
    await page.evaluate(()=>window.fail())
    await container.getByRole('alert').waitFor()
    assert.equal(await draft.inputValue(),'작성 중인 질문')
    await buttons.last().click()
    await container.getByRole('status').waitFor()
    assert.equal(await container.getByRole('alert').count(),0)
    await page.evaluate(()=>window.answer())
    await container.getByText('예제 답변').waitFor()
    assert.equal((await calls()).length,before+2)
    assert.equal(await draft.inputValue(),'작성 중인 질문')
    await draft.press('Enter')
    await container.getByRole('status').waitFor()
    assert.equal((await calls()).at(-1).question,'작성 중인 질문')
    assert.equal((await calls()).at(-1).history.length,1)
    const markdown=[
      '**문헌**: 「Agentivism」', '',
      '**1. 핵심 연구 질문**', 'AI는 *어떤 조건*에서 도움이 될까? (PDF 2쪽)', '',
      '## 주요 결과', '- **수행 향상.** 원문과 비교한다.', '- ***표본(48명)***은 _참여자_를 가리킨다.',
      '', '3. **결과**와 ~~삭제~~', '4. p < .05, a * b * c, x_i, `**원문**`', '',
      '|요인|평균|','|---|---|','|효과|3.4|','',
      '---','','> 첫 줄  ','> 둘째 줄','','```','**표본(48명)**은 원문','```','',
      '<img src="invalid" onerror="alert(1)"> ![그림](https://invalid.example/image) [자료](javascript:alert(1))'
    ].join('\n')
    const source={id:'paper',page:2,text:'**원문 인용**은 그대로'}
    await page.evaluate(({markdown,source})=>window.answer(markdown,[source]),{markdown,source})
    await container.getByRole('status').waitFor({state:'hidden'})
    assert.equal(await draft.inputValue(),'')
    const article=container.locator('article').last()
    const answer=article.locator('.chat-answer')
    assert.equal(await answer.locator('strong').first().textContent(),'문헌')
    assert.equal(await answer.locator('em').first().textContent(),'어떤 조건')
    assert.equal(await answer.locator('h2').textContent(),'주요 결과')
    assert.equal(await answer.locator('ul li').count(),2)
    assert.equal(await answer.locator('ol').getAttribute('start'),'3')
    assert.equal(await answer.locator('li em strong, li strong em').textContent(),'표본(48명)')
    assert.equal(await answer.locator('li em').last().textContent(),'참여자')
    assert.equal(await answer.locator('del').textContent(),'삭제')
    assert.equal(await answer.locator('code').first().textContent(),'**원문**')
    assert.equal(await answer.locator('hr').count(),1)
    assert.equal(await answer.locator('blockquote br').count(),1)
    assert.equal(await answer.locator('pre code').textContent(),'**표본(48명)**은 원문')
    assert.equal(await answer.locator('td').last().textContent(),'3.4')
    assert.equal(await answer.locator('img,a,script,iframe,object').count(),0)
    assert.match(await answer.innerText(),/p < \.05, a \* b \* c, x_i/)
    assert.match(await answer.innerText(),/표본\(48명\)은 참여자를/)
    assert.match(await answer.innerText(),/PDF 2쪽/)
    assert.equal(await answer.locator('em').first().evaluate(e=>getComputedStyle(e).fontStyle),'italic')
    assert.ok(await answer.locator('strong').first().evaluate(e=>Number(getComputedStyle(e).fontWeight)>=700))
    assert.ok(await answer.evaluate(e=>e.scrollWidth<=e.clientWidth+1))
    await article.getByRole('button',{name:/메모에 추가/}).click()
    const memo=await page.evaluate(()=>window.memo)
    assert.match(memo,/문헌: 「Agentivism」/)
    assert.match(memo,/표본\(48명\)은 참여자를/)
    assert.match(memo,/3\. 결과와 삭제/)
    assert.match(memo,/\*\*원문 인용\*\*은 그대로/)
    assert.doesNotMatch(memo,/\*\*문헌|\*어떤 조건|## 주요 결과/)
    await draft.fill('두 번째 질문')
    await draft.press('Enter')
    await container.getByRole('status').waitFor()
    assert.equal((await calls()).at(-1).history.at(-1).answer,markdown)
    await page.evaluate(()=>window.answer('닫지 않은 **기호와 일반 텍스트'))
    await container.getByText('닫지 않은 **기호와 일반 텍스트').waitFor()
  }
  assert.deepEqual(errors,[])
  console.log('PASS reader and library question shortcuts, scopes, drafts, double clicks, retry, privacy, formatted answers and plain memos')
}finally{await browser.close()}
