// From frontend: node tests/rotation.browser.mjs (Chrome and playwright-core).
// No PDF files, servers or translation services are used.
import {build} from 'esbuild'
import {createRequire} from 'node:module'
import assert from 'node:assert/strict'

const {chromium}=createRequire(import.meta.url)('playwright-core')
const app=await build({
  stdin:{loader:'tsx',resolveDir:process.cwd(),contents:`
    import {useState} from 'react'
    import {createRoot} from 'react-dom/client'
    import './src/styles.css'
    import './src/Translation.css'
    import Pages from './src/Pages'
    import {MarkProvider,MarkTools} from './src/Marks'
    import {useRegion} from './src/Region'

    const image='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="480" height="640"><rect width="480" height="640" fill="white"/><rect x="145" y="260" width="90" height="65" fill="#246093"/></svg>')
    const line=(text,x,y,width=86)=>({x,y,text,width,height:12,size:12,color:'#222',bold:false,italic:false})
    const pages=[
      {text:'Group\\tMean\\nClass A\\t17',result:'집단\\t평균\\n학급 A\\t17',
        lines:[line('Group',72,160),line('Mean',302,160),line('Class A',72,210),line('17',302,210)]},
      ...[230,138].map(y=>({
        text:'Students attended the lesson.\\nEach group shared its notes.',
        result:'학생들은 수업에 참여했다.\\n각 모둠은 기록을 공유했다.',
        lines:[line('Students attended the lesson.',80,138,220),line('Each group shared its notes.',80,y,220)]
      })),
      ...[false,true].map(downward=>{
        const cells=['Design phase','Supported activity','First group prompts','Second group prompts','Possible solutions','Evaluation criteria']
        return {text:cells.join('\\n'),result:'설계 단계\\n지원 활동\\n첫 질문\\n둘째 질문\\n해결 방안\\n평가 기준',
          lines:cells.map((s,i)=>({...line(s,50+Math.floor(i/2)*110,60+i%2*240,11),
            height:158,vertical:true,downward}))}
      })
    ].map((p,i)=>({...p,width:480,height:640,number:i+1,image,background:image}))
    function App(){
      const [n,show]=useState(1)
      const [formats,setFormats]=useState([false,false])
      const [preview,publish]=useState()
      window.publish=publish
      const view={paper:{id:'fixture',page:n,pages:pages.length},page:pages[n-1]}
      const region=useRegion(view,'chatgpt',{source:'auto',target:'ko'},false,!formats[0],e=>window.errors.push(String(e)))
      return <MarkProvider view={view} translationKey="fixture">
        <div className="app">
          <nav>{pages.map(p=><button key={p.number} id={'p'+p.number} onClick={()=>show(p.number)}>{p.number}</button>)}</nav>
          <MarkTools/>
          <main><Pages view={view} mode="both" target="한국어" result={preview && !preview.saved?'':view.page.result}
            preview={preview} queue={{action:'paused',auto:true}}
            region={region} formats={formats} changeFormat={(i,f)=>setFormats(a=>a.map((v,j)=>i===j?f:v))}
            turn={step=>show(n+step)}/></main>
        </div>
      </MarkProvider>
    }
    createRoot(document.querySelector('#root')).render(<App/>)
  `},
  bundle:true,jsx:'automatic',outfile:'rotation.js',write:false,define:{__EXAMPLE_HASH__:'""'}
})

// Forward the corners of a known PDF rectangle independently of the
// production inverse transform used when saving an annotation or OCR area.
function turn([x,y,w,h],degrees){
  if(degrees===90)return [1-y-h,x,h,w]
  if(degrees===180)return [1-x-w,1-y-h,w,h]
  if(degrees===270)return [y,1-x-w,h,w]
  return [x,y,w,h]
}
function near(values,expected,tolerance,label){
  assert.ok(values.every((value,i)=>Math.abs(value-expected[i])<tolerance),
    label+' expected '+expected.join(', ')+' got '+values.join(', '))
}

const browser=await chromium.launch({channel:'chrome'})
try{
  const tab=await browser.newPage({offline:true,locale:'ko-KR',viewport:{width:1480,height:935}})
  tab.setDefaultTimeout(5000)
  const failures=[]
  tab.on('pageerror',e=>failures.push(String(e)))
  await tab.route('**/*',route=>route.abort())
  await tab.setContent('<!doctype html><html lang="ko"><body><div id="root"></div></body></html>')
  await tab.evaluate(()=>{
    window.errors=[]
    window.go={main:{App:{
      Marks:async()=>[{id:'one',side:'original',page:1,rects:[[.15,.25,.18,.02]],kind:'highlight',color:'#eee000'}],
      MarkTranslationKey:async()=>'fixture',
      SaveMarks:async(_,marks)=>{window.newMark=marks.at(-1)},
      FigureLabels:async()=>[{area:{x:.32,y:.48,width:.2,height:.04},source:'Chart',text:'그림'}],
      RegionHistory:async()=>[],
      ExtractRegion:async(id,page,area)=>{
        window.selectionBox=area
        return {key:'sample',area,text:'sample',ocr:false,forced:false}
      }
    }}}
  })
  for(const f of app.outputFiles)if(f.path.endsWith('.css'))await tab.addStyleTag({content:f.text})
  for(const f of app.outputFiles)if(f.path.endsWith('.js'))await tab.addScriptTag({content:f.text})
  const left=tab.locator('.pane').first(),right=tab.locator('.pane').last()
  const act=name=>tab.getByRole('button',{name,exact:true}).click()
  const settle=()=>tab.evaluate(async()=>{
    await document.fonts.ready
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
  })
  const check=async(angle,zoom=1)=>{
    await settle()
    const panes=await tab.locator('.sheet').evaluateAll(items=>items.map(sheet=>{
      const frame=sheet.parentElement.getBoundingClientRect()
      const scroll=sheet.closest('.scroll'),style=getComputedStyle(scroll)
      const available=scroll.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight)
      const {left,top,width,height}=sheet.getBoundingClientRect()
      return {angle:sheet.dataset.angle,format:sheet.dataset.format,ratio:width/height,zoom:width/available,
        offset:[left-frame.left,top-frame.top,width-frame.width,height-frame.height]}
    }))
    assert.equal(panes.length,2)
    for(const p of panes){
      assert.equal(p.format,'layout')
      assert.equal(p.angle,String(angle))
      near([p.ratio,p.zoom],[angle%180?640/480:480/640,zoom],.003,'aspect ratio and zoom')
      near(p.offset,[0,0,0,0],1,'turned page within frame')
    }
  }
  const box=async(locator,rect,angle)=>{
    const b=await locator.boundingBox()
    const s=await locator.evaluate(el=>el.closest('.sheet').getBoundingClientRect().toJSON())
    near([(b.x-s.x)/s.width,(b.y-s.y)/s.height,b.width/s.width,b.height/s.height],
      turn(rect,angle),.004,'relative coordinates at '+angle)
  }
  const verifyTable=async angle=>{
    assert.deepEqual(await right.locator('.located-cell').allTextContents(),['집단','평균','학급 A','17'])
    await box(right.locator('.located-cell').first(),[72/480,(160-.84)/640,227/480,13.68/640],angle)
    await box(left.locator('.text-layer span').first(),[72/480,160/640,86/480,12/640],angle)
    await box(left.locator('.stroke-highlight'),[.15,.25,.18,.02],angle)
    await box(right.locator('.region-figure-labels span'),[.32,.48,.2,.04],angle)
    await box(right.locator('.located .scan'),[0,0,1,1],angle)
  }
  const pdf=[.31,.41,.16,.10]
  async function drag(layer,angle){
    const s=await layer.boundingBox()
    const [x,y,w,h]=turn(pdf,angle)
    await tab.mouse.move(s.x+s.width*x,s.y+s.height*y)
    await tab.mouse.down()
    await tab.mouse.move(s.x+s.width*(x+w),s.y+s.height*(y+h),{steps:5})
    await tab.mouse.up()
  }
  async function dragRegion(angle){
    await act('영역 번역 및 문자 인식')
    await act('영역 드래그')
    await drag(left.locator('.region-layer'),angle)
    await tab.locator('.region-text').first().waitFor()
    const r=await tab.evaluate(()=>window.selectionBox)
    near([r.x,r.y,r.width,r.height],pdf,.004,'region at '+angle)
    await act('영역 번역 닫기')
  }
  async function capture(angle){
    await act('영역 표시')
    for(const pane of [left,right]){
      await tab.evaluate(()=>{window.newMark=null})
      await drag(pane.locator('.marks-layer'),angle)
      await tab.waitForFunction(()=>window.newMark?.image)
      const {rect,pixel}=await tab.evaluate(async()=>{
        const img=new Image()
        img.src=window.newMark.image
        await img.decode()
        const paint=document.createElement('canvas').getContext('2d')
        paint.drawImage(img,Math.floor(img.width/2),Math.floor(img.height/2),1,1,0,0,1,1)
        return {rect:window.newMark.rects[0],pixel:[...paint.getImageData(0,0,1,1).data]}
      })
      near(rect,pdf,.004,'area mark at '+angle)
      near(pixel,[36,96,147,255],4,(pane===left?'source':'translation')+' crop at '+angle)
    }
    await act('영역 표시')
  }
  const rotate=which=>which.locator('.rotate-page').click()
  await left.locator('.stroke-highlight').waitFor()
  await right.locator('.region-figure-labels span').waitFor()
  await check(0)
  await verifyTable(0)
  await capture(0)
  for(const angle of [90,180,270,0]){
    await rotate(angle%180?left:right)
    await check(angle)
    await verifyTable(angle)
    await dragRegion(angle)
    if(angle)await capture(angle)
    await act('확대')
    await check(angle,1.1)
    await verifyTable(angle)
    await act('축소')
  }
  await rotate(right)
  await tab.click('#p2')
  await check(0)
  assert.equal(await right.locator('.tr-block').count(),2)
  await rotate(left)
  await check(90)
  await right.getByText('텍스트',{exact:true}).click()
  assert.equal(await right.locator('.sheet').getAttribute('data-angle'),'0')
  assert.equal(await right.locator('.rotate-page').count(),0)
  await right.getByText('원본 양식',{exact:true}).click()
  await check(90)
  await tab.click('#p3')
  await right.getByText('겹침 방지',{exact:true}).waitFor()
  assert.equal(await left.locator('.sheet').getAttribute('data-format'),'layout')
  assert.equal(await right.locator('.sheet').getAttribute('data-format'),'text')
  assert.match(await right.locator('.doc-reading').innerText(),/학생들은 수업에 참여했다\.[\s\S]+각 모둠은 기록을 공유했다\./)
  await right.getByText('원본 양식',{exact:true}).click()
  await check(0)
  await tab.click('#p2')
  await check(0)
  await tab.click('#p3')
  await right.getByText('겹침 방지',{exact:true}).waitFor()
  await tab.setViewportSize({width:1280,height:660})
  await tab.click('#p2')
  const publish=async (body,extra={})=>{
    await tab.evaluate(p=>window.publish(p),{page:2,body,...extra})
    await settle()
  }
  const readonly=async state=>{
    assert.equal(await right.locator('.sheet').getAttribute('data-preview'),state)
    assert.equal(await right.locator('.marks-layer,.region-figure-labels,[aria-label="이 쪽 텍스트 복사"]').count(),0)
    assert.equal(await left.locator('.marks-layer').count(),1)
    assert.ok(await right.locator('.sheet').evaluate(s=>[...s.querySelectorAll('*')].every(n=>getComputedStyle(n).userSelect==='none')))
  }
  await publish('')
  const label=right.getByText('원문 표시',{exact:true})
  assert.ok(await label.evaluate(s=>s.clientHeight<26 && s.scrollWidth<=s.clientWidth && s.parentElement.scrollWidth<=s.parentElement.clientWidth))
  const lines=['학생들은 수업에 참여했다.','각 모둠은 기록을 공유했다.']
  await publish(lines[0])
  await readonly('partial')
  const paragraphs=right.locator('.tr-preview p')
  assert.deepEqual(await paragraphs.allTextContents(),lines.slice(0,1))
  await paragraphs.first().evaluate(p=>window.firstParagraph=p)
  await publish(lines.join('\n\n'))
  assert.deepEqual(await paragraphs.allTextContents(),lines)
  assert.ok(await paragraphs.first().evaluate(p=>p===window.firstParagraph))
  await tab.click('#p1')
  assert.equal(await right.locator('[data-preview]').count(),0)
  await tab.click('#p2')
  await publish(lines.join('\n').repeat(20))
  await left.locator('.scroll').evaluate(s=>s.scrollTop=(s.scrollHeight-s.clientHeight)/2)
  await settle()
  await publish(lines.join('\n'),{complete:true})
  await check(0)
  await readonly('complete')
  assert.deepEqual(await right.locator('.tr-block').allTextContents(),lines)

  const positions=await tab.locator('.pane .scroll').evaluateAll(ns=>ns.map(n=>n.scrollTop/(n.scrollHeight-n.clientHeight)))
  near(positions,[.5,.5],.01,'reading position after fit')
  await publish(lines[0])
  await right.getByText('텍스트',{exact:true}).click()
  await publish(lines.join('\n'),{complete:true})
  await readonly('complete')
  assert.equal(await right.locator('.sheet').getAttribute('data-format'),'text')
  await publish('늦게 도착한 미리보기',{saved:true})
  assert.equal(await right.locator('[data-preview]').count(),0)
  assert.equal(await right.locator('.marks-layer').count(),1)
  assert.equal(await right.locator('[aria-label="이 쪽 텍스트 복사"]').count(),1)
  await right.getByText('원본 양식',{exact:true}).click()
  assert.deepEqual(await right.locator('.tr-block').allTextContents(),lines)
  for(const [n,turn] of [[4,90],[5,270]]){
    await tab.click('#p'+n)
    const cell=right.locator('[data-sideways="'+turn+'"] .tr-block').filter({hasText:'설계 단계'})
    await cell.waitFor()
    for(let a=0;a<turn;a+=90)await rotate(right)
    const box=await cell.boundingBox()
    assert.ok(box.width>box.height)
    assert.equal(await right.locator('[data-sideways] .tr-block').count(),6)
  }  assert.deepEqual([...failures,...await tab.evaluate(()=>window.errors)],[])
  console.log('PASS: both panes, turns, zoom, tables, marks, OCR, PNG pixels, overlap recovery, paragraph previews and page fit')
}finally{
  await browser.close()
}
