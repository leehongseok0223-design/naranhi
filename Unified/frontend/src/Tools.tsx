import Audiobook from './Audiobook'
import {ReadButton} from './ReadAloud'
import {readingTurn,uprightGeometry} from './sideways'
import {collectFigures} from './figure'
import {stripDownloadNotice} from './publisherNotice'
import { useRef, useState } from 'react'
import { Download, FileCheck, RotateCw, X } from 'lucide-react'
import { reader } from './bridge'
import type { Paper } from './bridge'
import { sampleText } from './sample'
import { translatedPDF } from './pdfExport'
import { layout } from './layout'
import { appendContinuation, exportReading, markdownPage, readingDocument } from './reading'
import type { useTranslation } from './Settings'

export function audit(source:string,body:string){
  const extract=(s:string)=>s.replace(/(?<=\d),(?=\d{3}\b)/g,'').match(/[<>=≤≥±]?\s*\d+(?:\.\d+)?%?/g)?.map(x=>x.trim().replace(/\s+/g,''))??[]
  const wanted=extract(source),got=extract(body)
  const missing:string[]=[]
  for(const n of wanted){
    const index=got.indexOf(n)
    if(index<0)missing.push(n)
    else got.splice(index,1)
  }
  const issues:string[]=[]
  if (missing.length)issues.push('원문에만 있음 '+missing.slice(0,10).join(', '))
  if (got.length)issues.push('번역에만 있음 '+got.slice(0,10).join(', '))
  if(source.length>200 && body.length<source.length*.18)issues.push('번역 분량 확인 필요')
  return issues.join(' · ')
}

export default function Tools({paper,tr,jump,report,listening,listen,beginReading}:{
  beginReading:()=>void,
  listening:boolean,listen:(on:boolean)=>void,
  paper:Paper,tr:ReturnType<typeof useTranslation>,jump:(n:number)=>void,report:(e:unknown)=>void
}){
  const dialog=useRef<HTMLDialogElement>(null)
  const [results,setResults]=useState<Array<{number:number,issue:string}>>([])
  const [status,setStatus]=useState('')
  const [current,setCurrent]=useState(false)
  const [working,setWorking]=useState(false)
  const [review,setReview]=useState(false)
  const demo=paper.id==='demo'
  const [legacy,setLegacy]=useState<Record<number,string>>({})
  const [seeOld,old]=useState(false)
  async function process(kind:'pdf'|'txt'|'md'|'audit'){
    if(working)return
    setWorking(true)
    setStatus('저장된 쪽 확인 중')
    try{
      const cache=seeOld?legacy:demo?Object.fromEntries([1,2,3].map(n=>[n,sampleText(n)])) as Record<number,string>:
        await reader.ReadingPages(paper.id,tr.service,tr.options)
      const entries=Object.keys(cache).map(Number).filter(n=>!current||n===paper.page)
        .sort((a,b)=>a-b).map(n=>[n,cache[n]] as [number,string])
      if(!entries.length){setStatus('먼저 번역을 완료해 주세요.');return}
      if(kind==='audit'){
        const list=[]
        for(const [n,body] of entries){
          const src=await reader.PageText(paper.id,n)
          list.push({number:n,issue:src?audit(src,body):'대조할 원문이 없습니다.'})
        }
        setResults(list);setStatus('숫자와 분량을 비교했습니다. 해석은 원문과 대조해 주세요.')
      }else{
        const pages:string[]=[]
        const images:string[]=[]
        let prior:{n:number,doc:ReturnType<typeof readingDocument>,figures?:Map<number,string>}|undefined
        if(kind!=='pdf')for(const [n,t] of entries){
          setStatus('문단 정리 중 '+(pages.length+1)+' / '+entries.length)
          const page=await reader.Preview(paper.id,n).catch(()=>null)
          const doc=page?readingDocument(uprightGeometry(page,readingTurn(page)),t,layout):undefined
          if(kind==='md'&&prior&&prior.n===n-1&&doc?.blocks[0]?.kind==='continuation'){
            appendContinuation(prior.doc,doc)
            pages[pages.length-1]=markdownPage(prior.n,exportReading(prior.doc,true,prior.figures))
          }
          const figures=kind==='md'&&page&&doc?await collectFigures(page,t,doc.blocks,images):undefined
          prior=doc?{n,doc,figures}:undefined
          const content=(doc&&exportReading(doc,kind==='md',figures))||stripDownloadNotice(t)
          pages.push(kind==='md'?markdownPage(n,content):'['+n+'쪽]\n'+content)
        }
        const body=kind==='pdf'? await translatedPDF(paper.id,entries,demo||tr.options.target==='ko',
          n=>setStatus('PDF 생성 중 '+n+' / '+entries.length)):pages.join('\n\n')
        const name=paper.title.replace(/[<>:"/\\|?*]/g,'_').slice(0,84)
        const filename=name+' '+tr.target+'.'+kind
        const saved=images.length?await reader.ExportMarkdown(filename,body,images):await reader.Export(filename,body)
        setStatus(saved?entries.length+'쪽'+(images.length?'과 그림 '+images.length+'개를 함께 저장했습니다.':'을 저장했습니다.'):'저장을 취소했습니다.')
      }
    }catch(e){setStatus(String(e));if(!dialog.current?.open)report(e)}
    finally{setWorking(false)}
  }
  function show(inspect:boolean){
    old(false);setLegacy({})
    if(!demo)reader.LoadData('legacy',paper.id).then(body=>{if(body)setLegacy(JSON.parse(body))}).catch(report)
    setResults([]);setStatus('');setReview(inspect);setCurrent(false)
    dialog.current?.showModal()
  }
  return <div className="paper-options">
    <ReadButton active={listening} page={paper.page} begin={beginReading} onClick={()=>listen(!listening)}/>
    <button onClick={()=>show(true)} title="번역 검수"><FileCheck/><span>검수</span></button>
    <button onClick={()=>show(false)} title="번역 저장"><Download/><span>번역 저장</span></button>
    <dialog ref={dialog} className="reader-dialog" onCancel={e=>working&&e.preventDefault()}>
      <div className="row"><h2>{review?'번역 검수':'번역 저장'}</h2><div className="grow"/>
        <button className="icon" disabled={working} onClick={()=>dialog.current?.close()}><X/></button></div>
      {Object.keys(legacy).length>0&&<><label><input type="checkbox" checked={seeOld} onChange={e=>{old(e.target.checked);setResults([])}}/>이전 앱에서 가져온 번역 보기</label>
        {seeOld&&<details><summary>이전 번역 원문 확인</summary><div style={{maxHeight:'35vh',overflowY:'auto'}}>
         {Object.entries(legacy).map(([n,s])=><p key={n} style={{whiteSpace:'pre-wrap'}}>{n}쪽 {s}</p>)}</div></details>}</>}
      <p>완료한 {seeOld?Object.keys(legacy).length:demo?3:tr.completed.length}쪽을 원문 순서로 처리합니다.</p>
      <label><input type="checkbox" checked={current} onChange={e=>{setCurrent(e.target.checked);setResults([])}}/>현재 쪽만</label>
      <div className="row dialog-buttons">
        {review?<><button className="primary" disabled={working} onClick={()=>process('audit')}>숫자·분량 비교</button>
          {!demo && <button disabled={working||tr.running} onClick={()=>{dialog.current?.close();tr.retry(paper.page)}}><RotateCw/>이 쪽 다시 번역</button>}</>:
          <><button className="primary" disabled={working||seeOld} onClick={()=>process('pdf')}>원본 양식 PDF</button>
            <button disabled={working} onClick={()=>process('txt')}>텍스트 저장</button>
            <button disabled={working} onClick={()=>process('md')}>Markdown 저장</button></>}
      </div>
      <div hidden={review||working} className="ra-file-export">
        <Audiobook key={paper.id} paper={paper} tr={tr} listening={listening}
          onShow={()=>{dialog.current?.close();listen(false)}}/>
      </div>
      {status && <p role="status">{status}</p>}
      {results.map(r=><button key={r.number} className="hit" onClick={()=>{dialog.current?.close();jump(r.number)}}>
        <b>{r.number}쪽</b>{r.issue||'숫자 일치'}</button>)}
    </dialog>
  </div>
}
