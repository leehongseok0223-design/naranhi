import {useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react'
import {ArrowDownToLine, Headphones, LoaderCircle, Pause, Play, RotateCcw, SkipBack, SkipForward, X} from 'lucide-react'
import {reader} from './bridge'
import type {Mode} from './Pages'
import {pageLines,extendPage,highlightLine,type SpokenLine} from './readSurface'
import {passageAt} from './readRanges'
import {referenceState} from './readSections'
import {spokenParts} from './readSpeech'
import {VoiceBuffer,voices,speeds,preferences,savePreferences,spokenLanguage} from './readVoice'
import './readAloud.css'

type ReadingMode=Mode|'text'
type Consumed=Partial<Record<SpokenLine['side'],string>>
type Position={page:number,index:number,part?:number,consumed?:Consumed}
export type ReadingStart={page:number,index:number,mode:Mode}
type Props={
  from?:ReadingStart
  page:number,pages:number,mode:ReadingMode,linkedPDF?:number
  source?:string,target?:string,translated?:boolean,waiting?:boolean,
  changeMode?:(mode:Mode)=>void,showText?:(side:0|1)=>void,
  turn:(page:number)=>Promise<boolean>|void,close:()=>void
}

export function ReadButton({onClick,active=false,begin,page=1}:{
  onClick:()=>void,active?:boolean,begin?:()=>void,page?:number
}){
  if(begin&&!active)return <>
    <button className="ra-open" title="1쪽부터 읽기 · 참고문헌과 인용 표시 제외" aria-label="처음부터 읽기"
      onClick={begin}><Headphones/><span>처음부터 읽기</span></button>
    {page>1&&<button className="ra-current" title="현재 쪽부터 읽기" aria-label="현재 쪽부터 읽기" onClick={onClick}><Play/></button>}
  </>
  return <button className="ra-open" onClick={onClick} aria-pressed={active}
    title={active?'읽어주기 종료':'현재 쪽부터 읽어주기'} aria-label="읽어주기"><Headphones/><span>읽어주기</span></button>
}

// A selection index belongs to the interleaved reading order. When the
// user chooses one language, find the matching position in that pane.
function selectedIndex(workspace:HTMLElement,from:ReadingStart,side:'original'|'translated'){
  const list=pageLines(workspace,'both',from.page)
  const before=list.slice(0,from.index).filter(line=>line.side===side).length
  return side==='original'&&list[from.index]?.side==='translated'?Math.max(0,before-1):before
}

export default function ReadAloud(props:Props){
  const {mode,translated,from,linkedPDF,source,target='ko',page,waiting,close}=props
  const [choice,choose]=useState<ReadingStart>()
  const [ask]=useState(()=>mode==='both'&&!!(translated||waiting||from?.mode==='both'||linkedPDF))
  const show=ask&&!choice
  const picker=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    if(!show)return
    function dismiss(event:KeyboardEvent){
      if(event.key==='Escape'&&!document.querySelector('dialog[open]')){
        event.preventDefault();event.stopPropagation();close()
      }
    }
    window.addEventListener('keydown',dismiss,true)
    return ()=>window.removeEventListener('keydown',dismiss,true)
  },[show,close])
  // Mount the player only after the choice. This also gates prefetch,
  // sentence highlighting, auto scrolling and automatic page turns.
  if(!show)return <Player {...props} initial={choice}/>
  const original=linkedPDF?'PDF 원문':source==='en'?'영어 원문':'원문'
  const translation=linkedPDF?'TXT 본문':target==='ko'?'한국어 번역':'번역'
  const both=linkedPDF?'PDF → TXT':(source==='en'?'영어':'원문')+' → '+(target==='ko'?'한국어':'번역')
  function start(side:Mode){
    const workspace=picker.current?.closest<HTMLElement>('.workspace')
    let index=from?.page===page?from.index:0
    if(workspace&&index&&from?.mode==='both'&&side!=='both')index=selectedIndex(workspace,from,side)
    if(mode!=='both'&&mode!==side)props.changeMode?.(side)
    choose({page,index,mode:side})
  }
  return <div className="ra-bar ra-picker" ref={picker} role="group" aria-label="낭독할 본문 선택">
    <strong><Headphones/>무엇을 읽을까요?</strong>
    <div className="ra-choices">
      <button onClick={()=>start('original')}>{original}만</button>
      <button onClick={()=>start('translated')}>{translation}만</button>
      <button onClick={()=>start('both')} title="원문과 번역을 번갈아 읽기">{both}</button>
    </div>
    <button className="ra-exit" aria-label="닫기" title="닫기" onClick={close}><X/></button>
  </div>
}

function Player({page,pages,mode,linkedPDF,from,initial=from,source='auto',target='ko',translated,waiting,turn,close,changeMode,showText}:Props&{initial?:ReadingStart}){
  const root=useRef<HTMLDivElement>(null)
  const audio=useRef<HTMLAudioElement>(null)
  const [buffer]=useState(()=>new VoiceBuffer())
  const [settings,setSettings]=useState(preferences)
  const {voice,speed}=settings
  const [intent,setIntent]=useState<ReadingMode>(()=>initial?.mode??(mode==='text'?'text':linkedPDF?'translated':!translated?'original':mode))
  const [running,play]=useState(true)
  const [finished,finish]=useState(false)
  const [busy,setBusy]=useState(false)
  const [follow,setFollow]=useState(true)
  const [problem,error]=useState('')
  const [status,setStatus]=useState<Awaited<ReturnType<typeof reader.AudiobookStatus>>>()
  const [installing,install]=useState(false)
  const [snapshot,setSnapshot]=useState<{page:number,mode:ReadingMode,lines:SpokenLine[],excluded:boolean}>()
  const bibliography=useRef(new Set<number>())
  const [position,seek]=useState<Position>({page,index:initial?.index??0})
  const [replay,setReplay]=useState(0)
  const initialMode=useRef(mode)
  const startedAt=useRef(from)
  const pending=useRef<Position|undefined>(undefined)
  const completed=useRef<Consumed>({})
  const english=source==='en'
  const needsTranslation=intent==='both'||intent==='translated'
  const checking=needsTranslation&&waiting&&!translated
  const lines=snapshot?.page===page&&snapshot.mode===intent&&!checking?snapshot.lines:[]
  const at=position.page===page?position.index:0
  const consumed=position.page===page?position.consumed:undefined
  // Only an automatic page turn can consume a continuation. Match the
  // actual first line again in case the saved translation changed.
  function unread(i:number){
    while(consumed&&i<lines.length){
      const item=lines[i]
      if(consumed[item.side]!==item.text||lines.find(l=>l.side===item.side)!==item)break
      i++
    }
    return i
  }
  const index=at<0?Math.max(0,lines.length-1):unread(Math.min(at,Math.max(0,lines.length-1)))
  const line=lines[index]
  const language=line?spokenLanguage(line,source,target):''
  const sentence=line?.text??''
  const parts=useMemo(()=>spokenParts(sentence,language),[sentence,language])
  const part=position.page===page?Math.min(position.part??0,Math.max(0,parts.length-1)):0
  const unavailable=!checking&&needsTranslation&&!translated
  const missing=!line&&!!snapshot&&snapshot.page===page&&snapshot.mode===intent&&!checking
  const omitted=missing&&(!!snapshot.excluded||lines.length>0)
  const canRead=!!status?.ready&&!!line&&!line.waiting&&!unavailable
  const changing=useRef(false)

  useEffect(()=>{
    let alive=true
    reader.AudiobookStatus().then(value=>{if(alive)setStatus(value)}).catch(e=>{if(alive)error(String(e))})
    const el=audio.current!
    return ()=>{alive=false;el.pause();el.removeAttribute('src');el.load();buffer.close()}
  },[buffer])

  // The same command also moves a paused or playing reader. Consume
  // the position once so later page turns cannot jump back to it.
  useLayoutEffect(()=>{
    if(!from||from===startedAt.current||from.page!==page)return
    startedAt.current=from
    completed.current={}
    const workspace=root.current?.closest<HTMLElement>('.workspace')
    if(workspace&&from.mode==='both'&&(intent==='original'||intent==='translated')){
      seek({page,index:selectedIndex(workspace,from,intent)})
    }else{
      setIntent(from.mode);seek({page,index:from.index})
    }
    setReplay(n=>n+1);error('');finish(false);play(true)
  },[from,page,intent])

  // The selected source always has a visible pane. Changing the main
  // reader mode manually also changes the voice source to match it.
  useLayoutEffect(()=>{
    const changed=initialMode.current!==mode
    initialMode.current=mode
    if(!changed&&!(mode==='translated'&&intent==='original'&&translated))return
    if(mode==='both'&&intent!=='text')return
    const next=mode==='text'?'text':mode!=='original'&&translated?'translated':'original'
    if(intent!==next){setIntent(next);seek({page,index:0});finish(false);error('')}
  },[mode,intent,page,translated])

  useLayoutEffect(()=>{
    completed.current={}
  },[page,intent])

  useLayoutEffect(()=>{
    const requested=pending.current
    pending.current=undefined
    if(requested?.page===page){
      seek(requested)
    }else if(position.page!==page){
      seek({page,index:0})
    }
    finish(false);error('')
  },[page])

  useLayoutEffect(()=>{
    const workspace=root.current!.closest<HTMLElement>('.workspace')!
    const body=workspace.querySelector<HTMLElement>(linkedPDF?'.ra-split':mode==='text'?'.ra-text-scroll':'.pages')
    if(!body)return
    let frame=0
    function scan(){
      const refs=referenceState(bibliography.current.has(page))
      const next=pageLines(workspace,intent,page,linkedPDF,refs)
      if(page<pages&&!linkedPDF&&!refs.inside)extendPage(workspace,next,intent,page)
      if(!checking){
        if(refs.inside)bibliography.current.add(page+1)
        else bibliography.current.delete(page+1)
      }
      setSnapshot({page,mode:intent,lines:next,excluded:refs.excluded})
    }
    scan()
    const refresh=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(scan)}
    const observer=new MutationObserver(records=>{
      if(records.some(rec=>{
        if(rec.type!=='childList')return true
        return [...rec.addedNodes,...rec.removedNodes].some(n=>n.nodeType===Node.TEXT_NODE ||
          (n instanceof Element&&!n.matches('.ra-highlight,.paired-range,.marks-layer,[data-mark]')))
      }))refresh()
    })
    observer.observe(body,{subtree:true,childList:true,characterData:true,attributes:true,
      attributeFilter:['data-format','data-angle','hidden','data-preview','data-read-side','data-current']})
    body.addEventListener('toggle',refresh,true)
    return ()=>{observer.disconnect();cancelAnimationFrame(frame);body.removeEventListener('toggle',refresh,true)}
  },[mode,intent,page,pages,translated,checking,linkedPDF])

  useLayoutEffect(()=>{
    if(!line||unavailable)return
    const clear=highlightLine(line,follow)
    const extra=line.continuation
    const clearNext=extra&&!extra.sheet.closest('.ra-ahead')?highlightLine(extra,false):undefined
    return ()=>{clear();clearNext?.()}
  },[line,follow,unavailable])

  // Audio identity is independent of DOM nodes. Font loads, PDF zoom,
  // hover overlays and switching to text view must not restart the clip.
  const audioID=canRead?JSON.stringify([page,index,line.side,part,parts[part],language,voice,replay]):''
  const active=useRef('')
  const upcoming=lines[unread(index+1)]
  const live=useRef({next:upcoming,speed})
  live.current={next:upcoming,speed}
  useLayoutEffect(()=>{
    const el=audio.current!
    let disposed=false
    el.pause()
    if(!audioID||!running){setBusy(false);return}
    async function start(){
      try{
        if(active.current!==audioID){
          setBusy(true)
          const url=await buffer.clip(parts[part],voice,language)
          if(disposed)return
          el.src=url;active.current=audioID
        }
        el.playbackRate=live.current.speed
        await el.play()
        if(disposed)return
        setBusy(false)
        // Prefer the rest of this sentence over prefetching another
        // language. An ended event advances one part, not a whole sentence.
        const next=live.current.next
        if(parts[part+1])void buffer.clip(parts[part+1],voice,language).catch(()=>{})
        else if(next&&!next.waiting){
          const lang=spokenLanguage(next,source,target)
          void buffer.clip(spokenParts(next.text,lang)[0],voice,lang).catch(()=>{})
        }
      }catch(e){
        if(disposed)return
        active.current=''
        setBusy(false);play(false);error(String(e).replace(/^Error: /,''))
      }
    }
    void start()
    return ()=>{disposed=true;el.pause()}
  },[audioID,running,buffer,language,voice,source,target])
  useEffect(()=>{audio.current!.playbackRate=speed;savePreferences(settings)},[settings,speed])

  function go(i:number,autoplay=true,automatic=false){
    audio.current?.pause()
    if(!automatic)completed.current={}
    if(index===i)setReplay(n=>n+1)
    seek({page,index:i,consumed:automatic?consumed:undefined});finish(false);error('');play(autoplay)
  }
  async function step(delta:number,automatic=false){
    if(changing.current)return
    if(automatic&&line?.continuation)completed.current[line.side]=line.continuation.text
    const n=automatic?unread(index+delta):index+delta
    if(n>=0&&n<lines.length){go(n,running,automatic);return}
    const dest=page+delta
    if(dest<1||dest>pages){
      if(delta>0){play(false);finish(true)}
      return
    }
    changing.current=true
    pending.current={page:dest,index:delta>0?0:-1,consumed:automatic?completed.current:undefined}
    audio.current?.pause()
    try{
      if(await turn(dest)===false)throw Error('쪽을 열 수 없습니다. 다시 시도해 주세요.')
    }catch(e){pending.current=undefined;play(false);error(String(e))}
    finally{changing.current=false}
  }

  useEffect(()=>{
    if(!omitted||!running||!status?.ready||finished)return
    // Let the current PDF render settle before advancing. Never synthesize
    // a reference page or turn an empty page into a spoken placeholder.
    const id=setTimeout(()=>void step(1),100)
    return ()=>clearTimeout(id)
  },[omitted,running,status?.ready,finished,page])

  function choose(next:ReadingMode){
    if(next!=='text'&&mode!==next&&(next==='both'||mode!=='both'))changeMode?.(next)
    setIntent(next);go(0)
  }
  useEffect(()=>{
    const workspace=root.current!.closest<HTMLElement>('.workspace')!
    let down:MouseEvent|undefined
    const begin=(e:MouseEvent)=>{down=e}
    function pick(e:MouseEvent){
      if(!down||e.button!==0||e.defaultPrevented||Math.hypot(down.clientX-e.clientX,down.clientY-e.clientY)>4||
         !window.getSelection()?.isCollapsed||!(e.target instanceof Element)||
         e.target.closest('button,input,a,select,summary,[data-mark],.region-layer,.marks-layer:not([data-tool="hand"])'))return
      const sheet=e.target.closest<HTMLElement>(mode==='text'?'.ra-text-page':'.ra-text-page,.sheet:not([data-preview])')
      if(!sheet)return
      const side=sheet.dataset.readSide as Mode|undefined
      const desired=side&&intent!=='both'?side:intent
      const number=linkedPDF?page:Number(sheet.parentElement?.dataset.page)||page
      const list=number===page&&desired===intent?lines:pageLines(workspace,desired,number,linkedPDF)
      const sideLines=list.filter(l=>l.sheet===sheet)
      const hit=passageAt(sideLines,e.clientX,e.clientY)
      if(hit<0)return
      const selected=list.indexOf(sideLines[hit])
      if(number!==page){
        pending.current={page:number,index:selected}
        play(true);finish(false);error('')
      }else go(selected)
      setIntent(desired)
    }
    workspace.addEventListener('mousedown',begin,true)
    workspace.addEventListener('click',pick)
    return ()=>{workspace.removeEventListener('mousedown',begin,true);workspace.removeEventListener('click',pick)}
  })

  const block=omitted?'':unavailable?'이 쪽에 저장된 번역이 없습니다. 원문을 선택하거나 번역을 완료해 주세요.':
    missing&&linkedPDF?'PDF '+linkedPDF+'쪽을 확인하거나 TXT 본문을 선택해 주세요.':
    missing?'이 화면에 읽을 글자가 없습니다. 텍스트 보기 또는 문자 인식 결과를 확인해 주세요.':''
  function restart(){
    if(page===1){go(0);return}
    audio.current?.pause()
    pending.current={page:1,index:0}
    void Promise.resolve(turn(1)).then(ok=>{
      if(ok===false){pending.current=undefined;play(false);error('첫 쪽을 열 수 없습니다.')}
      else play(true)
    })
  }
  const label=finished?'처음부터 다시 듣기':running?'일시 정지':'이어서 듣기'
  const caption=problem||block||(
    checking?'저장된 번역을 확인하는 중':
    finished?'마지막 문장까지 읽었습니다.':
    line?.waiting?'다음 쪽에서 이어지는 문장을 확인하는 중':
    omitted?(lines.length?'다음 문장으로 이동하는 중':'참고문헌과 인용 표시 건너뛰는 중'):
    line?.text||'본문을 확인하는 중')
  return <div className="ra-bar" ref={root} data-side={line?.side} role="region" aria-label="본문 읽어주기">
    <audio ref={audio} onEnded={()=>{
      if(!running||!audio.current?.ended||!audioID||active.current!==audioID)return
      if(part+1<parts.length)seek({page,index,part:part+1,consumed})
      else void step(1,true)
    }}/>
    {!status?.ready?<div className="ra-setup">
      <Headphones/><span role="status">{problem||(!status?'낭독 도구를 확인하는 중입니다.':installing?'낭독 도구를 설치하는 중입니다.':
        status.private?'개인정보 보호 모드를 해제한 후 낭독 도구를 설치해 주세요.':
        '로컬 낭독을 위해 Python 3.11~3.13과 Supertonic 3이 필요합니다.'+(status.hasModel?'':' 모델 약 400MB를 받습니다.'))}</span>
      {status&&!status.private&&<button className="primary" disabled={installing} onClick={async()=>{
        install(true);error('')
        try{await reader.SetupAudiobook();setStatus(await reader.AudiobookStatus())}
        catch(e){error(String(e))}finally{install(false)}
      }}>낭독 도구 설치</button>}
    </div>:<>
      <div className="ra-transport">
        {!finished&&<button className="ra-begin" title="처음부터 읽기" aria-label="처음부터 읽기" onClick={restart}><RotateCcw/></button>}
        <button title="이전 문장" aria-label="이전 문장" disabled={index===0&&page===1} onClick={()=>step(-1)}><SkipBack/></button>
        <button className="ra-play" title={label} aria-label={label} disabled={!canRead&&!finished} onClick={()=>{
          if(finished)restart()
          else{error('');play(!running)}
        }}>{busy?<LoaderCircle className="spin"/>:finished?<RotateCcw/>:running&&canRead?<Pause/>:<Play/>}</button>
        <button title="다음 문장" aria-label="다음 문장" disabled={index>=lines.length-1&&page===pages} onClick={()=>step(1)}><SkipForward/></button>
      </div>
      <div className={'ra-reading'+(line?.continuation?' ra-joined':'')}>
        <div className="ra-position">{mode==='text'||linkedPDF&&line?.side==='translated'?'TXT':line?.side==='translated'?'번역':'원문'} · {page}{line?.continuation?'–'+(page+1):''}쪽
          {line&&<> · {index+1} / {lines.length}문장</>}{busy?' · 음성 준비 중':!running&&!finished?' · 일시 정지':''}</div>
        <div className={'ra-caption'+(block||problem?' ra-error':'')} title={caption} role={block||problem?'alert':undefined}>{caption}</div>
      </div>
      <div className="ra-controls">
        {mode!=='text'&&<select value={intent} aria-label="낭독할 본문" title="낭독할 본문" onChange={e=>choose(e.target.value as Mode)}>
          <option value="original">{linkedPDF?'PDF 원문':english?'영어 원문':'원문'}</option>
          <option value="translated">{linkedPDF?'TXT 본문':target==='ko'?'한국어 번역':'번역'}</option>
          <option value="both">{linkedPDF?'PDF':english?'영어':'원문'} → {linkedPDF?'TXT':target==='ko'?'한국어':'번역'}</option>
        </select>}
        {missing&&!omitted&&!unavailable&&showText&&<button onClick={()=>{showText(0);showText(1)}}>텍스트 보기</button>}
        <select value={voice} aria-label="낭독 목소리" title="목소리" onChange={e=>{setSettings({...settings,voice:e.target.value});error('')}}>
          {voices.map(v=><option key={v} value={v}>{v[0]==='F'?'여성':'남성'} {v}</option>)}
        </select>
        <select value={speed} aria-label="낭독 속도" title="재생 속도" onChange={e=>setSettings({...settings,speed:Number(e.target.value)})}>
          {speeds.map(s=><option key={s} value={s}>{s}배</option>)}
        </select>
        <button aria-pressed={follow} aria-label="읽는 문장 따라가기" title="읽는 문장 따라가기" onClick={()=>setFollow(!follow)}><ArrowDownToLine/></button>
      </div>
    </>}
    <button className="ra-exit" title="읽어주기 종료" aria-label="읽어주기 종료" onClick={close}><X/></button>
  </div>
}
