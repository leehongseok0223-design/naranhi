import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { Copy, FileScan, Languages, LoaderCircle, ScanText, SquareDashedMousePointer, X } from 'lucide-react'
import { reader } from './bridge'
import type { ServiceID, View } from './bridge'
import type { TranslationOptions } from './Settings'
import './region.css'
import {pageAngle,pdfPoint} from './rotation'

interface Area { x:number; y:number; width:number; height:number }
interface FigureLabel { area:Area; source:string; text?:string }
interface Region {
  key:string; area:Area; text:string; ocr:boolean; forced:boolean; translation?:string; labels?:FigureLabel[]
}
declare module './bridge' {
  interface Reader {
    FigureLabels(id:string,page:number,service:ServiceID,opts:TranslationOptions):Promise<FigureLabel[]>
    TranslateFigure(id:string,page:number,key:string,service:ServiceID,opts:TranslationOptions):Promise<FigureLabel[]>
    ExtractRegion(id:string,page:number,box:Area,force:boolean,service:ServiceID,opts:TranslationOptions):Promise<Region>
    RegionHistory(id:string,page:number,opts:TranslationOptions):Promise<Region[]>
    TranslateRegion(id:string,page:number,key:string,service:ServiceID,opts:TranslationOptions):Promise<string>
  }
}
const wholePage={x:0,y:0,width:1,height:1}
const percent=(n:number)=>(n*100)+'%'
const clamp=(v:number)=>Math.max(0,Math.min(v,1))
function point(e:PointerEvent<HTMLDivElement>){
  const r=e.currentTarget.getBoundingClientRect()
  return pdfPoint(pageAngle(e.currentTarget),clamp((e.clientX-r.left)/r.width),clamp((e.clientY-r.top)/r.height))
}
function rectangle(start:{x:number;y:number},end:{x:number;y:number}):Area{
  return {x:Math.min(start.x,end.x),y:Math.min(start.y,end.y),width:Math.abs(start.x-end.x),height:Math.abs(start.y-end.y)}
}

function FigureOverlay({labels,box=wholePage,ratio}:{labels:FigureLabel[];box?:Area;ratio:number}){
  const root=useRef<HTMLDivElement>(null)
  useLayoutEffect(()=>{
    const layer=root.current, sheet=layer?.closest('.sheet')
    if(!layer || !sheet)return
    // Reflowed content has no common coordinate system with image labels.
    // An overlay is safe only over a visible, page-sized PDF background.
    const check=()=>{
      const frame=layer.getBoundingClientRect()
      const aligned=Array.from(sheet.querySelectorAll('.tr-page > .scan:first-child,.located > .scan:first-child')).some(img=>{
        const rect=img.getBoundingClientRect()
        return rect.width>0 && Math.abs(rect.width-frame.width)<2 && Math.abs(rect.height-frame.height)<2 &&
          Math.abs(rect.top-frame.top)<2 && Math.abs(rect.left-frame.left)<2
      })
      layer.style.visibility=aligned?'visible':'hidden'
      if(!aligned)return
      const blockers=Array.from(sheet.querySelectorAll('.tr-block,.located-cell,.tr-mask,.figure-labels b'),node=>node.getBoundingClientRect())
      for(const child of layer.querySelectorAll('span')){
        const r=child.getBoundingClientRect()
        child.style.opacity=blockers.some(b=>b.right>r.left && b.left<r.right && b.bottom>r.top && b.top<r.bottom) ||
          child.scrollWidth>child.clientWidth+1 || child.scrollHeight>child.clientHeight+1?'0':'1'
      }
    }
    const resize=new ResizeObserver(check)
    resize.observe(sheet)
    const changes=new MutationObserver(check)
    changes.observe(sheet,{childList:true,subtree:true,attributes:true,attributeFilter:['class','src']})
    window.addEventListener('naranhi-typography',check)
    document.fonts.addEventListener('loadingdone',check)
    check()
    return ()=>{
      resize.disconnect();changes.disconnect()
      window.removeEventListener('naranhi-typography',check)
      document.fonts.removeEventListener('loadingdone',check)
    }
  },[labels])
  return <div className="region-figure-labels" ref={root}>
    {labels.map(l=>{
      const r=l.area
      if(!l.text || r.x<box.x || r.y<box.y || r.x+r.width>box.x+box.width || r.y+r.height>box.y+box.height)return null
      const width=r.width/box.width,height=r.height/box.height
      const units=Array.from(l.text).reduce((n,c)=>n+(/[가-힣]/.test(c)?1:c===' '?.36:.68),0)
      const font=Math.min(.82*height/ratio,.95*width/units)
      if(font<.43*height/ratio)return null
      return <span key={l.source} style={{left:percent((r.x-box.x)/box.width),top:percent((r.y-box.y)/box.height),
        width:percent(width),height:percent(height),fontSize:(font*100)+'cqw'}}>{l.text}</span>
    })}
  </div>
}

export function useRegion(view:View|null,service:ServiceID,options:TranslationOptions,enabled:boolean,enabledSheet:boolean,report:(e:unknown)=>void){
  const dialog=useRef<HTMLDialogElement>(null)
  const start=useRef<{x:number;y:number}|null>(null)
  const revision=useRef(0)
  const [active,setActive]=useState(false)
  const [box,setBox]=useState<Area|null>(null)
  const [region,setRegion]=useState<Region|null>(null)
  const [labels,setLabels]=useState<FigureLabel[]>([])
  const [showLabels,setShowLabels]=useState(true)
  const [history,setHistory]=useState<Region[]>([])
  const [busy,setBusy]=useState('')
  const [notice,setNotice]=useState('')
  const id=view?.paper.id??'', page=view?.page.number??0
  const name=service==='chatgpt'?'ChatGPT':'Claude'
  const identity=JSON.stringify([id,page,service,options])
  useEffect(()=>{
    let stale=false
    setLabels([])
    setShowLabels(true)
    if(id && options.target==='ko')reader.FigureLabels(id,page,service,options).then(result=>{
      if(!stale)setLabels(result)
    }).catch(e=>{if(!stale)report(e)})
    return ()=>{stale=true}
  },[identity])
  useEffect(()=>{
    revision.current++
    dialog.current?.close()
    start.current=null
    setActive(false)
    setBox(null)
    setRegion(null)
    setHistory([])
    setBusy('')
    setNotice('')
  },[identity,enabledSheet])
  useEffect(()=>{
    if(!active)return
    const exit=(e:KeyboardEvent)=>{
      if(e.key==='Escape'){setActive(false);start.current=null;setBox(null)}
    }
    window.addEventListener('keydown',exit)
    return ()=>window.removeEventListener('keydown',exit)
  },[active])

  function loadHistory(){
    const token=revision.current
    reader.RegionHistory(id,page,options).then(list=>{
      if(revision.current===token)setHistory(list)
    }).catch(e=>{if(revision.current===token)setNotice(String(e))})
  }
  function show(){
    if(active){setActive(false);start.current=null;setBox(null);return}
    if(!view)return
    setNotice('')
    loadHistory()
    dialog.current?.showModal()
  }
  function select(){
    if(!enabledSheet){setNotice('원문에서 원본 양식을 선택한 뒤 영역을 그려 주세요.');return}
    dialog.current?.close()
    window.getSelection()?.removeAllRanges()
    setBox(null)
    start.current=null
    setActive(true)
  }
  async function extract(area:Area,force:boolean){
    if(!id || busy)return
    const token=++revision.current
    setRegion(null)
    setNotice('')
    setBusy(force?'이 기기에서 문자를 인식하고 있습니다.':'선택 영역의 원문을 읽고 있습니다.')
    dialog.current?.showModal()
    try{
      const result=await reader.ExtractRegion(id,page,area,force,service,options)
      if(token!==revision.current)return
      setRegion(result)
      loadHistory()
    }catch(e){if(token===revision.current)setNotice(String(e))}
    finally{if(token===revision.current)setBusy('')}
  }
  async function translate(){
    if(!enabled || !region || busy || region.translation)return
    const token=++revision.current
    setBusy(name+'로 번역하고 있습니다.')
    setNotice('')
    try{
      const translation=await reader.TranslateRegion(id,page,region.key,service,options)
      window.dispatchEvent(new Event('naranhi-region-saved'))
      if(token===revision.current)setRegion({...region,translation})
    }catch(e){if(token===revision.current)setNotice(String(e))}
    finally{if(token===revision.current)setBusy('')}
  }
  async function translateLabels(){
    if(!enabled || !region || busy)return
    const token=++revision.current
    setBusy('그림 안의 영문 문구를 확인하고 있습니다.')
    setNotice('')
    try{
      const saved=await reader.TranslateFigure(id,page,region.key,service,options)
      if(token!==revision.current)return
      setLabels(saved)
      setShowLabels(true)
      setNotice('원문 위치에 맞는 문구를 표시했습니다. 크기가 맞지 않거나 본문과 겹치는 문구는 원문으로 남깁니다.')
    }catch(e){if(token===revision.current)setNotice(String(e))}
    finally{if(token===revision.current)setBusy('')}
  }
  async function copy(text:string){
    try{
      if(window.runtime){
        if(!await window.runtime.ClipboardSetText(text))throw Error()
      }else await navigator.clipboard.writeText(text)
      setNotice('복사했습니다.')
    }catch{setNotice('글자를 직접 선택한 뒤 복사해 주세요.')}
  }
  const layer=active && enabledSheet && <div className="region-layer"
    onPointerDown={e=>{
      if(e.button!==0 || !e.isPrimary)return
      e.preventDefault()
      e.stopPropagation()
      e.currentTarget.setPointerCapture(e.pointerId)
      start.current=point(e)
    }}
    onPointerMove={e=>{
      if(start.current && e.isPrimary)setBox(rectangle(start.current,point(e)))
    }}
    onPointerCancel={()=>{start.current=null;setActive(false);setBox(null)}}
    onPointerUp={e=>{
      if(!start.current || !e.isPrimary)return
      e.stopPropagation()
      const r=rectangle(start.current,point(e))
      start.current=null
      setBox(null)
      if(r.width<.004 || r.height<.004){report('읽을 영역을 조금 더 크게 선택해 주세요.');return}
      setActive(false)
      void extract(r,false)
    }}>
    {box?<div style={{left:percent(box.x),top:percent(box.y),width:percent(box.width),height:percent(box.height)}}/>:
      <span>원문에서 영역 드래그 · Esc 취소</span>}
  </div>

  const crop=region?.area
  const ratio=crop && view?crop.width*view.page.width/(crop.height*view.page.height):1
  const tools=<>
    <button className={'icon region-trigger'+(active?' on':'')} title="영역 번역 및 문자 인식" aria-label="영역 번역 및 문자 인식"
      disabled={!id} aria-pressed={active} onClick={show}>{busy?<LoaderCircle className="spin"/>:<ScanText/>}</button>
    {createPortal(<dialog ref={dialog} className="region-dialog" aria-labelledby="region-title" onKeyDown={e=>e.stopPropagation()}>
      <div className="region-title"><ScanText/><h2 id="region-title">영역 번역 및 문자 인식</h2>
        <span>{page}쪽</span><button className="icon" onClick={()=>dialog.current?.close()} aria-label="영역 번역 닫기"><X/></button>
      </div>
      <div className="region-content">
        <div className="region-controls">
          <button disabled={!!busy || !enabledSheet} className="primary" onClick={select}><SquareDashedMousePointer/>영역 드래그</button>
          <button disabled={!!busy} onClick={()=>extract(wholePage,true)}><FileScan/>이 쪽 전체 OCR</button>
          {region && !region.ocr && <button disabled={!!busy} onClick={()=>extract(region.area,true)}><ScanText/>그림 안 문자 인식</button>}
          {!!labels.length && <button aria-pressed={showLabels} onClick={()=>setShowLabels(!showLabels)}>{showLabels?'그림 번역 숨기기':'그림 번역 보기'}</button>}
        </div>
        <p>{enabledSheet?'표와 그림을 드래그하면 원문 글자를 먼저 찾고, 글자가 없는 이미지는 기기에서 인식합니다.':'부분 선택은 원문의 원본 양식에서 사용할 수 있습니다.'}</p>
        {crop && view && <div className="region-crop" style={{width:'min(100%, '+(ratio*190)+'px)',aspectRatio:ratio}}>
          <img alt="선택한 원문" src={view.page.image} draggable="false" style={{width:percent(1/crop.width),height:percent(1/crop.height),
            left:percent(-crop.x/crop.width),top:percent(-crop.y/crop.height)}}/>
          {showLabels && !!labels.length && <FigureOverlay labels={labels} box={crop} ratio={ratio}/>}
        </div>}
        {!!region?.labels?.length && options.target==='ko' && <div className="region-figure-action">
          <p>위치를 확인한 그림 문구 {region.labels.length}개만 {name}로 번역합니다. 원문 이미지와 숫자, 수식은 보내지 않습니다.</p>
          <button className="primary" disabled={!enabled || !!busy} onClick={translateLabels}><Languages/>그림 문구만 번역</button>
        </div>}
        {region && <>
          <div className="region-columns">
            <div>
              <div className="region-label"><b>{region.ocr?'인식한 원문':'원문'}</b><button className="icon" onClick={()=>copy(region.text)} aria-label="인식한 원문 복사"><Copy/></button></div>
              <div className="region-text">{region.text}</div>
            </div>
            <div>
              <div className="region-label"><b>{name} 번역</b>{region.translation &&
                <button className="icon" onClick={()=>copy(region.translation!)} aria-label="영역 번역 복사"><Copy/></button>}</div>
              {region.translation?<div className="region-text">{region.translation}</div>:
                <div className="region-empty">
                  <p>{enabled?'인식한 글자만 '+name+'에 보냅니다. 이미지는 기기에 남습니다.':'보호 모드를 끄고 나란히 또는 번역 보기로 전환해 주세요.'}</p>
                  <button className="primary" disabled={!enabled || !!busy} onClick={translate}><Languages/>이 영역 번역</button>
                </div>}
            </div>
          </div>
          {region.ocr && <p>숫자와 수식은 인식 오류가 있을 수 있으니 원문과 대조해 주세요.</p>}
        </>}
        {busy && <div className="region-status" role="status"><LoaderCircle className="spin"/>{busy}</div>}
        {notice && <div className="region-status" role="status">{notice}</div>}
        {!!history.length && <div className="region-history">
          <b>이 쪽에서 읽은 영역</b>
          {history.map(r=><button key={r.key} disabled={!!busy} onClick={()=>extract(r.area,r.forced)} aria-pressed={r.key===region?.key}>
            <small>{r.ocr?'OCR':'PDF'}</small><span>{r.text}</span></button>)}
        </div>}
      </div>
    </dialog>,document.body)}
  </>
  const overlay=showLabels && labels.length>0 && view?<FigureOverlay labels={labels} ratio={view.page.width/view.page.height}/>:null
  return {tools,layer,active,overlay}
}
