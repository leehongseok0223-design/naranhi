// From frontend/ with Playwright Core and Chrome installed:
// node tests/readAloud.browser.mjs [optional-screenshot-directory]
// The real reader controls, ranges, highlights, voice buffer and audio element
// run together. A local silent WAV substitutes for the native speech service.
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {mkdir,readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {build} from 'esbuild'
const {chromium}=createRequire(import.meta.url)('playwright-core')
const out=process.argv[2]
if(out)await mkdir(out,{recursive:true})
const pdf=[
  {original:['Reading Time and Recall','Students read a short text.','They recalled the main ideas.'],
   translated:['읽기 시간과 회상 능력','학생들은 짧은 글을 읽었습니다.','글의 중심 내용을 떠올렸습니다.']},
  {original:['Results','Everyone finished the task.'],
   translated:['연구 결과','모두 과제를 마쳤습니다.']}
]
const acrossPages=[
  {original:['The class met on Monday.','The pupils learned'],
   translated:['월요일에 수업이 있었다.','학생들이 함께']},
  {original:['from each other (Smith et al., 2017; Kim, 2014).','They made a poster.'],
   translated:['서로에게 배웠다 (Smith et al., 2017; Kim, 2014).','학생들은 포스터를 만들었다.']}
]
const journalHeader='Intern. J. Comput.-Support. Collab. Learn (2023) 18:67–100'
const translatedHeader='국제 컴퓨터 지원 협력학습 저널 (2023) 18:67–100'
const doi='https://doi.org/10.1234/example-2020-xyz'
const byline='Míra Exemplár¹ iD · Zoë Modèle² · Étienne Fictif³ · Léa Síntesis⁴'
const journal=[
  {original:[journalHeader,doi,'Practice and Recall',byline,
    'Received: 17 June 2022 / Accepted: 19 February 2023 / Published online: 27 March 2023',
    '© The Author(s) 2023','Short practice improved recall.','* Mira Example','mira@example.org',
    'Extended author information available on the last page of the article','Springer','1 3'],
   translated:[translatedHeader,doi,'연습과 회상',byline,
    'Received: 17 June 2022 / Accepted: 19 February 2023 / 온라인 출판일: 2023년 3월 27일',
    '© 저자 2023','짧게 연습하자 더 잘 기억했습니다.','* 예시 미라','mira@example.org',
    '자세한 저자 정보는 논문 마지막 쪽에 수록되어 있음','스프링거','1 3']},
  {original:[journalHeader,'We compared both groups.','1 3'],
   translated:[translatedHeader,'두 집단을 비교했습니다.','1 3']}
]
const txt=[['첫 문장입니다. 여기서부터 다시 읽습니다.','A new paragraph.'],['다음 쪽입니다.']]
const labels=['i) Design; ii) results; and iii) evidence from (RESPE).','RQ1) 학생들이 (RESPE)를 사용했는가?']
const longSentence=['Students compared their notes after reading a short passage about memory',
  'and then explained how they had selected the details that mattered most',
  'while the teacher recorded each response and encouraged the students to',
  'return to the text whenever the meaning of a statement remained unclear',
  'before they wrote a final summary in their own words and checked it',
  'against the original passage to ensure that nothing important was missing.'].join(' ')
const afterLong='The class finished the task.'
const ui=await build({stdin:{contents:`
  import {createRoot} from 'react-dom/client'
  import {useState} from 'react'
  import './src/styles.css'
  import './src/Translation.css'
  import TextViewer from './src/TextViewer'
  import ReadAloud,{ReadButton} from './src/ReadAloud'
  const isJournal=location.search==='?journal'
  const late=location.search==='?late',long=location.search==='?long'
  const reflow=location.search==='?reflow'
  const across=location.search==='?across'||reflow
  const pdf=across?${JSON.stringify(acrossPages)}:isJournal?${JSON.stringify(journal)}:${JSON.stringify(pdf)}
  const labels=location.search==='?labels'
  const txt=long?${JSON.stringify([[longSentence,afterLong],txt[1]])}:labels?${JSON.stringify([labels,txt[1]])}:${JSON.stringify(txt)}
  const isText=location.search==='?text'||long||labels
  const selected=location.search==='?selected'
  function Frame({side,page,current,turn}){
    const source=side==='original'
    const words=late&&page===1?(source?['Students read a','short text.','They finished.']:['학생들이 읽었습니다.']):pdf[page-1][side]
    const rows=page===1?[4,7,16,22,26,30,44,77,81,85,95,95]:[4,16,95]
    function style(i){
      if(across)return {position:'absolute',left:'8%',top:(page===1&&i===1?'84%':(10+i*10)+'%'),fontSize:'2.7cqw',lineHeight:1.35}
      if(late)return {position:'absolute',left:'8%',top:100+24*i,fontSize:17,lineHeight:'24px'}
      const title=isJournal?page===1&&i===2:i===0
      const small=isJournal&&i!==(page===1?6:1)
      const left=isJournal&&words[i]==='1 3'?'89%':'8%'
      return {position:'absolute',left,top:(isJournal?rows[i]:11+11*i)+'%',lineHeight:1.35,
        fontSize:title?'4.6cqw':small?'1.65cqw':'3.7cqw',fontWeight:title?700:400}
    }
    return <div className="page-frame" data-page={page} data-current={page===current}
        onPointerDownCapture={page===current?undefined:()=>turn(page)}>
        <div className="sheet" data-read-side={side} data-format="layout" style={{aspectRatio:'3 / 4'}}>
          {reflow?<article className="reading doc-reading">
            {page===1&&!source&&<p className="doc-body">추가 설명입니다.</p>}
            {words.map((s,i)=><p key={i} className="doc-body">{s}</p>)}
          </article>:source?<><div className="scan" aria-hidden="true" style={{fontFamily:'Times New Roman,serif'}}>
            {words.map((s,i)=><span key={i} style={style(i)}>{s}</span>)}</div>
            <div className="text-layer">{words.map((s,i)=>
              <span key={i} style={style(i)} data-pdf-run={i}>{s}</span>)}</div></>:
            <article className="tr-page">{words.map((s,i)=>
              <p key={i} style={style(i)} className="tr-block" data-runs={i}>{s}</p>)}</article>}
        </div>
      </div>
  }
  function Pane({side,page,turn}){
    return <section className="pane">
      <div className="tools"><strong>{side==='original'?'원문':'한국어 번역'}</strong><small>{page} / 2쪽</small></div>
      <div className="scroll">{(across?[1,2]:[page]).map(n=>
        <Frame key={n} page={n} current={page} side={side} turn={turn}/>)}</div>
    </section>
  }
  function Reader(){
    const [open,setOpen]=useState(false)
    const [page,setPage]=useState(selected?2:1)
    const [mode,setMode]=useState(isText?'text':selected?'original':'both')
    const [from,setFrom]=useState(location.search==='?from'?{mode:'both',page:1,index:3}:undefined)
    const turn=async n=>{window.turns.push(n);setPage(n);return true}
    if(location.search==='?txt-across'){
      const sections=['The class discussed two ques-','tions together (Had\\u0002\\nwin & Oshige, 2011).'].map(body=>({body}))
      return <div className="app"><main><div className="workspace">
        <TextViewer file={{name:'연속.txt',sections}} pdfPage={0} pdfPages={0} turnPDF={()=>{}} close={()=>{}}/>
      </div></main></div>
    }
    if(location.search==='?refs'){
      const sections=[
        '본문을 읽습니다 (홍길동, 2020). 결과는 81.5점입니다 [2–4].',
        'References\\nLee, J. (2019). Never read this.',
        'Kim, K. (2005). Skip this too.',
        '부록 A\\n참여자는 30명입니다 (n = 30).',
        '참 고 문 헌\\n홍길동. 학술지 논문.'
      ].map(body=>({body}))
      return <div className="app"><main><div className="workspace">
        <TextViewer file={{name:'검사.txt',sections}} pdfPage={0} pdfPages={0} turnPDF={()=>{}} close={()=>{}}/>
      </div></main></div>
    }
    if(location.search==='?linked'){
      const file={name:'논문.txt',sections:pdf.map((item,i)=>({pdfPage:i+1,body:item.translated.join('\\n\\n')}))}
      return <div className="app"><main><div className="workspace">
        <TextViewer file={file} pdfPage={page} pdfPages={2} turnPDF={turn} close={()=>{}}
          pdf={<div className="pages"><Pane side="original" page={page}/></div>}/>
      </div></main></div>
    }
    return <div className="app"><main><div className="workspace">
      {isText?<div className="scroll ra-text-scroll"><article className="ra-text-page" key={page}>
        {txt[page-1].map((s,i)=><p key={i}>{s}</p>)}</article></div>:
        <div className="pages">{mode!=='translated'&&<Pane side="original" page={page} turn={turn}/>}
          {mode!=='original'&&<Pane side="translated" page={page} turn={turn}/>}</div>}
      {open&&<ReadAloud from={from} page={page} pages={2} mode={mode} translated={!isText} source={isText?'auto':'en'}
        target="ko" turn={turn} changeMode={setMode} close={()=>setOpen(false)}/>}
      <footer><div className="status">{isText?'메모.txt':'Reading Time and Recall.pdf'}</div>
        {from&&<button onClick={()=>setFrom({...from,index:2})}>선택한 원문부터 읽기</button>}
        <div className="status end"><ReadButton active={open} onClick={()=>setOpen(!open)}/></div></footer>
    </div></main></div>
  }
  createRoot(document.querySelector('#root')).render(<Reader/>)
`,loader:'tsx',resolveDir:process.cwd()},bundle:true,write:false,jsx:'automatic',outfile:'app.js'})
const html=(await readFile('index.html','utf8')).replace('/src/main.tsx','/app.js')
  .replace('</head>','<link rel="stylesheet" href="/app.css"></head>')
// Four seconds of 8 kHz mono 8-bit silence. Vary the first sample to
// distinguish played URLs from buffered and cancelled requests.
const wav=Buffer.alloc(44+32000,128)
wav.write('RIFF',0);wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8)
wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22)
wav.writeUInt32LE(8000,24);wav.writeUInt32LE(8000,28);wav.writeUInt16LE(1,32);wav.writeUInt16LE(8,34)
wav.write('data',36);wav.writeUInt32LE(wav.length-44,40)
const browser=await chromium.launch({channel:'chrome',args:['--mute-audio']})
try{
  const page=await browser.newPage({viewport:{width:1100,height:760}})
  page.setDefaultTimeout(5000)
  const errors=[]
  page.on('pageerror',e=>errors.push(String(e)))
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
  await page.route('**/*',route=>{
    const url=new URL(route.request().url())
    if(url.origin!=='http://localhost'){errors.push('Unexpected URL '+url.href);return route.abort()}
    if(url.pathname==='/brand.png')return route.fulfill({path:'public/brand.png'})
    const asset=ui.outputFiles.find(f=>url.pathname!=='/'&&f.path.endsWith(url.pathname))
    return route.fulfill(asset?{body:asset.text,contentType:asset.path.endsWith('.css')?'text/css':'application/javascript'}
      :{body:html,contentType:'text/html'})
  })
  await page.addInitScript(base64=>{
    localStorage.clear()
    window.turns=[];window.clips=new Map();window.played=[];window.stops=0
    const binary=atob(base64)
    window.go={main:{App:{
      AudiobookStatus:async()=>({ready:true,private:true,hasModel:true,message:''}),
      ReadAloud:async(text,voice,lang)=>{
        const sample=String.fromCharCode(128+window.clips.size)
        const url='data:audio/wav;base64,'+btoa(binary.slice(0,44)+sample+binary.slice(45))
        window.clips.set(url,{text,voice,lang})
        if(voice===window.hold)await new Promise(resolve=>{window.release=resolve})
        return url
      },
      StopReadAloud:async()=>{window.stops++}
    }}}
    document.addEventListener('playing',e=>{
      if(e.target instanceof HTMLAudioElement)window.played.push(window.clips.get(e.target.src))
    },true)
    window.ended=[]
    document.addEventListener('ended',e=>{
      if(e.target instanceof HTMLAudioElement)window.ended.push(window.clips.get(e.target.src).text)
    },true)
  },wav.toString('base64'))
  const button=name=>page.getByRole('button',{name,exact:true})
  const click=name=>button(name).click()
  const select=(name,value)=>page.getByRole('combobox',{name,exact:true}).selectOption(value)
  const choose=value=>select('낭독할 본문',value)
  const playing=async(text,lang,voice='F1',caption=text)=>{
    await page.waitForFunction(({text,lang,voice,caption})=>{
      const el=document.querySelector('.ra-bar audio')
      const clip=window.clips.get(el?.src)
      return el&&!el.paused&&el.currentTime>0&&clip?.text===text&&clip.lang===lang&&clip.voice===voice
        &&document.querySelector('.ra-caption')?.textContent===caption
    },{text,lang,voice,caption})
  }
  async function highlight(selector,expected){
    const marks=page.locator(selector+' > .ra-highlight')
    await marks.first().waitFor()
    assert.equal(await marks.count(),await page.locator('.ra-highlight').count())
    assert.ok(await marks.first().evaluate((m,text)=>{
      const body=m.parentElement.querySelector('.text-layer,.tr-page')||m.parentElement
      const walk=document.createTreeWalker(body,NodeFilter.SHOW_TEXT)
      while(walk.nextNode()){
        const n=walk.currentNode,start=n.data.indexOf(text)
        if(start===-1)continue
        const range=document.createRange()
        range.setStart(n,start);range.setEnd(n,start+text.length)
        const expected=range.getClientRects()[0],actual=m.getBoundingClientRect()
        return actual.width>0&&actual.height>0&&['left','top','right','bottom'].every(k=>Math.abs(expected[k]-actual[k])<2)
      }
      return false
    },expected),'highlight covers the spoken words only')
  }
  async function shot(kind,width){
    await page.setViewportSize({width,height:width===500?560:760})
    const root=page.locator('.workspace')
    if(out)await root.screenshot({path:join(out,'read-aloud-'+kind+'-'+width+'.png')})
    assert.ok(await root.evaluate(el=>{
      const bar=el.querySelector('.ra-bar')
      return bar.scrollWidth<=bar.clientWidth+1&&bar.getBoundingClientRect().right<=el.getBoundingClientRect().right+1
    }),'controls fit '+width+'px')
  }
  const finishClip=()=>page.locator('.ra-bar audio').evaluate(el=>{el.currentTime=el.duration-.06})
  async function closed(){
    await page.evaluate(()=>{window.lastAudio=document.querySelector('.ra-bar audio')})
    await click('읽어주기 종료')
    await page.waitForFunction(()=>window.stops>0&&!document.querySelector('.ra-bar,.ra-highlight'))
    assert.ok(await page.evaluate(()=>window.lastAudio.paused&&!window.lastAudio.getAttribute('src')))
  }
  async function silent(){
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
    assert.deepEqual(await page.evaluate(()=>[window.clips.size,window.played.length,document.querySelectorAll('.ra-highlight').length]),
      [0,0,0],'no synthesis, playback or highlights before choosing a language')
  }
  async function picker(linked=false){
    const bar=page.locator('.ra-bar.ra-picker')
    const choices=linked?['PDF 원문만','TXT 본문만','PDF → TXT']:['영어 원문만','한국어 번역만','영어 → 한국어']
    for(const name of [...choices,'닫기'])await bar.getByRole('button',{name,exact:true}).waitFor()
    await silent()
  }

  // Expand the audio alone. The caption and the highlight keep the print.
  await page.goto('http://localhost/?labels')
  await click('읽어주기')
  await playing('First, Design; second, results; and third, evidence from (R E S P E).','en','F1',labels[0])
  await highlight('.ra-text-page',labels[0])
  await finishClip()
  await playing('첫 번째 연구 질문, 학생들이 (알 이 에스 피 이)를 사용했는가?','ko','F1',labels[1])
  await highlight('.ra-text-page',labels[1])
  await closed()

  // A newly loaded translation must not split the English sentence in flight.
  await page.goto('http://localhost/?late')
  await click('읽어주기')
  await click('영어 원문만')
  await playing('Students read a short text.','en')
  await page.evaluate(async()=>{
    const audio=document.querySelector('audio')
    window.interrupted=false
    audio.addEventListener('pause',()=>{window.interrupted=true},{once:true})
    const block=document.querySelector('.tr-block'),late=block.cloneNode()
    late.dataset.runs='1'
    late.textContent='짧은 글입니다.'
    block.after(late)
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
  })
  assert.equal(await page.evaluate(()=>window.interrupted),false)
  await playing('Students read a short text.','en')
  await finishClip()
  await playing('They finished.','en')
  await closed()

  // Split translation blocks must not cut a source sentence in alternating mode.
  await page.goto('http://localhost/?late')
  await click('읽어주기')
  await click('영어 → 한국어')
  await playing('Students read a short text.','en')
  await page.evaluate(()=>{
    const block=document.querySelector('.tr-block'),second=block.cloneNode()
    second.dataset.runs='1'
    second.textContent='짧은 글이었다.'
    block.after(second)
  })
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  await playing('Students read a short text.','en')
  await finishClip()
  await playing('학생들이 읽었습니다.','ko')
  await closed()

  // Continuous view keeps both pages mounted. Finish a sentence in each
  // selected language before turning, then skip just its continuation.
  const acrossOrder=[
    [1,'en',acrossPages[0].original[0]],[1,'ko',acrossPages[0].translated[0]],
    [1,'en','The pupils learned from each other.'],[1,'ko','학생들이 함께 서로에게 배웠다.'],
    [2,'en',acrossPages[1].original[1]],[2,'ko',acrossPages[1].translated[1]]
  ]
  for(const [choice,language] of [['영어 → 한국어','both'],['영어 원문만','en'],['한국어 번역만','ko']]){
    await page.goto('http://localhost/?across')
    await click('읽어주기')
    await click(choice)
    const order=acrossOrder.filter(([,lang])=>language==='both'||lang===language)
    for(const [index,[number,lang,text]] of order.entries()){
      await page.waitForFunction(i=>{
        const audio=document.querySelector('audio')
        return window.ended.length===i&&audio&&!audio.paused&&audio.currentTime>0
      },index)
      assert.deepEqual(await page.evaluate(()=>{
        const clip=window.clips.get(document.querySelector('audio').src)
        return [clip.lang,clip.text,document.querySelector('.ra-caption').textContent]
      }),[lang,text,text],choice+' on page '+number)
      assert.deepEqual(await page.evaluate(()=>window.turns),number===1?[]:[2])
      assert.equal(await page.locator('[data-page="'+number+'"][data-current="true"]').count(),2)
      await finishClip()
    }
    await button('처음부터 다시 듣기').waitFor()
    assert.deepEqual(await page.evaluate(()=>window.ended),order.map(([, ,text])=>text))

    // A direct click after restarting must still be able to read the
    // standalone opening of page two, independent of the previous skip.
    await click('처음부터 다시 듣기')
    await playing(order[0][2],order[0][1])
    const korean=language==='ko'
    const fragment=korean?'서로에게 배웠다.':'from each other.'
    const selector=korean?'[data-runs="0"]':'[data-pdf-run="0"]'
    await page.locator('[data-page="2"] '+selector).click({position:{x:10,y:7}})
    await playing(fragment,korean?'ko':'en')
    assert.deepEqual(await page.evaluate(()=>window.turns),[2,1,2])
    await closed()
  }

  // The translation has an extra sentence and no run ids in text view.
  await page.goto('http://localhost/?reflow')
  await click('읽어주기')
  await click('영어 → 한국어')
  for(const [,lang,text] of [acrossOrder[0],[1,'ko','추가 설명입니다.'],...acrossOrder.slice(1)]){
    await playing(text,lang)
    await finishClip()
  }
  await button('처음부터 다시 듣기').waitFor()
  await closed()

  // When the continuation occupies all of the last page, finish once.
  await page.goto('http://localhost/?txt-across')
  await click('처음부터 읽기')
  await playing('The class discussed two questions together.','en')
  await finishClip()
  await button('처음부터 다시 듣기').waitFor()
  assert.deepEqual(await page.evaluate(()=>window.ended),['The class discussed two questions together.'])
  await closed()

  // A long sentence keeps one visible caption and position until the last
  // native clip ends. Track ended events, since prefetch can run ahead.
  await page.goto('http://localhost/?long')
  await click('읽어주기')
  const currentPart=async previous=>{
    await page.waitForFunction(previous=>{
      const el=document.querySelector('audio')
      return el&&!el.paused&&el.currentTime>.1&&window.clips.get(el.src)?.text!==previous
    },previous)
    return page.evaluate(()=>window.clips.get(document.querySelector('audio').src).text)
  }
  const parts=[]
  let part=await currentPart('')
  while(part!==afterLong){
    assert.ok(part.length>0&&part.length<=280&&parts.length<10)
    assert.equal(await page.locator('.ra-caption').textContent(),longSentence)
    assert.match(await page.locator('.ra-position').textContent(),/1 \/ 2문장/)
    assert.deepEqual(await page.evaluate(()=>window.ended),parts)
    if(parts.length===1){
      await click('일시 정지')
      const pausedAt=await page.locator('audio').evaluate(el=>el.currentTime)
      await click('이어서 듣기')
      assert.equal(await currentPart(''),part)
      assert.ok(await page.locator('audio').evaluate(el=>el.currentTime)>=pausedAt)
    }
    parts.push(part)
    await finishClip()
    part=await currentPart(part)
  }
  assert.ok(parts.length>1)
  assert.equal(parts.join(' '),longSentence)
  assert.deepEqual(await page.evaluate(()=>window.ended),parts)
  await playing(afterLong,'en')
  await click('이전 문장')
  assert.equal(await currentPart(afterLong),parts[0])
  await finishClip()
  assert.equal(await currentPart(parts[0]),parts[1])
  await click('다음 문장')
  await playing(afterLong,'en')
  await closed()

  // Opening the bar on an already selected page starts there. Switching
  // the language also swaps the visible pane in single-pane view.
  await page.goto('http://localhost/?selected')
  await click('읽어주기')
  await playing(pdf[1].original[0],'en')
  await choose('translated')
  await playing(pdf[1].translated[0],'ko')
  assert.deepEqual(await page.evaluate(()=>window.turns),[])
  await closed()

  const {original:en,translated:ko}=pdf[0]
  await page.goto('http://localhost/')
  await click('읽어주기')
  await picker()
  await shot('picker',500)
  assert.ok(await page.locator('.ra-picker').evaluate(bar=>{
    const rect=bar.getBoundingClientRect()
    return [...bar.querySelectorAll('button')].every(button=>{
      const r=button.getBoundingClientRect()
      return r.left>=rect.left-1&&r.right<=rect.right+1&&r.top>=rect.top-1&&r.bottom<=rect.bottom+1
        &&button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
    })
  }),'all language choices and close are reachable at 500px')
  await page.keyboard.press('Escape')
  await page.locator('.ra-bar').waitFor({state:'detached'})
  await silent()
  await click('읽어주기')
  await picker()
  await click('닫기')
  await page.locator('.ra-bar').waitFor({state:'detached'})
  await silent()
  await page.setViewportSize({width:1100,height:760})

  // A fresh session must honor the first choice, including prefetched clips.
  for(const [choice,lang,side,lines] of [['한국어 번역만','ko','translated',ko],['영어 원문만','en','original',en]]){
    await page.goto('http://localhost/')
    await click('읽어주기')
    await picker()
    await click(choice)
    await playing(lines[0],lang)
    await highlight('[data-read-side="'+side+'"]',lines[0])
    await finishClip()
    await playing(lines[1],lang)
    assert.ok(await page.evaluate(lang=>Array.from(window.clips.values()).every(clip=>clip.lang===lang),lang))
    await closed()
  }

  await page.goto('http://localhost/')
  await click('읽어주기')
  await picker()
  await click('영어 → 한국어')
  await playing(en[0],'en')
  await finishClip()
  await playing(ko[0],'ko')
  await choose('translated')
  await playing(ko[0],'ko')
  await highlight('[data-read-side="translated"]',ko[0])
  await click('일시 정지')
  await click('다음 문장')
  assert.equal(await page.locator('.ra-caption').textContent(),ko[1])
  assert.ok(await page.locator('audio').evaluate(el=>el.paused))
  await click('이전 문장')
  await click('이어서 듣기')
  await playing(ko[0],'ko')
  await choose('original')
  await playing(en[0],'en')
  await page.locator('[data-pdf-run="2"]').click()
  await playing(en[2],'en')
  await highlight('[data-read-side="original"]',en[2])
  await page.locator('.tr-block[data-runs="1"]').click()
  await playing(ko[1],'ko')
  await choose('both')
  await playing(en[0],'en')
  await finishClip()
  await playing(ko[0],'ko')
  await finishClip()
  await playing(en[1],'en')
  await click('일시 정지')
  await shot('pdf',1100)
  await shot('pdf',500)
  await page.setViewportSize({width:1100,height:760})
  await click('이어서 듣기')
  await playing(en[1],'en')
  for(const [text,lang] of [[ko[1],'ko'],[en[2],'en'],[ko[2],'ko'],[pdf[1].original[0],'en']]){
    await finishClip()
    await playing(text,lang)
  }
  assert.deepEqual(await page.evaluate(()=>window.turns),[2])
  await click('이전 문장')
  await playing(ko[2],'ko')
  assert.deepEqual(await page.evaluate(()=>window.turns),[2,1])

  // Return a superseded request after the newer voice has already started.
  await page.evaluate(()=>{window.hold='M2'})
  await select('낭독 목소리','M2')
  await page.waitForFunction(()=>!!window.release)
  await select('낭독 목소리','M3')
  await playing(ko[2],'ko','M3')
  await page.evaluate(()=>{window.release();window.release=null})
  await select('낭독 속도','1.5')
  await page.waitForFunction(()=>document.querySelector('audio').playbackRate===1.5)
  await playing(ko[2],'ko','M3')
  assert.ok(await page.evaluate(()=>window.played.some(c=>c.voice==='M3')&&window.played.every(c=>c.voice!=='M2')))
  await closed()

  await page.goto('http://localhost/?text')
  await click('읽어주기')
  await playing('첫 문장입니다.','ko')
  assert.equal(await page.getByLabel('낭독할 본문').count(),0)
  const point=await page.locator('.ra-text-page p').first().evaluate(p=>{
    const range=document.createRange()
    range.setStart(p.firstChild,p.textContent.indexOf('여기서'))
    range.setEnd(p.firstChild,p.textContent.indexOf('다시'))
    const r=range.getClientRects()[0]
    return {x:r.left+r.width/2,y:r.top+r.height/2}
  })
  await page.mouse.click(point.x,point.y)
  await playing('여기서부터 다시 읽습니다.','ko')
  await highlight('.ra-text-page','여기서부터 다시 읽습니다.')
  await click('일시 정지')
  await shot('txt',1100)
  await shot('txt',500)
  await click('이어서 듣기')
  await playing('여기서부터 다시 읽습니다.','ko')
  await finishClip()
  await playing('A new paragraph.','en')
  await finishClip()
  await playing(txt[1][0],'ko')
  await finishClip()
  await click('처음부터 다시 듣기')
  await playing('첫 문장입니다.','ko')
  await page.evaluate(()=>{window.hold='F4'})
  await select('낭독 목소리','F4')
  await page.waitForFunction(()=>!!window.release)
  await closed()
  await page.evaluate(async()=>{window.release();await new Promise(requestAnimationFrame)})
  assert.ok(await page.evaluate(()=>window.lastAudio.paused&&!window.lastAudio.getAttribute('src')))
  await page.goto('http://localhost/?linked')
  await click('처음부터 읽기')
  await picker(true)
  await click('TXT 본문만')
  await playing(ko[0],'ko')
  await highlight('.ra-text-page',ko[0])
  assert.ok(await page.evaluate(()=>Array.from(window.clips.values()).every(clip=>clip.lang==='ko')))
  await choose('both')
  await playing(en[0],'en')
  await finishClip()
  await playing(ko[0],'ko')
  await highlight('.ra-text-page',ko[0])
  await click('텍스트 다음 쪽')
  await playing(pdf[1].original[0],'en')
  assert.deepEqual(await page.evaluate(()=>window.turns),[2])
  await finishClip()
  await playing(pdf[1].translated[0],'ko')
  await closed()

  // The initial selection skips the earlier clips. A new selection on the
  // same page seeks the mounted player and alternating playback continues.
  await page.goto('http://localhost/?from')
  await click('읽어주기')
  await picker()
  await click('영어 → 한국어')
  await playing(ko[1],'ko')
  await highlight('[data-read-side="translated"]',ko[1])
  assert.equal(await page.evaluate(()=>window.played[0].text),ko[1])
  await click('선택한 원문부터 읽기')
  await playing(en[1],'en')
  await highlight('[data-read-side="original"]',en[1])
  await finishClip()
  await playing(ko[1],'ko')
  assert.deepEqual(await page.evaluate(()=>window.turns),[])
  await closed()
  // Starting on another page must not speak that page first. Reference
  // pages are skipped before the next section, and never reach synthesis.
  await page.goto('http://localhost/?refs')
  await click('텍스트 다음 쪽')
  await click('처음부터 읽기')
  await playing('본문을 읽습니다.','ko')
  await finishClip()
  await playing('결과는 81.5점입니다.','ko')
  await finishClip()
  await playing('부록 A','ko')
  await finishClip()
  await playing('참여자는 30명입니다 (n = 30).','ko')
  await finishClip()
  await button('처음부터 다시 듣기').waitFor()
  assert.deepEqual(await page.evaluate(()=>Array.from(window.clips.values(),clip=>clip.text)),
    ['본문을 읽습니다.','결과는 81.5점입니다.','부록 A','참여자는 30명입니다 (n = 30).'])
  await click('처음부터 다시 듣기')
  await playing('본문을 읽습니다.','ko')
  await closed()

  // Journal details are visible in both panes, but must never reach the
  // speech engine, including prefetched clips and the next page's header.
  await page.setViewportSize({width:1100,height:760})
  await page.goto('http://localhost/?journal')
  await click('읽어주기')
  await picker()
  await click('영어 → 한국어')
  const article=[
    ['Practice and Recall','en'],['연습과 회상','ko'],
    ['Short practice improved recall.','en'],['짧게 연습하자 더 잘 기억했습니다.','ko'],
    ['We compared both groups.','en'],['두 집단을 비교했습니다.','ko']
  ]
  const requests=()=>page.evaluate(()=>Array.from(window.clips.values(),c=>[c.text,c.lang]))
  for(const [index,[text,lang]] of article.entries()){
    await page.waitForFunction(n=>window.clips.size>n,index)
    assert.deepEqual((await requests())[index],[text,lang])
    await playing(text,lang)
    await highlight(lang==='en'?'[data-read-side="original"]':'[data-read-side="translated"]',text)
    await finishClip()
  }
  await button('처음부터 다시 듣기').waitFor()
  assert.deepEqual(await requests(),article)
  assert.deepEqual(await page.evaluate(()=>window.turns),[2])
  await closed()
  assert.deepEqual(errors,[])
  console.log('Passed PDF and TXT read-aloud: language picker, cancellation, alternating clips, click, pause, navigation, highlights, auto page, replay, stale voice, close, layouts and journal metadata')
}finally{await browser.close()}
