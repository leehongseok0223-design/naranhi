import {memo, useCallback, useEffect, useEffectEvent, useRef, useState} from 'react'
import {ListMusic, Pause, Play, RotateCcw, RotateCw, SkipBack, SkipForward} from 'lucide-react'
import './audioPlayer.css'

type Caption = [number, string, number]
export type AudioBook = {
  id:string
  title:string
  chapters:{title:string, seconds:number, captions:Caption[]}[]
}
type Props = {book:AudioBook, loadAudio:(chapter:number)=>Promise<string>, compact?:boolean}
const rates=[0.8, 1, 1.2, 1.5, 1.75, 2, 2.5]
const key=(id:string)=>'naranhi.audio.'+id

function resume(book:AudioBook){
  try{
    const saved=JSON.parse(localStorage.getItem(key(book.id))??'null')
    if(Number.isInteger(saved?.index)&&book.chapters[saved.index]&&Number.isFinite(saved.time)&&saved.time>=0){
      return {index:Number(saved.index),time:Number(saved.time),rate:rates.includes(saved.rate)?Number(saved.rate):1}
    }
  }catch{ /* Playback also works without local storage. */ }
  return {index:0,time:0,rate:1}
}

function clock(seconds:number){
  const two=(n:number)=>String(Math.floor(n)).padStart(2,'0')
  return (seconds>=3600?Math.floor(seconds/3600)+':':'')+two(seconds/60%60)+':'+two(seconds%60)
}

function activeCaption(lines:Caption[],time:number){
  let left=0,right=lines.length
  while(left<right){
    const mid=(left+right)>>>1
    if(lines[mid][0]<=time)left=mid+1
    else right=mid
  }
  return left-1
}

const Transcript=memo(function Transcript({lines,active,jump}:{
  lines:Caption[],active:number,jump:(time:number)=>void
}){
  const list=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    const box=list.current,line=box?.children[active]
    if(!box||!(line instanceof HTMLElement))return
    const reveal=()=>{
      const top=line.offsetTop, height=box.clientHeight
      if(top<box.scrollTop||top+line.offsetHeight>box.scrollTop+height){
        box.scrollTop=top-Math.max(0,(height-line.offsetHeight)/2)
      }
    }
    reveal()
    const resize=new ResizeObserver(reveal)
    resize.observe(box)
    return ()=>resize.disconnect()
  },[active,lines])
  return <div className="audio-script" ref={list} role="group" aria-label="문장 자막" onKeyDown={e=>{
    const button=e.target as HTMLElement
    const target=e.key==='ArrowDown'?button.nextElementSibling:e.key==='ArrowUp'?button.previousElementSibling:null
    if(target instanceof HTMLElement){e.preventDefault();target.focus()}
  }}>
    {lines.map(([start,text,flags],i)=>{
      // Render no answer text, including for screen readers, until its cue is reached.
      const hidden=(flags&4)!==0&&i>active
      return <button key={i} type="button" tabIndex={hidden||i===Math.max(0,active)?0:-1}
        aria-current={i===active?'true':undefined} title={hidden?'정답 듣기':'이 문장부터 듣기'}
        aria-label={hidden?'정답 듣기':undefined} aria-description={hidden?clock(start):undefined}
        onClick={()=>jump(start)}>
        <span>{clock(start)}</span>
        {hidden?<strong className="audio-answer"><Play aria-hidden="true"/>정답 듣기</strong>:text}
      </button>
    })}
  </div>
})

export default function AudioPlayer(props:Props){
  if(!props.book.chapters.length)return <p role="alert">재생할 장이 없습니다.</p>
  return <Player key={props.book.id} {...props}/>
}

function Player({book,loadAudio,compact}:Props){
  const [saved]=useState(()=>resume(book))
  const [track,setTrack]=useState({index:saved.index,start:saved.time,autoplay:false})
  const {index}=track, chapter=book.chapters[index], last=index===book.chapters.length-1
  const [rate,setRate]=useState(saved.rate)
  const [time,setTime]=useState(saved.time)
  const [duration,setDuration]=useState(chapter.seconds)
  const [state,setState]=useState<'loading'|'paused'|'playing'|'failed'|'ended'>('loading')
  const [blocked,setBlocked]=useState(false)
  // WebKit grants playback permission per media element. Keep it across chapters and layouts.
  const [audio]=useState(()=>new Audio())
  const generation=useRef(0)
  const playing=state==='playing', disabled=state==='loading'||state==='failed'
  const load=useEffectEvent(loadAudio)

  const play=useCallback(()=>{
    const id=generation.current
    setBlocked(false)
    audio.play().catch(error=>{
      if(id!==generation.current||error.name==='AbortError')return
      if(error.name==='NotAllowedError'){setBlocked(true);setState('paused')}
      else setState('failed')
    })
  },[audio])

  function change(next:number,autoplay=playing,start=0){
    setState('loading')
    setBlocked(false)
    setTime(start)
    setDuration(book.chapters[next].seconds)
    setTrack({index:next,autoplay,start})
  }

  useEffect(()=>{
    const el=audio, id=generation.current
    let ready=false, previous=-1
    function save(){
      if(!ready)return
      const point=el.ended?{index:last?0:index+1,time:0}:{index,time:el.currentTime}
      try{localStorage.setItem(key(book.id),JSON.stringify({...point,rate:el.playbackRate}))}catch{ /* optional */ }
    }
    el.onloadedmetadata=()=>{
      const length=Number.isFinite(el.duration)?el.duration:chapter.seconds
      const start=track.start<length?track.start:0
      el.currentTime=start
      el.playbackRate=rate
      setDuration(length)
      setTime(start)
      ready=true
      setState('paused')
      if(track.autoplay)play()
    }
    el.ontimeupdate=()=>{
      if(!ready)return
      setTime(el.currentTime)
      const second=Math.floor(el.currentTime)
      if(second!==previous){previous=second;save()}
    }
    el.onplay=()=>setState('playing')
    el.onpause=()=>{save();if(ready&&!el.ended&&!el.error)setState('paused')}
    el.onended=()=>{save();if(last)setState('ended');else change(index+1,true)}
    el.onerror=()=>{if(el.error)setState('failed')}
    el.onratechange=el.onseeked=save
    window.addEventListener('pagehide',save)
    async function fetchChapter(){
      const src=await load(index)
      if(id!==generation.current)return
      if(!/^data:audio\/(mpeg|mp3);base64,/i.test(src))throw new Error()
      el.src=src
    }
    // Skip work if React already disposed this effect before the bridge call.
    queueMicrotask(()=>{
      if(id===generation.current)void fetchChapter().catch(()=>{if(id===generation.current)setState('failed')})
    })
    return ()=>{
      save()
      window.removeEventListener('pagehide',save)
      generation.current++
      el.onloadedmetadata=el.ontimeupdate=el.onplay=el.onpause=el.onended=el.onerror=el.onratechange=el.onseeked=null
      el.pause()
      el.removeAttribute('src')
      el.load()
    }
  },[track,audio,play])

  const seek=useCallback((seconds:number)=>{
    if(disabled)return
    audio.currentTime=Math.max(0,Math.min(duration,seconds))
    setTime(audio.currentTime)
    if(state==='ended')setState('paused')
  },[audio,duration,disabled,state])
  const jump=useCallback((start:number)=>{
    seek(start)
    if(audio.paused)play()
  },[audio,seek,play])
  const action=playing?'일시 정지':state==='ended'?'처음부터 다시 듣기':'재생'
  return <section className={'audio-player'+(compact?' audio-compact':'')} aria-label={book.title+' 오디오북'}>
    <div className="audio-chapter">
      <ListMusic aria-hidden="true"/>
      <select aria-label="장 선택" value={index} onChange={e=>change(Number(e.target.value))}>
        {book.chapters.map((part,i)=><option key={i} value={i}>{i+1} · {part.title}</option>)}
      </select>
      <select aria-label="재생 속도" value={rate} disabled={disabled} onChange={e=>{
        const speed=Number(e.target.value)
        audio.playbackRate=speed
        setRate(speed)
      }}>{rates.map(n=><option key={n} value={n}>{n}배</option>)}</select>
    </div>
    {disabled||!chapter.captions?.length?<div className="audio-message" role={state==='failed'?'alert':'status'}>
      {state==='failed'?<>{compact?'재생 오류':'음성을 불러오지 못했습니다.'}<button type="button" onClick={()=>change(index,false,time)}>다시 시도</button></>:
        disabled?'음성을 불러오는 중…':'이 장에는 자막이 없습니다.'}
    </div>:!compact&&<Transcript lines={chapter.captions} active={activeCaption(chapter.captions,time)} jump={jump}/>}
    {blocked&&<div role="status">재생 버튼을 눌러 이어 들으세요.</div>}
    <div className="audio-time">
      <span>{clock(time)}</span>
      <input type="range" aria-label="재생 위치" min={0} max={duration} step={0.1} value={time} disabled={disabled}
        aria-valuetext={clock(time)+' / '+clock(duration)} onChange={e=>seek(e.target.valueAsNumber)}/>
      <span>{clock(duration)}</span>
    </div>
    <div className="audio-controls">
      <button type="button" title="이전 장" aria-label="이전 장" disabled={!index} onClick={()=>change(index-1)}><SkipBack/></button>
      <button type="button" title="15초 뒤로" aria-label="15초 뒤로" disabled={disabled} onClick={()=>seek(time-15)}><RotateCcw/>15</button>
      <button type="button" title={action} aria-label={action} className="audio-play" disabled={disabled} onClick={()=>{
        if(playing)audio.pause()
        else if(state==='ended')change(0,true)
        else play()
      }}>{playing?<Pause fill="currentColor"/>:<Play fill="currentColor"/>}</button>
      <button type="button" title="15초 앞으로" aria-label="15초 앞으로" disabled={disabled} onClick={()=>seek(time+15)}>15<RotateCw/></button>
      <button type="button" title="다음 장" aria-label="다음 장" disabled={last} onClick={()=>change(index+1)}><SkipForward/></button>
    </div>
  </section>
}
