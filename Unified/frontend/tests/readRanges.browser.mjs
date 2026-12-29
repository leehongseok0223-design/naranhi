// From frontend/: NODE_PATH=<directory containing playwright-core> node tests/readRanges.browser.mjs
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {build} from 'esbuild'

const {chromium}=createRequire(import.meta.url)('playwright-core')
const api=await build({entryPoints:['src/readRanges.ts'],format:'iife',globalName:'reader',bundle:true,write:false})
const browser=await chromium.launch({channel:'chrome'})
try{
  const page=await browser.newPage({viewport:{width:900,height:740}})
  await page.setContent(`<style>
    body {margin:14px;font:16px/1.5 sans-serif}
    .sheet{position:relative; width:410px; min-height:300px}
    .sheet.paper{width:439.37px;height:666.14px}
    .paper .tr-block{position:absolute;margin:0;left:47.39px;width:345px;line-height:1.25}
    .ra-text-page{width:210px}
    .text-layer{color:transparent}
    .text-layer>span,.scan-cell{position:absolute;white-space:pre;font:16px/1 monospace;transform-origin:left top}
    .table-flow,.too-wide>.located{display:none}
    .too-wide>.table-flow{display:block}
    .flow-source:not([hidden]){display:contents}
  </style><main></main>`)
  await page.addScriptTag({content:api.outputFiles[0].text})
  const read=(html,kind='sheet')=>page.evaluate(({html,kind})=>{
    const doc=document.querySelector('main')
    doc.className=kind
    doc.innerHTML=html
    const sel=getSelection()
    sel.selectAllChildren(doc)
    const before=sel.toString()
    const passages=reader.readRanges(doc)
    if(before!==sel.toString()||!sel.containsNode(doc.firstChild,true))throw Error('Selection changed')
    window.passages=passages
    return passages.map(p=>p.text)
  },{html,kind})
  const ranges=()=>page.evaluate(()=>window.passages.map(p=>p.range.toString()))
  const verifyClicks=()=>page.evaluate(()=>{
    const errors=[]
    window.passages.forEach(({range},i)=>{
      for(const r of range.getClientRects()){
        if(!r.width||!r.height)continue
        const actual=reader.passageAt(window.passages,r.left+r.width/2,r.top+r.height/2)
        if(actual!==i)errors.push({i,actual})
      }
    })
    return errors
  })

  const txt='<p>   첫 문장입니다.같은 문단에서 <b>두 번째</b> 문장은 다음 줄까지 길게 이어집니다! “끝.”</p><p>01234</p>'
  const expected=['첫 문장입니다.','같은 문단에서 두 번째 문장은 다음 줄까지 길게 이어집니다!','“끝.”','01234']
  assert.deepEqual(await read(txt,'ra-text-page'),expected)
  assert.deepEqual(await ranges(),expected)
  assert.deepEqual(await verifyClicks(),[])
  assert.equal(await page.evaluate(()=>reader.passageAt(window.passages,875,42)),-1)

  assert.deepEqual(await read(`<img class="scan"><div class="text-layer">
    <span style="top:10px;left:5px">Dr. Kim studied inter-</span>
    <span style="top:30px;left:5px">ventions. Results for</span>
    <span style="top:50px;left:5px">3.2 years. Done.</span>
    <span style="top:120px;left:5px">42</span>
    </div><div class="marks-layer">overlay</div><div class="region-layer">ignore</div>`),
    ['Dr. Kim studied interventions.','Results for 3.2 years.','Done.','42'])
  assert.deepEqual(await verifyClicks(),[])
  assert.equal(await page.evaluate(()=>reader.passageAt(window.passages,185,52)),1)
  await page.evaluate(()=>{
    const sheet=document.querySelector('main')
    sheet.dataset.angle='90'
    Object.assign(sheet.style,{transformOrigin:'left top',transform:'translateX(300px) rotate(90deg)'})
    window.passages=reader.readRanges(sheet)
  })
  assert.deepEqual(await verifyClicks(),[])
  await page.evaluate(()=>{
    const sheet=document.querySelector('main')
    sheet.removeAttribute('style')
    delete sheet.dataset.angle
  })
  assert.deepEqual(await read('<p>U.S. students read for 4.2 min. A new sentence.</p><p>Before<button>Ignore</button>After.</p>','ra-text-page'),
    ['U.S. students read for 4.2 min.','A new sentence.','Before','After.'])
  assert.equal(await page.evaluate(()=>{
    const r=document.querySelector('button').getBoundingClientRect()
    return reader.passageAt(window.passages,r.left+r.width/2,r.top+r.height/2)
  }),-1)

  assert.deepEqual(await read(`<article class="tr-page" data-sheet="2">
    <p class="tr-block"><span class="flow-source">A <b>few</b> words. Next one.</span><span hidden data-replacement>ignore</span></p>
    <p class="tr-block"><span class="flow-source" hidden>old</span><span data-replacement>New <em>text.</em></span></p>
    <p style="visibility:hidden">test</p><p hidden>test</p><p aria-hidden="true">test</p><button>copy</button>
    </article>`),['A few words.','Next one.','New text.'])
  assert.deepEqual(await ranges(),['A few words.','Next one.','New text.'])
  assert.deepEqual(await verifyClicks(),[])

  assert.deepEqual(await read(`<article class="reading doc-reading">
    <details><summary>information</summary><p>private</p></details>
    <h1>Title</h1><p>One <em>sentence.</em> Another.</p>
    <div class="text-table"><table><tr><th>Count</th><td>100</td></tr></table></div>
    <p>こんにちは。次です！</p><p>last</p>
    </article>`),['Title','One sentence.','Another.','Count','100','こんにちは。','次です！','last'])
  assert.deepEqual(await verifyClicks(),[])

  const table='<article class="located"><div class="located-cell">score</div><div class="located-cell">23</div></article><div class="table-flow"><article class="tr-page"><p class="tr-block">else</p></article></div>'
  assert.deepEqual(await read('<div class="table-frame">'+table+'</div>'),['score','23'])
  assert.deepEqual(await read('<div class="table-frame too-wide">'+table+'</div>'),['else'])
  assert.deepEqual(await read('<article class="tr-page scan-text"><h2 class="tr-block">notice</h2><p class="tr-block">첫째입니다. 둘째입니다.</p></article>'),['첫째입니다.','둘째입니다.'])
  assert.deepEqual(await read('<article class="tr-page scan-layout"><p class="tr-block scan-cell" style="top:1px">Read this</p><p class="tr-block scan-cell" style="top:22px">carefully.</p></article>'),['Read this carefully.'])
  assert.deepEqual(await read(
    '<div class="text-layer"><span style="top:10px;left:5px">Prior work (Kim, 2022) found this [6].</span>'+
    '<span style="top:30px;left:5px">References</span><span style="top:50px;left:5px">[1] Paper.</span></div>'),
    ['Prior work found this.'])
  // PDFium puts a discretionary hyphen at the end of the surname's first
  // line. The linked year and the following punctuation are separate runs.
  const splitCitation='<div class="text-layer">'+
    '<span data-pdf-run="0" style="top:100px;left:47px;font-size:9.5px">1) Teams sorted the cards (Had\u0002</span>'+
    '<span data-pdf-run="1" style="top:112px;left:47px;font-size:9.5px">win &amp; Oshige,</span>'+
    '<span data-pdf-run="2" style="top:112px;left:127px;font-size:9.5px">2011</span>'+
    '<span data-pdf-run="3" style="top:112px;left:150px;font-size:9.5px">). In this sense, color helped.</span>'+
    '<span data-pdf-run="4" style="top:130px;left:47px;font-size:9.5px">2) They counted the cards (n = 21).</span></div>'
  assert.deepEqual(await read(splitCitation,'sheet paper'),
    ['1) Teams sorted the cards.','In this sense, color helped.','2) They counted the cards (n = 21).'])
  assert.deepEqual(await ranges(),['1) Teams sorted the cards (Had\u0002win & Oshige,2011).',
    'In this sense, color helped.','2) They counted the cards (n = 21).'])
  assert.deepEqual(await verifyClicks(),[])
  const translatedCitation='<article class="tr-page"><p class="tr-block" data-runs="0 1 2 3">'+
    '1) 모둠별로 카드를 나눴다 (Had-\nwin &amp; Oshige, <span>2011</span>). 이런 점에서 색상이 도움이 됐다.</p>'+
    '<p class="tr-block" data-runs="4">2) 카드 수를 확인했다 (n = 21).</p></article>'
  assert.deepEqual(await read(translatedCitation),
    ['1) 모둠별로 카드를 나눴다.','이런 점에서 색상이 도움이 됐다.','2) 카드 수를 확인했다 (n = 21).'])
  assert.deepEqual(await ranges(),['1) 모둠별로 카드를 나눴다 (Had-\nwin & Oshige, 2011).',
    '이런 점에서 색상이 도움이 됐다.','2) 카드 수를 확인했다 (n = 21).'])
  assert.deepEqual(await verifyClicks(),[])
  assert.deepEqual(await read('<article class="tr-page"><p class="tr-block">결과는 3.5점이었다 [12].</p>'+
    '<p class="tr-block">참고문헌</p><p class="tr-block">저자와 논문명.</p></article>'),['결과는 3.5점이었다.'])
  assert.deepEqual(await read('<article class="reading"><p>본문입니다.</p><p class="doc-reference">Lee, J.</p></article>'),['본문입니다.'])
  // At one CSS pixel per PDF point, the footnote number and text are
  // separate runs. Test the translated paragraph without the original pane.
  const originalBody=['1 Study design','Students worked in pairs.','The mean was 3.5 (n = 71).','1 student completed the second task.']
  const translatedBody=['1 연구 설계','학생들이 짝을 지어 작업했다.','평균은 3.5점이었다 (n = 71).','1명이 두 번째 과제를 마쳤다.']
  for(const translated of [false,true]){
    const body=translated?translatedBody:originalBody
    const row=(text,i,top)=>translated
      ? `<p class="tr-block" data-body="true" data-font="9.5" data-runs="${i===1?'1 2':i}" style="top:${top}px;font-size:9.5px">${text}</p>`
      : `<span data-pdf-run="${i}" style="left:47.39px;top:${top}px;font-size:9.5px">${text}</span>`
    const marker=translated?'':'<span data-pdf-run="2" style="left:190.39px;top:203.48px;font-size:5.6px">1</span>'
    const sheet=(extra,reference='')=>`<div class="${translated?'tr-page':'text-layer'}">`+
      row(body[0],0,90)+row(body[1],1,205)+reference+row(body[2],3,398)+row(body[3],4,555.95)+extra+'</div>'
    const last=translated?'마지막 문장도 연구 결과의 일부다.':'The last sentence reports the final result.'
    const final=sheet(row(last,5,611.83))
    assert.deepEqual(await read(final,'sheet paper'),[...body,last])
    assert.deepEqual(await verifyClicks(),[])
    const percent=translated?'1.5%가 무응답이었다.':'1.5% of responses were missing.'
    assert.deepEqual(await read(sheet(row(percent,5,611.83)),'sheet paper'),[...body,percent])
    const note=translated
      ? '<p class="tr-block" data-runs="5 6" data-font="8" style="top:611.83px;font-size:8px">1 프로그램은 예비 조사에만 사용했다.</p>'
      : '<span data-pdf-run="5" style="left:47.39px;top:610.31px;font-size:5.6px">1</span>'+
        '<span data-pdf-run="6" style="left:53.69px;top:611.83px;font-size:8px">The program was used only in the pilot study.</span>'
    assert.deepEqual(await read(sheet(note,marker),'sheet paper'),body)
    assert.deepEqual(await ranges(),body)
    assert.deepEqual(await verifyClicks(),[])
    assert.equal(await page.evaluate(()=>{
      const note=document.querySelector('[data-pdf-run="6"],[data-runs="5 6"]').getBoundingClientRect()
      return reader.passageAt(window.passages,note.left+5,note.top+note.height/2)
    }),-1)
    assert.deepEqual(await read(sheet(note.replace('610.31','620.31').replace('611.83','621.83'),marker),'sheet paper'),body)
  }
  assert.deepEqual(await read('<article class="tr-page"><p class="tr-block">연구에 71명이 참여했다.</p>'+
    '<p class="tr-block" data-read-note="true">1 프로그램은 예비 조사에만 사용했다.</p></article>'),
    ['연구에 71명이 참여했다.'])
  const reflow=(body,tail)=>'<article class="reading doc-reading"><p class="doc-body">'+body+
    '</p><p class="doc-body">'+tail+'</p></article>'
  assert.deepEqual(await read(reflow('They drew diagrams1(Lee, 2010). The score was 3.1.',
    '1 A brief definition of the term.')),['They drew diagrams.','The score was 3.1.'])
  assert.deepEqual(await verifyClicks(),[])
  assert.deepEqual(await read(reflow('흐름도¹를 그렸다.','1 프로그램 설계에 쓰이는 그림.')),['흐름도 를 그렸다.'])
  assert.deepEqual(await read(reflow('The score was 3.1.','1 student left.')),['The score was 3.1.','1 student left.'])
  assert.deepEqual(await read('<div class="text-layer"><span style="top:50px;left:5px">Two ques\u0002</span>'+
    '<span style="top:70px;left:5px">tions: RQ1) What worked?</span>'+
    '<span style="top:90px;left:5px">and RQ2) Who responded?</span></div>'),
    ['Two questions: RQ1) What worked?','and RQ2) Who responded?'])
  assert.deepEqual(await ranges(),['Two ques\u0002tions: RQ1) What worked?','and RQ2) Who responded?'])
  assert.deepEqual(await verifyClicks(),[])
  assert.deepEqual(await read('<article class="reading doc-reading"><div class="doc-info">Title details</div>'+
    '<h2>1 3</h2><h2>Methods</h2><table><tr><td>1 3</td><td>71</td></tr></table>'+
    '<p>i) Design; ii) results; and iii) evidence.</p></article>'),['Methods','1 3','71','i) Design; ii) results; and iii) evidence.'])
  assert.deepEqual(await read('<article class="reading doc-reading"><div class="doc-category">Research Journal</div>'+
    '<h1>How Students Learn</h1><p class="doc-author">Alex Example</p><div class="doc-info">Publication history</div>'+
    '<p>Alex Example evaluated the task.</p><section class="doc-affiliations"><b>Alex Example</b><p>Example University</p></section>'+
    '<footer class="doc-footer">123</footer></article>'),['How Students Learn','Alex Example evaluated the task.'])
  assert.deepEqual(await read('<p>Journal (2023) 18:67–100\nhttps://doi.org/10.1234/test\nPractice and Recall</p>'+
    '<p>Received: 17 June 2022 / Accepted: 19 February 2023\n© The Author(s) 2023\nShort practice improved recall.</p>'+
    '<p>✉ Alex Example</p><p>alex@example.org</p><p>Springer</p>','ra-text-page'),
    ['Practice and Recall','Short practice improved recall.'])
  assert.deepEqual(await ranges(),['Practice and Recall','Short practice improved recall.'])
  assert.deepEqual(await verifyClicks(),[])
  // A translation may combine different original rows. A mixed paragraph
  // must remain available even when one of its source runs was a DOI.
  assert.deepEqual(await page.evaluate(()=>{
    const doc=document.querySelector('main')
    doc.className='sheet'
    doc.innerHTML='<article class="tr-page"><p data-runs="0 1">출판사에서 붙인 번역 문구</p>'+
      '<p data-runs="1 2">실험 본문을 읽습니다.</p></article>'
    return reader.readRanges(doc,undefined,undefined,new Set(['0','1'])).map(p=>p.text)
  }),['실험 본문을 읽습니다.'])
  const long='가'.repeat(279)+'𠮷'+'a'.repeat(820)
  const parts=await read('<p>'+long+'</p>','ra-text-page')
  assert.deepEqual(parts,[long])
  assert.deepEqual(await ranges(),parts)
  assert.deepEqual(await verifyClicks(),[])
  console.log('Read-aloud ranges, filtering, click targets and sentence limits passed')
}finally{await browser.close()}
