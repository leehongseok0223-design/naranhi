// From frontend, run with Playwright Core and desktop Chrome. No files,
// subscription calls or actual library contents are used by the fixture.
import {build} from 'esbuild'
import {createRequire} from 'node:module'
import assert from 'node:assert/strict'
const {chromium}=createRequire(import.meta.url)('playwright-core')
const app=await build({entryPoints:['src/main.tsx'],bundle:true,jsx:'automatic',outfile:'flow.js',
  write:false,define:{__EXAMPLE_HASH__:'"fixture"'}})
const browser=await chromium.launch({channel:'chrome'})
try{
  const tab=await browser.newPage({viewport:{width:1530,height:803}})
  tab.setDefaultTimeout(5000)
  const errors=[]
  tab.on('pageerror',e=>errors.push(e.message))
  await tab.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><div id="root"></div>'}))
  async function start(){
    await tab.goto('http://localhost/')
    await tab.evaluate(()=>localStorage.setItem('naranhi.startScreen','reader'))
    await tab.evaluate(()=>{
      const paper={id:'flow',page:1,pages:12,title:'Offline reading fixture',memo:'메모'}
      const image='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="480" height="640"><rect width="480" height="640" fill="#fff"/></svg>')
      const page=n=>{
        const text='Original page '+n+'.'
        const lines=[{text,x:42,y:80,width:160,height:15,size:12,color:'#222',bold:false,italic:false}]
        return {number:n,image,background:image,text,lines,width:480,height:n===5?950:640}
      }
      const saved=n=>({body:'저장한 '+n+'쪽.',service:'chatgpt'})
      const view=n=>({paper:{...paper,page:n},page:page(n)})
      const noop=async()=>{},empty=async()=>[]
      window.turns=[]
      window.fullReads=[]
      window.previews=[]
      window.go={main:{App:{
        Privacy:async()=>false,InitializeLibrary:noop,List:async()=>[paper],Resume:async()=>view(1),
        Read:async(_,n)=>{window.fullReads.push(n);return view(n)},
        FocusReading:async(_,n)=>{
          window.turns.push(n)
          if(window.slow)await new Promise(done=>window.finishTurn=done)
          if(window.rejectTurn){window.rejectTurn=false;throw Error('시험용 읽기 오류')}
        },
        ReadingPreview:async(id,n)=>{
          if(id!==paper.id || n<1 || n>paper.pages)throw Error('out of bounds')
          window.previews.push(n)
          if(n===window.delayPreview)await new Promise(done=>window.finishPreview=done)
          return {page:page(n),saved:saved(n)}
        },
        ReadingTranslation:async(_,n)=>{
          if(n===window.delayTranslation)await new Promise(done=>window.finishTranslation=done)
          return saved(n)
        },
        ReadingPageNumbers:empty,ServiceStatus:async id=>({id,installed:true,ready:true,name:id}),
        UpdateEnabled:async()=>false,RefreshMetadata:noop,SaveMemo:noop,Marks:empty,FigureLabels:empty,
        LoadData:async()=>'',SaveData:noop,RegionHistory:empty,Metadata:async()=>({title:paper.title})
      }}}
    })
    for(const f of app.outputFiles)if(f.path.endsWith('.css'))await tab.addStyleTag({content:f.text})
    for(const f of app.outputFiles)if(f.path.endsWith('.js'))await tab.addScriptTag({content:f.text})
    await tab.locator('[data-current="true"] .tr-block').first().waitFor()
  }
  const current=n=>tab.waitForFunction(n=>Number(document.querySelector('.pager input').value)===n,n)
  const settle=()=>tab.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))))
  const scroll=tab.locator('.scroll')
  const left=scroll.first(), right=scroll.last()
  const toggle=tab.getByLabel('연속 스크롤',{exact:true})
  const mode=name=>tab.locator('.modes').getByRole('button',{name,exact:true}).click()
  const go=async n=>{
    const input=tab.getByLabel('쪽 번호',{exact:true})
    await input.fill(String(n))
    await input.press('Enter')
    await current(n)
    await settle()
  }
  const ready=n=>right.locator('[data-page="'+n+'"] .tr-block').first().waitFor({state:'attached'})
  const roll=async(pane,dy)=>{
    const b=await pane.boundingBox()
    await tab.mouse.move(b.x+b.width*.55,b.y+b.height*.55)
    await tab.mouse.wheel(0,dy)
    await settle()
  }
  const boundary=async(pane,n,distance)=>{
    await pane.evaluate((el,{n,distance})=>{
      const row=el.querySelector('[data-page="'+n+'"]')
      el.scrollTop+=row.getBoundingClientRect().top-el.getBoundingClientRect().top-el.clientHeight+distance
    },{n,distance})
    await settle()
  }
  const offsets=()=>scroll.evaluateAll(panes=>panes.map(el=>el.scrollTop))
  const top=async n=>left.locator('[data-page="'+n+'"]').evaluate(row=>row.getBoundingClientRect().top)
  await start()
  await ready(2)
  assert.equal(await toggle.getAttribute('aria-pressed'),'true')
  assert.deepEqual(await tab.evaluate(()=>window.turns),[])
  assert.deepEqual(await tab.evaluate(()=>window.previews),[2])
  await boundary(left,2,0)
  const base=await top(1)
  for(const d of [10,10,15,30])await roll(left,d)
  assert.ok(Math.abs(base-await top(1)-65)<=1,'small wheel ticks vanished at the edge')
  assert.deepEqual(await offsets(),[await left.evaluate(e=>e.scrollTop),await left.evaluate(e=>e.scrollTop)])
  assert.ok(await scroll.evaluateAll(els=>els.every(el=>{
    const box=el.getBoundingClientRect()
    return [...el.querySelectorAll('.sheet')].filter(row=>{
      const r=row.getBoundingClientRect()
      return r.top<box.bottom && r.bottom>box.top
    }).length===2
  })),'the page boundary must show both pages on each side')
  await tab.evaluate(()=>{window.slow=true; window.delayTranslation=2})
  await roll(right,320)
  await tab.waitForFunction(()=>!!window.finishTurn)
  const pending=await top(2)
  await roll(right,80)
  await roll(right,34)
  await tab.evaluate(()=>{window.slow=false;window.finishTurn();delete window.finishTurn})
  await current(2)
  await ready(3)
  await tab.waitForFunction(()=>!!window.finishTranslation)
  assert.ok(Math.abs(pending-await top(2)-114)<=1,'late page read jumped or discarded motion')
  assert.match(await right.locator('[data-current="true"]').innerText(),/저장한 2쪽/)
  await tab.evaluate(()=>window.finishTranslation())
  await settle()
  await boundary(right,3,200)
  const old=await top(2)
  await roll(right,180)
  await current(3)
  await ready(4)
  assert.ok(Math.abs(old-await top(2)-180)<=1,'removing the earlier sheet clamped scrollTop')
  const next=await top(3)
  await roll(left,-155)
  await current(2)
  await ready(1)
  assert.ok(Math.abs(await top(3)-next-155)<=1,'prepending page 1 moved the existing sheets')
  assert.deepEqual(await tab.evaluate(()=>window.turns),[2,3,2])
  await tab.evaluate(()=>window.slow=true)
  await roll(left,210)
  await tab.waitForFunction(()=>!!window.finishTurn)
  await roll(left,-210)
  await tab.evaluate(()=>{window.slow=false;window.finishTurn();delete window.finishTurn})
  await tab.waitForFunction(()=>window.turns.length>=5)
  await current(2)
  await settle()
  assert.deepEqual(await tab.evaluate(()=>window.turns),[2,3,2,3,2])
  assert.deepEqual(await tab.evaluate(()=>window.fullReads),[],'visible sheets should not be re-rendered by the backend')
  await tab.evaluate(()=>window.rejectTurn=true)
  await roll(left,220)
  await tab.getByText(/시험용 읽기 오류/).waitFor()
  await current(2)
  await roll(left,25)
  await current(3)
  await tab.evaluate(()=>window.delayPreview=5)
  await go(6)
  await tab.waitForFunction(()=>!!window.finishPreview)
  const anchored=await top(6)
  await tab.evaluate(()=>{window.delayPreview=0;window.finishPreview()})
  await ready(5)
  await ready(7)
  assert.ok(Math.abs(await top(6)-anchored)<=1,'a delayed taller previous sheet moved the current page')
  assert.ok(Math.abs(await left.evaluate(el=>el.querySelector('[data-current=true]').getBoundingClientRect().top-el.getBoundingClientRect().top)-16)<=1)
  await tab.getByTitle('양쪽 스크롤 동기화').click()
  const before=await offsets()
  await roll(right,110)
  const after=await offsets()
  assert.equal(after[0],before[0])
  assert.ok(after[1]>before[1]+100)
  await tab.getByTitle('양쪽 스크롤 동기화').click()
  await settle()
  const linked=await offsets()
  assert.ok(Math.abs(linked[0]-linked[1])<=1)
  await tab.getByLabel('확대',{exact:true}).click()
  await settle()
  await current(6)
  assert.equal(await tab.getByLabel('논문 메모',{exact:true}).inputValue(),'메모')
  for(const name of ['원문','번역']){
    await mode(name)
    await settle()
    assert.equal(await scroll.count(),1)
    await boundary(left,7,100)
    await roll(left,270)
    await current(7)
    await roll(left,-270)
    await current(6)
  }
  await mode('나란히')
  await go(8)
  await ready(9)
  const long=await tab.addStyleTag({content:'.sheet[data-format=text] .reading{min-height:3200px}'})
  await tab.locator('.pane').last().getByText('텍스트',{exact:true}).click()
  await settle()
  const fraction=()=>scroll.evaluateAll(nodes=>nodes.map(el=>{
    const frame=el.querySelector('[data-current=true]')
    return (el.getBoundingClientRect().top+parseFloat(getComputedStyle(el).paddingTop)-frame.getBoundingClientRect().top)/(frame.getBoundingClientRect().height+16)
  }))
  await roll(right,350)
  const [a,b]=await fraction()
  assert.ok(a>0 && Math.abs(a-b)<.01,'long translation and source lost their relative position')
  await tab.locator('.pane').last().getByText('원본 양식',{exact:true}).click()
  await long.evaluate(n=>n.remove())
  await settle()
  assert.ok((await fraction()).every(n=>Math.abs(a-n)<.01))
  await go(12)
  await right.evaluate(el=>el.scrollTop=el.scrollHeight)
  await roll(right,300)
  await current(12)
  assert.equal(await scroll.first().locator('.page-frame').count(),2)
  await go(1)
  await roll(left,-200)
  await current(1)
  await toggle.click()
  assert.equal(await toggle.getAttribute('aria-pressed'),'false')
  assert.equal(await left.locator('.sheet').count(),1)
  await start()
  assert.equal(await toggle.getAttribute('aria-pressed'),'false')
  await toggle.click()
  await ready(2)
  await start()
  assert.equal(await toggle.getAttribute('aria-pressed'),'true')
  for(let i=0;i<4;i++)await tab.getByLabel('축소',{exact:true}).click()
  for (const width of [1440,1050,740,550]){
    await tab.setViewportSize({width,height:880})
    await mode('나란히')
    await settle()
    const clipped=await tab.locator('footer,.pager,footer .status').evaluateAll(el=>el.filter(n=>n.scrollWidth>n.clientWidth+2).map(n=>n.className))
    assert.deepEqual(clipped,[],'footer clipped at '+width)
  }
  await settle()
  await tab.waitForFunction(()=>{
    const el=document.querySelector('.scroll')
    const frames=[...el.querySelectorAll('.sheet')]
    return frames.at(-1).getBoundingClientRect().bottom>=el.getBoundingClientRect().bottom-15
  })
  assert.ok((await left.locator('.sheet').count())<=6,'must not render the entire book')
  await tab.setViewportSize({width:1450,height:880})
  await start()
  const spread=tab.getByLabel('두 쪽 보기',{exact:true})
  await spread.click()
  await ready(2)
  assert.equal(await toggle.getAttribute('aria-pressed'),'false')
  for(const pane of [left,right]){
    const pair=await pane.locator('.spread-stack > [data-page]').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().toJSON()))
    assert.equal(pair.length,2)
    assert.ok(pair[0].right<=pair[1].left && pair[0].top===pair[1].top)
  }
  await right.locator('[data-page="2"]').click()
  await right.locator('[data-page="2"][data-current="true"]').waitFor()
  await tab.getByLabel('다음 쪽',{exact:true}).click()
  await ready(4)
  await tab.keyboard.press('PageUp')
  await ready(1)
  await start()
  await ready(2)
  assert.equal(await spread.getAttribute('aria-pressed'),'true')
  await mode('번역')
  await settle()
  if(process.env.SPREAD_PREVIEW)await tab.screenshot({path:process.env.SPREAD_PREVIEW})
  await toggle.click()
  assert.equal(await spread.getAttribute('aria-pressed'),'false')
  assert.deepEqual(errors,[])
  console.log('PASS continuous boundaries, delayed reads, quick reversal, unequal sheets, single and linked panes, bookmark and toggle')
}finally{await browser.close()}
