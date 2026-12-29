import { memo, useCallback, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode, UIEvent } from 'react'
import { Check, Copy, Languages, ZoomIn, ZoomOut, MoveHorizontal, Maximize2, PanelRight, Link2, Unlink, RotateCw } from 'lucide-react'
import {pageAngle,rotatedSheet} from './rotation'
import { edgeDelta, WheelPaging } from './wheel'
import {useContinuousScroll, useReadingWindow, type Flow} from './continuous'
import type { Page, View } from './bridge'
import { sampleText } from './sample'
import Document, { TextPage } from './Document'
import { MarkLayer } from './Marks'
import { previewParagraphs, visibleText } from './layout'
import { isScannedCover } from './cover'
import { needsCleanText } from './Scan'
import './translation-preview.css'

export type Mode = 'original' | 'both' | 'translated'

const TextLayer = memo(({page}: {page: Page}) => {
  const layer = useRef<HTMLDivElement>(null)
  const lines = page.lines.filter(l=>!l.clipped)
  const runNumbers=new Map(page.lines.map((line,i)=>[line,i]))
  useLayoutEffect(() => {
    // The transparent DOM text is selectable. PDFium still paints every glyph.
    const nodes = layer.current!.children
    const axis=pageAngle(layer.current!)%180?'height':'width'
    for(const node of nodes)(node as HTMLElement).style.transform=''
    const factors = lines.map((l, i) => l.width / page.width * layer.current!.clientWidth /
      Math.max(0.01, nodes[i].getBoundingClientRect()[axis]))
    factors.forEach((factor, i) => {
      (nodes[i] as HTMLElement).style.transform = 'scaleX(' + factor + ')'
    })
  }, [page])
  return <div className="text-layer" ref={layer}>
    {lines.map((line, i) =>
      <span key={i} data-pdf-run={runNumbers.get(line)} style={{
        left: line.x / page.width * 100 + '%', top: line.y / page.height * 100 + '%',
        fontSize: line.height / page.width * 100 + 'cqw',
        fontStyle: line.italic ? 'italic' : 'normal', fontWeight: line.bold ? 700 : 400
      }}>{line.text}</span>)}
  </div>
})

function CopyButton({content}: {content: () => string}) {
  const [state, setState] = useState('')
  async function copy() {
    try {
      if (window.runtime) await window.runtime.ClipboardSetText(content())
      else await navigator.clipboard.writeText(content())
      setState('복사됨')
    } catch { setState('복사 실패') }
    setTimeout(() => setState(''), 1600)
  }
  return <button className="icon" title="이 쪽 텍스트 복사" aria-label="이 쪽 텍스트 복사" onClick={copy}>
    {state ? <><Check/>{state}</> : <Copy/>}
  </button>
}

interface Props {
  view: View
  spread?: boolean
  flow?: Flow
  readAhead?: Flow
  mode: Mode
  large: boolean
  toggleLarge(): void
  notesVisible: boolean
  marksToggle?: ReactNode
  toggleNotes(): void
  result: string
  preview?: {page:number,body:string,complete?:boolean}
  pending: boolean
  loading: boolean
  busy: boolean
  provider: string
  region?: {tools:ReactNode,layer:ReactNode,overlay?:ReactNode}
  queue?: {auto:boolean;action:string;resume:()=>void;show:()=>void}
  privacy?:boolean
  target: string
  formats: [boolean,boolean]
  changeFormat(side:number, text:boolean): void
  onTranslate(): void
  turn(step: number,prepared?:Page): Promise<boolean>|void
}

export default function Pages({view, spread, flow:windowFlow, readAhead, mode, large, toggleLarge, notesVisible, toggleNotes, marksToggle, result, preview, pending, loading, busy, provider, target, region, queue, privacy, formats, changeFormat, onTranslate, turn}: Props) {
  const [zoom, setZoom] = useState(100)
  const [sync, setSync] = useState(true)
  const left = useRef<HTMLDivElement>(null)
  const right = useRef<HTMLDivElement>(null)
  const position = useRef({x:0,y:0})
  const mirrored = useRef(new WeakMap<HTMLElement,{x:number,y:number,w:number,h:number}>())
  const wheelSource = useRef<HTMLElement|null>(null)
  const wheel = useRef(new WheelPaging())
  const wheelTarget = useRef<{id:string,number:number,direction:number,left:boolean,extra:number}|null>(null)
  const {paper, page} = view
  const [radius,setRadius]=useState(1)
  const flow=spread?undefined:windowFlow
  const first=spread?page.number-(page.number-1)%2:page.number
  // Single-page reading uses the same local preview as continuous view.
  // Keep it outside the scroll area and never navigate just for synthesis.
  const single=!!readAhead&&!windowFlow
  const buffered=useReadingWindow(windowFlow??readAhead,view,result,single||spread?1:radius,single)
  const ahead=readAhead&&(single||spread&&page.number===first+1)
    ? buffered.find(row=>row.number===page.number+1):undefined
  const rows=single?buffered.slice(0,1):spread?buffered.filter(row=>row.number===first||row.number===first+1):buffered
  const continuous=useContinuousScroll(!!flow,view,left,right,sync,loading,setRadius,
    d=>turn(d,rows.find(row=>row.number===page.number+d)?.page))
  const active=rows.find(row=>row.number===page.number)!
  const demo = paper.id === 'demo'
  const both = mode === 'both'
  const draft = !demo && !privacy && !active.body.trim() && preview?.page===page.number && preview.body.trim() ? preview : undefined
  const text = demo ? sampleText(page.number) : draft?.body ?? active.body
  const streaming = !!draft && !draft.complete
  const [rotation,setRotation]=useState<{id:string,number:number,angle:number}>()
  const angle=rotation?.id===paper.id && rotation.number===page.number?rotation.angle:0
  const [conflict,setConflict]=useState<{id:string,number:number,text:string,override:boolean}>()
  const current=conflict?.id===paper.id && conflict.number===page.number && conflict.text===text?conflict:undefined
  const onConflict=useCallback(()=>setConflict({id:paper.id,number:page.number,text,override:false}),[paper.id,page.number,text])
  const showSource=!text.trim()
  const control=!showSource||pending||privacy||queue?.action==='waiting'?null:
    queue?.action==='connect'?{label:'구독 설정',click:queue.show}:
    queue?.auto ? (queue.action==='idle'?null:{label:'전체 번역 이어서 하기',click:queue.resume}):
    page.text.trim()?{label:'이 쪽 번역하기',click:onTranslate}:null
  // Keep one relative reading position even if a pane reflows from a PDF
  // sheet to a much longer text view or receives a translation mid-scroll.
  function follow(el:HTMLElement){
    const w=el.scrollWidth-el.clientWidth, h=el.scrollHeight-el.clientHeight
    el.scrollTo(position.current.x*w,position.current.y*h)
    mirrored.current.set(el,{x:el.scrollLeft,y:el.scrollTop,w,h})
  }

  useLayoutEffect(() => {
    const next = wheelTarget.current
    const arrived = next?.id===paper.id && next.number===page.number
    if (!arrived) wheel.current = new WheelPaging()
    wheelTarget.current = null
    setRotation(undefined)
    setConflict(last=>last?.id===paper.id && last.number===page.number?last:undefined)
    wheelSource.current = null
    if(flow)return
    const edge = arrived && next.direction<0?1:0
    position.current = {x:0,y:edge}
    for (const el of [left.current,right.current]) if (el) follow(el)
    // Include the first paint in the arrival time. Layout and PDF rasterization
    // can outlast the gap between gestures on a fitted page.
    if(arrived && [left.current,right.current].every(el=>!el || el.scrollHeight-el.clientHeight<=1)){
      const gesture=wheel.current
      const arrival=performance.now()
      gesture.at=arrival
      requestAnimationFrame(()=>{
        if(gesture===wheel.current && gesture.at===arrival) gesture.at=performance.now()
      })
    }
    if(arrived && next.extra){
      const panes=[left.current,right.current]
      const source=panes[next.left?0:1]
      const scroller=source && source.scrollHeight-source.clientHeight>1 ? source :
        sync && panes.find(el=>el && el.scrollHeight-el.clientHeight>1)
      if(scroller){
        // Keep the first lines in view even if rendering a scan took a while.
        const range=scroller.scrollHeight-scroller.clientHeight
        const carry=Math.min(next.extra,scroller.clientHeight*.4,range*.5)
        position.current.y=edge+next.direction*carry/range
        for(const el of panes)if(el && (sync || el===scroller))follow(el)
      }
    }
  }, [paper.id,first,spread,!!flow])

  useLayoutEffect(()=>{
    // A failed read must not affect a later button or keyboard jump.
    if (!loading && wheelTarget.current) {
      wheelTarget.current = null
      wheel.current = new WheelPaging()
    }
  },[loading])

  // After switching panes the last wheel source may no longer be mounted.
  useLayoutEffect(()=>{wheelSource.current=null},[mode,sync])

  useLayoutEffect(()=>{
    if (flow || !sync) return
    const panes=[left.current,right.current]
    const restore=()=>{for(const el of panes)if(el)follow(el)}
    restore()
    const resize=new ResizeObserver(restore)
    for(const el of panes) {
      if(!el)continue
      resize.observe(el)
      if(el.firstElementChild)resize.observe(el.firstElementChild)
      const reading=el.querySelector('.reading')
      if(reading)resize.observe(reading)
    }
    return ()=>resize.disconnect()
  },[!!flow,mode,large,sync,formats,zoom,target,text,streaming,page.number,paper.id,angle,current])

  function align(e: UIEvent<HTMLDivElement>) {
    const from = e.currentTarget
    const w=from.scrollWidth-from.clientWidth,h=from.scrollHeight-from.clientHeight
    const last=mirrored.current.get(from)
    if (sync && last) {
      // A resize may clamp scrollTop before ResizeObserver runs. Neither
      // that clamp nor a delayed mirror event is a new reading position.
      if(last.w!==w || last.h!==h){follow(from);return}
      if(last.x===from.scrollLeft && last.y===from.scrollTop)return
      if(wheelSource.current && wheelSource.current!==from && performance.now()-wheel.current.at<160){
        follow(from)
        return
      }
    }
    mirrored.current.set(from,{x:from.scrollLeft,y:from.scrollTop,w,h})
    if(w>0)position.current.x=Math.min(1,Math.max(0,from.scrollLeft/w))
    if(h>0)position.current.y=Math.min(1,Math.max(0,from.scrollTop/h))
    if(!sync || !both)return
    const to=from===left.current?right.current:left.current
    if(to)follow(to)
  }

  useLayoutEffect(()=>{
    if(flow)return
    const panes = [left.current,right.current]
    const onWheel = (event:WheelEvent) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || !event.deltaY ||
          Math.abs(event.deltaX)>Math.abs(event.deltaY)) return
      const node = event.currentTarget as HTMLDivElement
      const other = node===panes[0] ? panes[1] : panes[0]
      // When one side fits, its wheel can still scroll the longer text on the other side.
      const scroller = sync && other && node.scrollHeight-node.clientHeight<=1 ? other : node
      wheelSource.current=scroller
      const dy = event.deltaY * (event.deltaMode===1 ? 16 : event.deltaMode===2 ? scroller.clientHeight : 1)
      const direction = Math.sign(dy)
      const remaining=dy<0 ? scroller.scrollTop : scroller.scrollHeight-scroller.clientHeight-scroller.scrollTop
      const pending=wheelTarget.current
      if(pending){
        // One PDF read at a time. Preserve the part of the wheel gesture
        // received before the new page mounts, without queueing extra turns.
        if(direction===pending.direction && remaining<=1){
          event.preventDefault()
          pending.extra+=Math.abs(dy)
          return
        }
        pending.extra=0
      }
      const excess=edgeDelta(dy,remaining)
      const number=first+direction*(spread?2:1)
      const canTurn=!!excess && !loading && !pending && number>=1 && number<=paper.pages
      const shouldTurn=wheel.current.shouldTurn(excess||dy,canTurn,performance.now())
      if (remaining>1 && !shouldTurn) {
        if (scroller!==node) {
          event.preventDefault()
          scroller.scrollTop+=dy
        }
        return // Native wheel scrolling inside a page keeps trackpad precision.
      }
      event.preventDefault()
      if (!shouldTurn) return
      if(remaining>1)scroller.scrollTop+=direction*remaining
      const next={id:paper.id,number,direction,left:scroller===panes[0],extra:0}
      wheelTarget.current=next
      // An immediate rejection can be batched with setTurning(true), so
      // loading may never change in the DOM. Do not trap subsequent ticks.
      void Promise.resolve(turn(number-page.number)).then(ok=>{
        if(ok===false && wheelTarget.current===next){
          wheelTarget.current=null
          wheel.current=new WheelPaging()
        }
      })
    }
    // React's delegated wheel listener is passive, so it cannot stop momentum.
    for (const el of panes) el?.addEventListener('wheel',onWheel,{passive:false})
    return ()=>{for(const el of panes)el?.removeEventListener('wheel',onWheel)}
  },[!!flow,mode,target,sync,paper,page,loading,turn])

  function pane(original: boolean, label: string, tools: ReactNode) {
    const side=original?0:1
    const previewing=!original && !!draft
    const partial=!original && streaming
    const reflow=!original && !showSource && !!current && !current.override && !formats[side]
    const layout=sheetLayout(page,text,original,partial,formats[side]||reflow)
    const {body,cover,scanText,format,useSource}=layout
    const textMode=partial?formats[side]:format==='text'
    const renderFrame=(row:typeof rows[number])=>{
      const selected=row.number===page.number
      const activate=()=>spread?turn(row.number-page.number,row.page):continuous.activate(row.number)
      if(!row.page)return <div key={row.number} data-page={row.number} className="page-frame waiting-sheet"
        style={{width:(spread?100:zoom)+'%',aspectRatio:page.width+'/'+page.height}}>
        {row.failed?<button onClick={activate}>{row.number}쪽 다시 열기</button>:<span>{row.number}쪽 불러오는 중</span>}
      </div>
      const translated=selected?text:demo?sampleText(row.number):row.body
      return <PageFrame key={paper.id+'/'+row.number} page={row.page} id={paper.id}
        text={translated} korean={demo||target==='한국어'} zoom={spread?100:zoom}
        layout={selected?layout:sheetLayout(row.page,translated,original,false,formats[side])}
        active={selected} activate={activate} angle={selected?angle:0}
        previewing={selected && previewing} partial={selected && partial}
        onConflict={selected && !current?.override?onConflict:undefined}
        region={selected?(original?region?.layer:region?.overlay):null}/>
    }
    const frames=rows.map(renderFrame)
    return <section className="pane" key={label}>
      <div className="tools">
        {(original || mode==='translated') && marksToggle}
        <strong>{label}</strong>
        <small title={previewing?'번역을 저장하면 복사와 메모를 사용할 수 있습니다.':undefined}>
          {original ? page.number + '쪽' : previewing ? partial?'번역 중':'미리보기' : cover ? format==='layout'?'표지 원본':'표지 OCR 번역' : scanText && page.scanned ? '스캔 번역' : reflow || scanText ? '겹침 방지' : demo ? '예제 번역' :
          showSource ? privacy?'보호 모드 · 원문':'원문 표시' : provider}</small>
        <div className="formats" role="group" aria-label={label+' 보기'}>
          <button aria-pressed={!textMode} disabled={scanText}
            title={partial?'이 쪽 번역이 끝나면 원본 양식을 적용합니다.':scanText?'원문 글자를 배경에서 분리하기 어려워 이 쪽의 번역을 텍스트로 표시합니다.':reflow?'일부 글자가 겹칠 수 있습니다. 원본 양식으로 다시 봅니다.':undefined}
            onClick={()=>{
              if(!useSource && current)setConflict({...current,override:true})
              changeFormat(side,false)
            }}>원본 양식</button>
          <button title={cover?'표지 OCR 번역 보기':undefined} disabled={!body.trim()} aria-pressed={textMode} onClick={()=>changeFormat(side,true)}>텍스트</button>
        </div>
        {format==='layout' && <button className={'rotate-page'+(angle?' on':'')}
          aria-label="오른쪽으로 90도 회전" title={'이 쪽 오른쪽으로 90° 회전 · 현재 '+angle+'°'}
          onClick={()=>{
            wheelSource.current=null
            position.current={x:0,y:0}
            setRotation({id:paper.id,number:page.number,angle:(angle+90)%360})
            if(!flow)for(const el of [left.current,right.current])if(el)follow(el)
          }}><RotateCw/>{angle!==0 && <span>{angle}°</span>}</button>}
        <div className="grow"/>
        {!original && control && <button className="source-action on" aria-label={control.label} title={control.label}
          disabled={busy} onClick={control.click}><Languages/><span>{control.label}</span></button>}
        {tools}
        {body && !previewing && <CopyButton key={useSource?'original':'translated'} content={()=>body}/>}
        {(!both || !original) && <button className={'sidebar-toggle'+(notesVisible?' on':'')} aria-label="메모 사이드바"
          aria-expanded={notesVisible} aria-controls={notesVisible?'reader-notes':undefined}
          title={notesVisible?'메모 사이드바 닫기':'메모 사이드바 열기'} onClick={toggleNotes}><PanelRight/></button>}
      </div>
      <div className={flow?'scroll continuous':'scroll'} ref={original ? left : right}
        onPointerDownCapture={()=>{wheelSource.current=null}} onScroll={flow?continuous.onScroll:align}>
        {spread?<div className="spread-stack" style={{width:zoom+'%'}}>{frames}</div>:flow?<div className="flow-stack">{frames}</div>:frames}
      </div>
      {ahead&&<div className="ra-ahead" aria-hidden="true" inert>{renderFrame(ahead)}</div>}
    </section>
  }

  const largeButton = <button className={'link large-view' + (large?' on':'')} aria-label="큰 화면" aria-pressed={large}
    title={large?'큰 화면 끄기 · 사이드바 복원 (Esc)':'큰 화면 · 사이드바를 접고 폭에 맞춤'} onClick={()=>{setZoom(100);toggleLarge()}}>
    <Maximize2/><span>큰 화면</span>
  </button>
  const zoomTools = <div className="zoom tools">
    <button className="icon" aria-label="축소" title="축소" disabled={zoom<=60} onClick={()=>setZoom(zoom-10)}><ZoomOut/></button>
    <button className="scale" title="너비에 맞춤" onClick={()=>setZoom(100)}>{zoom}%</button>
    <button className="icon" aria-label="확대" title="확대" disabled={zoom>=240} onClick={()=>setZoom(zoom+10)}><ZoomIn/></button>
    <button className="icon" aria-label="너비에 맞춤" title="너비에 맞춤" onClick={()=>setZoom(100)}><MoveHorizontal/></button>
  </div>

  return <div className="pages">
    {mode !== 'translated' && pane(true, '원문', <>
      {!formats[0]&&region?.tools}
      {zoomTools}
      {!both && largeButton}
    </>)}

    {mode !== 'original' && pane(false, (demo?'한국어':target)+' 번역', <>
      {!both && zoomTools}
      {largeButton}
      {both && <button className={'link' + (sync?' on':'')} aria-pressed={sync} title="양쪽 스크롤 동기화" onClick={()=>setSync(!sync)}>
        {sync ? <Link2/> : <Unlink/>}<span>스크롤 연동</span>
      </button>}
    </>)}
  </div>
}

function sheetLayout(page:Page,text:string,original:boolean,partial:boolean,textMode:boolean){
  const useSource=original||!text.trim()
  const cover=!useSource && !partial && isScannedCover(page,text)
  const body=partial||cover?text:visibleText(page,useSource?page.text:text)
  const scanText=needsCleanText(page) && !useSource && !cover && !partial
  const format=(partial || scanText || textMode) && body.trim()?'text':'layout'
  return {useSource,cover,body,scanText,format}
}

function PageFrame({page,id,text,korean,zoom,layout,active,activate,angle,previewing,partial,onConflict,region}:{
  page:Page; id:string; text:string; korean:boolean; zoom:number
  layout:ReturnType<typeof sheetLayout>; active:boolean; activate:()=>void; angle:number
  previewing:boolean; partial:boolean; onConflict?:()=>void; region?:ReactNode
}){
  const {useSource,body,cover}=layout
  const [clipped,clip]=useState<string>()
  const fallback=useCallback(()=>clip(text),[text])
  const format=!active && !useSource && clipped===text?'text':layout.format
  const markSide=useSource?'original':'translated'
  const turned=format==='layout' && angle!==0
  const rotated=rotatedSheet(angle,page.width,page.height)
  return <div className={turned?'turned-frame':'page-frame'} data-page={page.number} data-current={active}
    onPointerDownCapture={!active?activate:undefined}
    style={{width:zoom+'%',aspectRatio:turned?rotated.aspectRatio:undefined}}>
    <div className="sheet" data-read-side={markSide} data-format={format} data-angle={turned?angle:0}
      data-preview={previewing?partial?'partial':'complete':undefined}
      onCopy={previewing?event=>event.preventDefault():undefined}
      style={turned?rotated.sheet:{width:'100%',aspectRatio:page.width+'/'+page.height}}>
      {partial?<article className="reading doc-reading tr-preview" role="log" aria-label="번역 중인 문단" aria-relevant="additions">
        {previewParagraphs(page,body).map((paragraph,i)=><p key={i}>{paragraph}</p>)}
      </article>:format==='text'?(cover?<article className="reading doc-reading" style={{whiteSpace:'pre-wrap'}}>{body}</article>:<TextPage page={page} text={body}/>):useSource?<>
        <img className="scan" alt="" draggable="false" src={page.image}/>
        {!!page.lines?.length && <TextLayer page={page}/>}
      </>:<Document page={page} text={text} id={id} korean={korean} onConflict={active?onConflict:fallback}/>}
      {active && !previewing && <MarkLayer side={markSide} key={markSide+format}/>}
      {!previewing && format==='layout' && !cover && region}
    </div>
  </div>
}
