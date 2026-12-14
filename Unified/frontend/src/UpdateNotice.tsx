import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ExternalLink, X } from 'lucide-react'
import { reader } from './bridge'
import './updates.css'

const dismissalKey = 'naranhi.unified.dismissedVersion'
type Notice = {version?:string, notes?:string[], message?:string, opening?:boolean,install?:boolean,setup?:boolean}

function Launch() {
  return <svg className="update-launch" viewBox="0 0 420 162" aria-hidden="true">
    <defs>
      <linearGradient id="launch-sky" x2="0" y2="1">
        <stop stopColor="#ffcf4f"/><stop offset="1" stopColor="#ffe796"/>
      </linearGradient>
      <linearGradient id="launch-hull">
        <stop stopColor="#fff"/><stop offset=".58" stopColor="#fffdf6"/><stop offset="1" stopColor="#bbd9dd"/>
      </linearGradient>
      <path id="launch-star" d="M0 -10Q1 -1 9 0Q1 1 0 10Q-1 1 -9 0Q-1 -1 0 -10"/>
    </defs>
    <path fill="url(#launch-sky)" d="M0 0H420V162H0Z"/>
    <g fill="#fff9da">
      <use href="#launch-star" x="142" y="39"/><use href="#launch-star" x="312" y="55"/>
      <use href="#launch-star" x="271" y="100"/><use href="#launch-star" x="41" y="88"/>
      <circle cx="78" cy="24" r="2.2"/><circle cx="365" cy="77" r="3"/>
      <circle cx="186" cy="25" r="2"/><circle cx="114" cy="100" r="3"/>
    </g>
    <g transform="translate(88 61) rotate(-26)">
      <circle r="15" fill="#ffad42"/>
      <path d="M-14 -5A15 15 0 0 1 14 -5Q0 -1 -14 -5" fill="#ffc753"/>
      <path d="M-15 -3C-50 5 50 5 15 -3" fill="none" stroke="#fff2c6" strokeWidth="3.5"/>
    </g>
    <g fill="none" stroke="#fff" strokeLinecap="round" opacity=".8">
      <path d="M143 102l26 -27M241 141l31 -32M129 93l14 -15M257 103l9 -10" strokeWidth="3"/>
    </g>
    <path fill="#fff4cc" d="M0 90Q33 81 47 115Q76 91 102 127Q128 113 150 137L186 104L200 121L182 144Q216 115 252 145Q271 117 304 129Q319 93 353 112Q373 68 420 85V162H0Z"/>
    <path fill="white" d="M0 116Q29 104 50 138Q77 119 94 146Q116 133 142 142L178 114L186 125L177 148Q196 141 212 151Q251 132 270 149Q295 126 324 143Q347 107 384 128Q396 105 420 108V163H0Z"/>
    <g transform="translate(217 76) rotate(36)">
      <path fill="#ffa12b" d="M-13 35Q-19 52 0 84Q21 48 13 35Z"/>
      <path fill="#fff9e7" d="M-8 39Q-8 53 0 66Q10 47 8 39Z"/>
      <path fill="#ef5234" d="M-18 3Q-42 12 -38 47L-15 29ZM18 3Q42 12 38 47L15 29Z"/>
      <path fill="#254555" d="M-16 26H16L12 43H-12Z"/>
      <path fill="url(#launch-hull)" d="M0 -65Q-36 -26 -17 34H17Q36 -26 0 -65Z"/>
      <path fill="#fa6342" d="M0 -65Q-13 -51 -18 -33Q0 -28 18 -33Q13 -51 0 -65"/>
      <path fill="#d74732" d="M0 -65Q12 -49 11 -32L18 -33Q13 -51 0 -65"/>
      <circle cy="-6" r="15" fill="#bbd3d3"/><circle cy="-7" r="13" fill="#16445c"/>
      <circle cy="-7" r="10" fill="#48c2ca"/>
      <path d="M-6 -7Q-5 -12 0 -13" fill="none" stroke="white" strokeWidth="3" strokeLinecap="round"/>
      <path fill="#fa6342" d="M-4 34Q-4 17 0 13Q4 17 4 34L0 49Z"/>
    </g>
  </svg>
}

export default function UpdateNotice({ privacy,busy,prepare }: { privacy: boolean,busy?:boolean,prepare?:()=>Promise<void> }) {
  const [notice,setNotice]=useState<Notice>()
  const dialog=useRef<HTMLDialogElement>(null)
  const shown=useRef(new Set<string>())
  const request=useRef(0)
  const visible=!privacy && !!notice
  useLayoutEffect(()=>{
    if(!visible)return
    const el=dialog.current!
    el.showModal()
    return ()=>el.close()
  },[visible])

  useEffect(() => {
    if(privacy){setNotice(undefined);return}
    async function check(force=false){
      if(!force && dialog.current?.open)return
      const seq=++request.current
      try {
        const enabled=await reader.UpdateEnabled()
        if(seq!==request.current || !enabled)return
        if(force)setNotice({message:'공식 배포 버전을 확인하고 있습니다.'})
        const result=await reader.CheckUpdate(force)
        if(seq!==request.current)return
        if(!result.version){
          if(force)setNotice({message:'현재 기기에 맞는 새 통합판이 없습니다.'})
          return
        }
        if(!force){
          if(shown.current.has(result.version))return
          try{if(localStorage.getItem(dismissalKey)===result.version)return}catch{/* Session only. */}
        }
        shown.current.add(result.version)
        const notes=result.notes?.filter(note=>note.trim()).slice(0,4)
        setNotice({version:result.version,notes,install:result.install,setup:result.setup})
        if(!force)void reader.NotifyUpdate(result.version).catch(()=>{})
      }catch{
        if(seq===request.current && force)setNotice({message:'공식 배포 정보를 확인할 수 없습니다. 잠시 후 다시 시도하세요.'})
      }
    }
    const manual=()=>check(true)
    const day=24*60*60*1000
    let lastAttempt=0
    const automatic=()=>{
      if(dialog.current?.open)return
      lastAttempt=Date.now()
      void check()
    }
    const resume=()=>{
      if(!document.hidden && Date.now()-lastAttempt>=day)automatic()
    }
    automatic()
    const timer=window.setInterval(automatic,day)
    window.addEventListener('focus',resume)
    document.addEventListener('visibilitychange',resume)
    window.addEventListener('online',automatic)
    window.addEventListener('naranhi-update-check',manual)
    window.addEventListener('naranhi-update-settings',automatic)
    const off=window.runtime?.EventsOn?.('show-available-update',()=>{if(!dialog.current?.open)void check(true)})
    return ()=>{
      request.current++
      clearInterval(timer)
      off?.()
      window.removeEventListener('online',automatic)
      window.removeEventListener('naranhi-update-check',manual)
      window.removeEventListener('naranhi-update-settings',automatic)
      window.removeEventListener('focus',resume)
      document.removeEventListener('visibilitychange',resume)
    }
  },[privacy])

  if(!visible)return null
  const {version,notes,message,opening,install,setup}=notice
  function close(){
    if(opening)return
    request.current++
    setNotice(undefined)
  }
  function skip(){
    if(version)try{localStorage.setItem(dismissalKey,version)}catch{/* Session only. */}
    close()
  }
  async function open(direct=false){
    if(!version || opening)return
    const seq=++request.current
    setNotice({version,notes,install,setup,opening:true})
    try{
      if(direct){
        await prepare?.()
        await reader.InstallUpdate(version)
        return
      }
      await reader.OpenUpdate(version)
      if(seq===request.current)close()
    }catch{
      if(seq===request.current)setNotice({version,notes,install,setup,message:direct?'업데이트를 시작하지 못했습니다. 저장 상태와 연결을 확인한 뒤 다시 시도하세요.':'배포 페이지를 열 수 없습니다. 연결 설정을 확인해 주세요.'})
    }
  }
  return <dialog ref={dialog} className="update-notice" aria-labelledby="update-title"
    onCancel={e=>{e.preventDefault();close()}} onKeyDown={e=>e.stopPropagation()}>
    {version && <Launch/>}
    <button className="update-close" aria-label="업데이트 알림 닫기" title="나중에" onClick={close}><X/></button>
    <div className="update-body">
      <h2 id="update-title">나란히 업데이트{version && <span>v{version}</span>}</h2>
      {!!notes?.length && <ol>{notes.map((note,i)=><li key={i}>{note}</li>)}</ol>}
      {message && <p role="status">{message}</p>}
      {version ? <>
        <p className="update-guide">{install?(busy?'현재 작업이 끝나면 업데이트할 수 있습니다.':setup?'설치 폴더 밖에서 실행 중입니다. 설치 파일을 검증한 뒤 앱을 닫고 설치 마법사를 엽니다.':'보관함과 번역 기록을 유지하고 기존 앱을 교체한 뒤 자동으로 다시 엽니다.'):
          <>공식 배포 페이지에서 {notes?.length?'':'변경 사항과 '}설치 파일을 확인하세요.</>}</p>
        <button className="primary update-open" onClick={()=>open(!!install)} disabled={opening||!!(install&&busy)}>
          {opening?(install?'저장 및 업데이트 준비 중…':'배포 페이지 여는 중…'):(install?'업데이트하기':'배포 페이지 열기')}{!install&&<ExternalLink/>}
        </button>
        <div className="update-options">
          {install&&<button disabled={opening} onClick={()=>open(false)}>직접 설치</button>}
          <button disabled={opening} title="다음 실행 때 다시 알림" onClick={close}>나중에</button>
          <button disabled={opening} className="skip-version" onClick={skip}>이 버전 건너뛰기</button>
        </div>
      </>:<button className="primary update-open" onClick={close}>닫기</button>}
    </div>
  </dialog>
}
