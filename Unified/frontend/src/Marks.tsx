import {createContext, useContext, useEffect, useLayoutEffect, useRef, useState} from 'react'
import type {PointerEvent as ReactPointer, ReactNode} from 'react'
import {Volume2, Search, NotebookPen, Copy, Download, Hand, Highlighter, MousePointer2, Scan, Sparkles, Strikethrough, Trash2, Underline, Undo2} from 'lucide-react'
import {toCanvas} from 'html-to-image'
import {reader, type View, type Mark, trackWrite} from './bridge'
import {pageAngle,pdfPoint,pdfRect} from './rotation'
import './marks.css'

type Side = Mark['side']
type Tool = 'select'|'hand'|Mark['kind']
type Segment = Pick<Mark,'page'|'side'|'format'|'text'|'rects'>
type Props = {view:View|null,children:ReactNode,translationKey?:string,jump:(page:number,side?:Side,format?:Mark['format'])=>void}
const labels = {highlight:'형광펜',underline:'밑줄',strike:'취소선',area:'영역 표시',hand:'손',select:'텍스트 선택'}
const icons = {select: MousePointer2, hand: Hand, highlight: Highlighter, underline: Underline, strike: Strikethrough, area: Scan}
const colors = [
  ['노랑','#ffcc08'],['초록','#60c567'],['파랑','#3794ff'],
  ['빨강','#ee503e'],['분홍','#ef6bb0'],['보라','#a275f9']
]
const tools = Object.keys(labels) as Tool[]
const isPen = (tool:Tool):tool is Exclude<Mark['kind'],'area'> => tool==='highlight'||tool==='underline'||tool==='strike'
const formatOf = (sheet:HTMLElement) => sheet.dataset.format==='text' ? 'text' : 'layout'
const bounds = ([x,y,w,h]:number[]) => ({left:x*100+'%', top:y*100+'%', width:w*100+'%', height:h*100+'%'})
const unit = (n:number) => Math.max(0,Math.min(1,n))
const hex = (bytes:Uint8Array) => Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('')

// Persist a fingerprint, never a copy of the whole translation per annotation.
// While a new digest is pending, the previous overlay must disappear immediately.
function useTranslationScope(key:string){
  const [resolved,setResolved]=useState({key:'',hash:''})
  useLayoutEffect(()=>{
    if(!key){setResolved({key:'',hash:''});return}
    let cancelled=false
    const digest=crypto.subtle
      ? crypto.subtle.digest('SHA-256',new TextEncoder().encode(key)).then(data=>hex(new Uint8Array(data)))
      : reader.MarkTranslationKey(key)
    digest.then(hash=>{if(!cancelled)setResolved({key,hash})}).catch(()=>{})
    return ()=>{cancelled=true}
  },[key])
  return key===resolved.key?resolved.hash:''
}

function textRects(sheet:HTMLElement,range:Range) {
  // Collect individual text fragments, never the bounding boxes of selected
  // container elements such as a table row or an entire paragraph.
  const box=sheet.getBoundingClientRect()
  const angle=pageAngle(sheet)
  const rects:number[][]=[]
  const walk=document.createTreeWalker(sheet,NodeFilter.SHOW_TEXT)
  for(let node=walk.nextNode();node;node=walk.nextNode()){
    if(!range.intersectsNode(node)||!node.textContent?.trim()) continue
    const part=document.createRange()
    part.selectNodeContents(node)
    if(node===range.startContainer) part.setStart(node,range.startOffset)
    if(node===range.endContainer) part.setEnd(node,range.endOffset)
    for(const r of part.getClientRects()){
      const rect=pdfRect(angle,box,r)
      const x=unit(rect.left), y=unit(rect.top)
      const w=unit(rect.right)-x, h=unit(rect.bottom)-y
      if(w>0 && h>0) rects.push([x,y,w,h])
    }
  }
  return rects
}

export function readerSelection() {
  const sel=window.getSelection()
  if(!sel?.rangeCount || sel.isCollapsed) return null
  const range=sel.getRangeAt(0)
  const sheet=range.startContainer.parentElement?.closest<HTMLElement>('.sheet')
  const side=sheet?.querySelector<HTMLElement>('.marks-layer')?.dataset.side as Side|undefined
  if(!sheet || !side || !sheet.contains(range.endContainer)) return null
  const text=sel.toString().trim()
  return text ? {sheet,range,side,text} : null
}

function selected(page:number):Segment|null {
  const selection=readerSelection()
  if(!selection)return null
  const {sheet,range,side,text}=selection
  const rects=textRects(sheet,range)
  return rects.length ? {page,side,format:formatOf(sheet),text,rects} : null
}

async function capture(sheet:HTMLElement,side:Side,page:View['page'],[x,y,w,h]:number[]) {
  let source:HTMLImageElement|HTMLCanvasElement
  if(side==='original'&&formatOf(sheet)==='layout'){
    const img=new Image()
    img.src=page.image
    await img.decode()
    source=img
  }else{
    source=await toCanvas(sheet,{
      filter:n=>!n.classList?.contains('marks-layer'),skipFonts:true,backgroundColor:'#fff',
      // The crop uses unrotated PDF coordinates. html-to-image copies
      // physical and logical offsets, so reset both on its clone only.
      style:pageAngle(sheet)?{transform:'none',position:'relative',inset:'0',insetInline:'0',insetBlock:'0'}:undefined,
      pixelRatio:Math.min(2,3200/Math.max(sheet.offsetWidth,sheet.offsetHeight))
    })
  }
  const out=document.createElement('canvas')
  const width=source.width*w,height=source.height*h
  const scale=Math.min(1,1400/Math.max(width,height))
  out.width=Math.max(1,Math.round(width*scale))
  out.height=Math.max(1,Math.round(height*scale))
  const ctx=out.getContext('2d')
  if(!ctx || !width || !height) throw Error('capture')
  ctx.drawImage(source,x*source.width,y*source.height,width,height,0,0,out.width,out.height)
  return out.toDataURL('image/png')
}

interface State {
  view:View|null
  scope:string
  ready:boolean
  list:Mark[]
  tool:Tool
  color:string
  choose:(tool:Tool)=>void
  setColor:(color:string)=>void
  hasSelection:boolean
  copy:(item?:Mark)=>void
  area:(sheet:HTMLElement,side:Side,rect:number[])=>void
  remove:(mark:Mark)=>void
  undo?:()=>void
  focus:(mark:Mark)=>void
  target:Mark|null
  notice:(message:string)=>void
}
const Context=createContext<State|null>(null)
function useMarks(){return useContext(Context)!}
interface Session {
  id:string
  marks:Mark[]
  saved:Mark[]
  undo:Mark[][]
}

export function MarkProvider({view,children,jump,translationKey}:Props){
  const id=view?.paper.id, page=view?.page.number
  const scope=useTranslationScope(translationKey??(id==='demo'?'demo':''))
  const [tool,setTool]=useState<Tool>('select')
  const [color,setColor]=useState(colors[0][1])
  const [hasSelection,select]=useState(false)
  const [list,setList]=useState<Mark[]>([])
  const [target,setTarget]=useState<Mark|null>(null)
  const [status,setStatus]=useState('')
  const timer=useRef(0)
  const session=useRef<Session|null>(null)
  const writes=useRef(Promise.resolve())
  function notice(message:string){
    window.clearTimeout(timer.current)
    setStatus(message)
    timer.current=window.setTimeout(()=>setStatus(''),2700)
  }
  useEffect(()=>()=>window.clearTimeout(timer.current),[])
  useLayoutEffect(()=>{
    session.current=null
    setList([])
    setStatus('')
    setTarget(null)
    if(!id) return
    let disposed=false
    writes.current.then(()=>reader.Marks(id)).then(entries=>{
      if(disposed) return
      const marks=entries??[]
      session.current={id,marks,saved:marks,undo:[]}
      setList(marks)
    }).catch(()=>{if(!disposed)setStatus('표시를 불러오지 못했습니다. 논문을 다시 열어 주세요.')})
    return ()=>{disposed=true;session.current=null}
  },[id])

  // Save snapshots sequentially so a slow earlier write cannot reinstate
  // a mark that has since been deleted. Do not overwrite an unread catalog.
  function commit(s:Session,marks:Mark[],remember=true) {
    if(s!==session.current) return
    if(remember) s.undo=[...s.undo.slice(-9),s.marks]
    s.marks=marks
    setList(marks)
    writes.current=trackWrite(writes.current.then(()=>reader.SaveMarks(s.id,marks))).then(()=>{
      s.saved=marks
    },()=>{
      if(s===session.current && s.marks===marks){
        s.marks=s.saved
        s.undo=[]
        setList(s.saved)
        notice('표시를 저장하지 못해 마지막 저장 상태로 돌아갔습니다.')
      }
    })
  }

  function add(s:Session,segment:Segment,kind:Mark['kind'],image?:string) {
    if(segment.side==='translated'&&!scope){
      notice('번역이 표시된 뒤 다시 시도해 주세요.')
      return
    }
    const mark={...segment,id:hex(crypto.getRandomValues(new Uint8Array(16))),kind,image,color,
      translationKey:segment.side==='translated'?scope:undefined}
    commit(s,[...s.marks,mark])
  }
  function apply(kind:Tool){
    const segment=page && selected(page)
    if(!segment || !isPen(kind) || !session.current) return false
    add(session.current,segment,kind)
    window.getSelection()?.removeAllRanges()
    select(false)
    return true
  }
  function choose(next:Tool){
    if(apply(next)) return
    window.getSelection()?.removeAllRanges()
    setTool(tool===next?'select':next)
  }

  useEffect(()=>{
    select(false)
    if(!page) return
    const change=()=>{
      const sel=window.getSelection()
      const sheet=sel?.anchorNode?.parentElement?.closest('.sheet')
      select(!!(sheet && !sel?.isCollapsed && sheet.contains(sel?.focusNode??null)))
    }
    const release=(e:MouseEvent)=>{if(isPen(tool) && !(e.target as Element)?.closest?.('.mark-tools')) apply(tool)}
    const key=(e:KeyboardEvent)=>{if(e.key==='Escape') setTool('select')}
    document.addEventListener('selectionchange',change)
    document.addEventListener('mouseup',release)
    document.addEventListener('keydown',key)
    return ()=>{
      document.removeEventListener('selectionchange',change)
      document.removeEventListener('mouseup',release)
      document.removeEventListener('keydown',key)
    }
  },[id,page,tool,color,scope])

  function area(sheet:HTMLElement,side:Side,rect:number[]){
    const s=session.current
    if(!s || !view) return
    const segment:Segment={page:view.page.number,side,text:'선택 영역',format:formatOf(sheet),rects:[rect]}
    trackWrite(capture(sheet,side,view.page,rect).then(image=>{
      if(s===session.current) add(s,segment,'area',image)
    })).catch(()=>notice('영역 이미지를 만들지 못했습니다.'))
  }
  async function copy(item?:Mark){
    try{
      if(item?.image){
        const bytes=Uint8Array.from(atob(item.image.split(',')[1]),c=>c.charCodeAt(0))
        const png=new Blob([bytes],{type:'image/png'})
        await navigator.clipboard.write([new ClipboardItem({'image/png':png})])
      }else{
        const text=item?.text || window.getSelection()?.toString().trim()
        if(!text) return
        if(window.runtime){
          if(!await window.runtime.ClipboardSetText(text)) throw Error('clipboard')
        }else await navigator.clipboard.writeText(text)
      }
      notice('복사했습니다.')
    }catch{notice(item?.image?'복사할 수 없습니다. PNG 저장을 이용해 주세요.':'복사할 수 없습니다.')}
  }

  const s=session.current
  const value:State={
    view,scope,tool,color,setColor,choose,list,hasSelection,copy,area,notice,target,
    ready:!!s&&s.id===id,
    remove:mark=>{if(s)commit(s,s.marks.filter(m=>m.id!==mark.id))},
    undo:s?.undo.length?()=>commit(s,s.undo.pop()!,false):undefined,
    focus:mark=>{setTarget({...mark});jump(mark.page,mark.side,mark.format)}
  }
  return <Context.Provider value={value}>
    {children}
    {status&&<div className="mark-status" role="status">{status}</div>}
  </Context.Provider>
}

export function MarkTools({find}:{find?:ReactNode}){
  const {view,ready,tool,color,setColor,choose,hasSelection,copy,undo}=useMarks()
  if(!view) return null
  function option(k:Tool){
    const Icon=icons[k]
    return <button key={k} title={labels[k]} aria-label={labels[k]} disabled={!ready&&k!=='hand'&&k!=='select'} aria-pressed={tool===k} onClick={()=>choose(k)}><Icon/><span>{labels[k]}</span></button>
  }
  return <div className="mark-tools" role="group" aria-label="논문 표시 도구" onMouseDown={e=>e.preventDefault()}>
    <div className="mark-modes">{option('hand')}{option('select')}</div>
    <div className="rule"/>
    {tools.filter(isPen).map(option)}
    <div className="mark-colors">{colors.map(([name,c])=>
      <button key={c} title={name} aria-label={name} aria-pressed={c===color} onClick={()=>setColor(c)}><span style={{backgroundColor:c}}/></button>)}</div>
    {option('area')}
    <div className="rule"/>
    <button disabled={!hasSelection} onClick={()=>copy()} title="선택한 텍스트 복사" aria-label="선택 복사"><Copy/><span>선택 복사</span></button>
    <button disabled={!undo} onClick={undo} title="마지막 표시 변경 취소" aria-label="실행 취소"><Undo2/><span>실행 취소</span></button>
    {find}
  </div>
}

// Only deliberate PDF selections open the menu. Programmatic citation jumps and
// text selected in a memo or a chat should leave the reader unobstructed.
export function SelectionMenu({explore,readHere}:{explore:()=>void,readHere:()=>void}){
  const {tool,ready,choose,copy,view,hasSelection,color}=useMarks()
  const [anchor,setAnchor]=useState<{left:number,top:number}|null>(null)
  useEffect(()=>{
    if(tool!=='select')return
    let frame=0
    const hide=()=>{cancelAnimationFrame(frame);setAnchor(null)}
    const place=()=>{
      const current=readerSelection()
      const pane=current?.sheet.closest('.scroll')?.getBoundingClientRect()
      if(!current||!pane)return hide()
      const visible=Array.from(current.range.getClientRects()).filter(r=>r.width&&r.bottom>pane.top&&r.top<pane.bottom)
      if(!visible.length)return hide()
      const first=visible[0],last=visible[visible.length-1]
      const above=first.top-pane.top>=50
      const edge=above?first:last
      const center=Math.min(pane.right,edge.right)/2+Math.max(pane.left,edge.left)/2
      setAnchor({
        left:Math.max(168,Math.min(innerWidth-168,center)),
        top:above?edge.top-48:Math.min(pane.bottom-42,last.bottom+7)
      })
    }
    const schedule=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(place)}
    const release=(e:MouseEvent)=>{
      if(e.button===0 && (e.target as Element)?.closest?.('.sheet'))schedule()
    }
    const dismiss=(e:Event)=>{if(!(e.target as Element)?.closest?.('.selection-menu'))hide()}
    const key=(e:KeyboardEvent)=>{
      if(e.key==='Escape')hide()
      else if(e.shiftKey&&e.key.startsWith('Arrow'))schedule()
    }
    document.addEventListener('pointerdown',dismiss,true)
    document.addEventListener('mouseup',release)
    document.addEventListener('keyup',key)
    document.addEventListener('scroll',hide,true)
    window.addEventListener('resize',hide)
    return ()=>{
      hide()
      document.removeEventListener('pointerdown',dismiss,true)
      document.removeEventListener('mouseup',release)
      document.removeEventListener('keyup',key)
      document.removeEventListener('scroll',hide,true)
      window.removeEventListener('resize',hide)
    }
  },[tool,view?.paper.id,view?.page.number])
  if(!anchor||!hasSelection||tool!=='select')return null
  return <div className="selection-menu" style={anchor} role="group" aria-label="선택한 글 도구"
    onMouseDown={e=>e.preventDefault()} onClick={()=>setAnchor(null)}>
    <button title="형광펜" disabled={!ready} onClick={()=>choose('highlight')}><Highlighter/><i style={{background:color}}/></button>
    <button title="밑줄" disabled={!ready} onClick={()=>choose('underline')}><Underline/></button>
    <button title="선택 복사" onClick={()=>copy()}><Copy/></button>
    <button className="ra-here" title="선택한 문장부터 읽어주기" onClick={readHere}><Volume2/>여기서 읽기</button>
    <button className="explore" title="선택한 글의 개념과 관련 연구 분석" onClick={explore}><Sparkles/>문헌 분석</button>
  </div>
}

// Translated prose can reflow at the minimum font size. Resolve its saved
// words against today's DOM, choosing the nearest occurrence for repeats.
function reflow(sheet:HTMLElement,marks:Mark[]){
  const walk=document.createTreeWalker(sheet,NodeFilter.SHOW_TEXT)
  const chars:{node:Node,offset:number}[]=[]
  let text=''
  for(let n=walk.nextNode();n;n=walk.nextNode()){
    if(!(n.parentElement?.getClientRects().length)) continue
    const str=n.textContent??''
    for(let i=0;i<str.length;i++){
      if(/\s/.test(str[i])) continue
      chars.push({node:n,offset:i})
      text+=str[i]
    }
  }
  return marks.map(mark=>{
    if(mark.kind==='area') return mark
    const term=mark.text.replace(/\s/g,'')
    if(!term) return {...mark,rects:[]}
    let best:number[][]=[],distance=Infinity
    for(let i=text.indexOf(term);i>=0;i=text.indexOf(term,i+1)){
      const from=chars[i],to=chars[i+term.length-1]
      const range=document.createRange()
      range.setStart(from.node,from.offset)
      range.setEnd(to.node,to.offset+1)
      const box=range.getBoundingClientRect(), page=sheet.getBoundingClientRect()
      const rect=pdfRect(pageAngle(sheet),page,box)
      const delta=Math.hypot(rect.top-mark.rects[0][1],rect.left-mark.rects[0][0])
      if(delta<distance){
        best=textRects(sheet,range)
        distance=delta
      }
      if(distance<.002) break
    }
    return {...mark,rects:best}
  })
}

interface Drag {
  pointer:number
  x:number
  y:number
  left:number
  top:number
  scroll:HTMLElement
}

export function MarkLayer({side}:{side:Side}){
  const {view,scope:translationScope,tool,color,list,area,target}=useMarks()
  const scope=side==='translated'?translationScope:''
  const layer=useRef<HTMLDivElement>(null)
  const drag=useRef<Drag|null>(null)
  const [preview,setPreview]=useState<number[]|null>(null)
  const [visible,setVisible]=useState<Mark[]>([])
  const page=view?.page.number
  useLayoutEffect(()=>{
    drag.current=null
    setPreview(null)
  },[view,tool,scope])

  useLayoutEffect(()=>{
    const sheet=layer.current!.parentElement!
    function rebuild(){
      const format=formatOf(sheet)
      const items=list.filter(m=>
        m.side===side&&m.page===page&&(m.format??'layout')===format&&m.rects.length&&
        (side==='original'||(scope&&m.translationKey===scope)))
      setVisible((side==='translated'||format==='text') && items.length ? reflow(sheet,items) : items)
    }
    rebuild()
    if(side==='original' && formatOf(sheet)==='layout') return
    const resize=new ResizeObserver(rebuild)
    const changes=new MutationObserver(events=>{
      if(events.some(e=>!layer.current?.contains(e.target))) rebuild()
    })
    resize.observe(sheet)
    changes.observe(sheet,{attributes:true,attributeFilter:['data-format','class'],childList:true,characterData:true,subtree:true})
    return ()=>{resize.disconnect();changes.disconnect()}
  },[view,list,page,side,scope])

  useEffect(()=>{
    if(target?.page!==page || target?.side!==side) return
    const frame=requestAnimationFrame(()=>{
      const el=[...layer.current!.querySelectorAll<HTMLElement>('[data-mark]')].find(n=>n.dataset.mark===target.id)
      if(!el) return
      el.scrollIntoView({block:'center',inline:'nearest'})
      el.animate([{outline:'2px solid #226c60'},{outline:'2px solid transparent'}],1000)
    })
    return ()=>cancelAnimationFrame(frame)
  },[target,page,side,scope])

  function start(e:ReactPointer<HTMLDivElement>){
    if(e.button!==0||!e.isPrimary) return
    const scroll=e.currentTarget.closest<HTMLElement>('.scroll')
    if(!scroll) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current={pointer:e.pointerId,x:e.clientX,y:e.clientY,scroll,left:scroll.scrollLeft,top:scroll.scrollTop}
  }
  function move(e:ReactPointer<HTMLDivElement>,end=false){
    const d=drag.current
    if(!d || e.pointerId!==d.pointer) return
    if(tool==='hand'){
      d.scroll.scrollLeft=d.left-(e.clientX-d.x)
      d.scroll.scrollTop=d.top-(e.clientY-d.y)
    }else if(tool==='area'){
      const sheet=e.currentTarget.parentElement!
      const box=sheet.getBoundingClientRect()
      const angle=pageAngle(sheet)
      const {x,y}=pdfPoint(angle,unit((d.x-box.left)/box.width),unit((d.y-box.top)/box.height))
      const {x:u,y:v}=pdfPoint(angle,unit((e.clientX-box.left)/box.width),unit((e.clientY-box.top)/box.height))
      const rect=[Math.min(x,u),Math.min(y,v),Math.abs(x-u),Math.abs(y-v)]
      if(!end)setPreview(rect)
      else if(Math.abs(e.clientX-d.x)>=4 && Math.abs(e.clientY-d.y)>=4) area(sheet,side,rect)
    }
    if(end) reset()
  }
  function reset(){drag.current=null;setPreview(null)}
  return <div className="marks-layer" aria-hidden="true" data-side={side} data-tool={tool} ref={layer}
    onPointerDown={start} onPointerMove={e=>move(e)} onPointerUp={e=>move(e,true)}
    onPointerCancel={reset} onLostPointerCapture={reset}>
    {visible.map(mark=>mark.rects.map((rect,i)=>
      <i data-mark={mark.id} key={mark.id+'-'+i} className={'stroke-'+mark.kind} style={{...bounds(rect),color:mark.color}}/>))}
    {preview&&<i className="stroke-area" style={{...bounds(preview),color}}/>}
  </div>
}

function areaRef(m:Mark){return '[영역 '+m.id.slice(-10)+']'}

export function MemoAreas({memo}:{memo:string}){
  const {list,focus,copy}=useMarks()
  const images=list.filter(m=>m.image&&memo.includes(areaRef(m)))
  if(!images.length)return null
  return <section className="memo-areas" aria-label="메모에 담은 영역">
    {images.map(m=><div key={m.id}>
      <button title={m.page+'쪽으로 이동'} onClick={()=>focus(m)}><img src={m.image} alt={m.page+'쪽 영역'}/></button>
      <button aria-label="영역 복사" title="영역 복사" onClick={()=>copy(m)}><Copy/></button>
    </div>)}
  </section>
}

export function MarkList({add,disabled,toggle}:{toggle?:ReactNode;add?:(text:string)=>void;disabled?:boolean}){
  const {view,scope,list,target,focus,copy,remove,notice}=useMarks()
  const [current,setCurrent]=useState(false)
  const [query,setQuery]=useState('')
  const [color,setColor]=useState('')
  const [chosen,setChosen]=useState<string[]>([])
  const [kind,setKind]=useState('')
  if(!view) return null
  const local=list.filter(m=>m.page===view.page.number)
  const entries=(current?local:list).filter(m=>(!kind||kind===m.kind)&&(!color||color===m.color)&&
    (m.text+' '+m.page+'쪽 '+sideLabel(m)+' '+labels[m.kind]).toLowerCase().includes(query.trim().toLowerCase())).sort((a,b)=>a.page-b.page)
  const selected=entries.filter(m=>chosen.includes(m.id))
  function excerpt(m:Mark){
    return '['+m.page+'쪽 · '+sideLabel(m)+'] '+(m.image?areaRef(m)+(m.text?' '+m.text:''):m.text)
  }
  function send(items:Mark[]){
    if(!add||!items.length||disabled)return
    add(items.map(excerpt).join('\n\n'))
    setChosen([])
  }
  function sideLabel(m:Mark){
    if(m.side==='original')return '원문'
    if(!m.translationKey)return '이전 번역'
    return m.page===view?.page.number&&scope&&m.translationKey!==scope?'다른 번역':'번역'
  }
  async function save(mark:Mark){
    try{
      if(mark.image && await reader.Export('영역-'+mark.page+'쪽.png',mark.image)) notice('PNG를 저장했습니다.')
    }catch{notice('영역 이미지를 저장하지 못했습니다.')}
  }
  return <section className="mark-list" aria-label="저장한 표시">
    {add&&<>
      <div className="aside-head"><Highlighter/><b>표시 모음</b><span>{list.length}</span>{toggle}</div>
      <label className="search"><Search/><input type="search" aria-label="표시 검색" placeholder="내용 또는 쪽수 검색" value={query} onChange={e=>setQuery(e.target.value)}/></label>
      <div className="mark-filter">
        <select aria-label="표시 종류" value={kind} onChange={e=>setKind(e.target.value)}>
          <option value="">모든 표시</option>
          {(['highlight','underline','strike','area'] as const).map(k=><option key={k} value={k}>{labels[k]}</option>)}
        </select>
        <div className="mark-swatches">{colors.filter(([,c])=>color===c||list.some(m=>m.color===c)).map(([name,c])=>
          <button key={c} title={name+' 필터'} aria-label={name+' 필터'} aria-pressed={color===c} onClick={()=>setColor(color===c?'':c)}><i style={{background:c}}/></button>)}</div>
      </div>
    </>}
    <div className="mark-heading">
      {!add&&<b>표시</b>}
      {!add&&<div className="grow"/>}
      <button aria-pressed={!current} onClick={()=>setCurrent(false)}>전체 {list.length}</button>
      <button aria-pressed={current} onClick={()=>setCurrent(true)}>현재 쪽 {local.length}</button>
    </div>
    {entries.length===0?<p>{list.length?'조건에 맞는 표시가 없습니다.':'문장에 형광펜을 칠하거나 영역을 표시하면 여기에 모입니다.'}
      {!!list.length&&<button onClick={()=>{setCurrent(false);setColor('');setKind('');setQuery('')}}>필터 초기화</button>}</p>:
    <div className="mark-entries">{entries.map(m=>
      <div key={m.id} style={{borderLeft:'4px solid '+m.color}} className={'mark-card'+(target?.id===m.id?' active':'')}>
        <div className="mark-meta">
          {add?<input type="checkbox" aria-label={m.page+'쪽 '+labels[m.kind]+' 선택'} checked={chosen.includes(m.id)}
            onChange={e=>setChosen(e.target.checked?[...chosen,m.id]:chosen.filter(id=>id!==m.id))}/>:<span style={{backgroundColor:m.color}}/>}
          {m.page}쪽 · {sideLabel(m)} · {labels[m.kind]}
        </div>
        <button className="mark-jump" title={m.page+'쪽으로 이동'} onClick={()=>focus(m)}>
          {m.image?<img src={m.image} alt="선택한 영역"/>:<span>{m.text}</span>}
        </button>
        <div className="mark-meta mark-actions">
          {add&&<button disabled={disabled} onClick={()=>send([m])}><NotebookPen/>메모에 추가</button>}
          <div className="grow"/>
          {m.image&&<button aria-label="영역 PNG 저장" title="영역 PNG 저장" onClick={()=>save(m)}><Download/></button>}
          <button aria-label="표시 복사" title="표시 복사" onClick={()=>copy(m)}><Copy/></button>
          <button aria-label="표시 삭제" title="표시 삭제" onClick={()=>remove(m)}><Trash2/></button>
        </div>
      </div>)}
    </div>}
    {add&&selected.length>0&&<div className="mark-batch">
      <button disabled={disabled} onClick={()=>send(selected)}>{selected.length}개 메모에 추가</button>
      <button title="선택한 내용 복사" aria-label="선택한 내용 복사" disabled={selected.some(m=>m.image)}
        onClick={()=>copy({...selected[0],text:selected.map(excerpt).join('\n\n')})}><Copy/></button>
      <button onClick={()=>setChosen([])}>취소</button>
    </div>}
  </section>
}
