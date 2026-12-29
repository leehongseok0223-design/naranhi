import {useEffect,useState} from 'react'
import {ShieldCheck,ArrowUpCircle,FolderOpen,LockKeyhole,ArchiveRestore,Database,LoaderCircle} from 'lucide-react'
import {reader,flushWrites,trackWrite} from './bridge'
import {clearHistory} from './Chat'
import {storage} from './catalogData'
import './dataPanel.css'

const referenceKey='naranhi.autoReference'
const startKey='naranhi.startScreen'
export function startScreen(){
  try{return localStorage.getItem(startKey)==='reader'?'reader':'catalog'}catch{return 'catalog'}
}
export function autoReference(){
  try{return localStorage.getItem(referenceKey)==='yes'}catch{return false}
}

type Info={path:string,bytes:number,external:boolean}
type Imported={added:number,skipped:number,memos:number,marks:number,translations:number,issues:string[],glossary?:string}
declare module './bridge' {
  interface Reader {
    StorageInfo():Promise<Info>
    CompactLibrary():Promise<void>
    BackupLibrary(password:string):Promise<boolean>
    RestoreLibrary(password:string):Promise<boolean>
    SwitchLibrary(local:boolean):Promise<boolean>
    ImportLegacy():Promise<Imported>
    CompleteNewReference(id:string):Promise<boolean>
  }
}

export type Management={
  privacy:boolean;setPrivacy:(enabled:boolean)=>void;refresh:()=>Promise<void>;ready:()=>Promise<boolean>
}

export default function DataPanel({close,privacy,setPrivacy,refresh,section,onBusy,onReload}:Management & {
  close:()=>void;section:'storage'|'privacy';onBusy:(busy:boolean)=>void;onReload:()=>void
}){
  const [msg,setMsg]=useState('')
  const [info,load]=useState<Info>()
  const [updates,toggle]=useState(false)
  const [busy,wait]=useState(false)
  const [terms,setTerms]=useState('')
  const [password,setPass]=useState('')
  const [again,repeat]=useState('')
  const [task,select]=useState<'backup'|'restore'|''>('')
  useEffect(()=>{
    reader.StorageInfo().then(load).catch(e=>setMsg(String(e)))
    reader.UpdateEnabled().then(toggle).catch(e=>setMsg(String(e)))
  },[])
  async function run(action:()=>Promise<void>){
    if(busy)return
    wait(true);onBusy(true);setMsg('')
    try{
      await flushWrites()
      await trackWrite(action())
      load(await reader.StorageInfo())
    }catch(e){setMsg(String(e))}
    finally{wait(false);onBusy(false)}
  }
  function reload(){
    onReload()
    clearHistory()
    window.location.reload()
  }
  function switchTo(local:boolean){
    void run(async()=>{if(await reader.SwitchLibrary(local))reload()})
  }
  function secret(mode:typeof task){
    select(mode);setMsg('');setPass('');repeat('')
  }
  const valid=Array.from(password.trim()).length>=8 && new TextEncoder().encode(password).length<=1024
  async function submit(){
    if(task==='backup'&&password===again&&valid){
      if(await reader.BackupLibrary(password)){secret('');setMsg('암호화한 백업을 저장했습니다.')}
    }else if(task==='restore'&&valid&&await reader.RestoreLibrary(password))reload()
  }
  async function migrate(){
    const r=await reader.ImportLegacy()
    setTerms(r.glossary??'')
    if(!r.added&&!r.skipped&&!r.translations&&!r.issues?.length&&!r.glossary){setMsg('가져온 자료가 없습니다.');return}
    await refresh()
    if(r.translations)window.dispatchEvent(new Event('naranhi-imported'))
    setMsg(['논문 '+r.added+'편 · 메모 '+r.memos+'개 · 표시 '+r.marks+'개 · 번역 '+r.translations+'건 · 건너뜀 '+r.skipped+'편',...(r.issues??[]).slice(0,5)].join('\n'))
  }
  function merge(){
    try{
      const key='naranhi.translation.options'
      const options=JSON.parse(localStorage.getItem(key)||'{"source":"auto","target":"ko","glossary":""}')
      const raw=String(options.glossary||'').trim()
      const keys=new Set(raw.split('\n').map(s=>s.split('=')[0].trim()))
      const extras=terms.split('\n').filter(s=>{
        const word=s.split('=')[0].trim()
        if(!word||s.indexOf('=')<1||keys.has(word)||!s.slice(s.indexOf('=')+1).trim())return false
        keys.add(word);return true
      })
      options.glossary=[raw,...extras].filter(Boolean).join('\n')
      if(new TextEncoder().encode(options.glossary).length>8192)throw Error('용어집이 8KB를 넘습니다. 기존 용어집은 유지됩니다.')
      localStorage.setItem(key,JSON.stringify(options))
      reload()
    }catch(e){setMsg(String(e))}
  }
  return <div className="storage-panel">
    <fieldset disabled={busy}>
      {section==='storage'?<>
      <section>
        <label className="row"><b>시작 화면</b><div className="grow"/>
          <select aria-label="시작 화면" defaultValue={startScreen()} onChange={e=>{
            try{localStorage.setItem(startKey,e.target.value)}
            catch{e.target.value=startScreen();setMsg('시작 화면을 저장하지 못했습니다.')}
          }}>
            <option value="catalog">논문 보관함</option>
            <option value="reader">마지막으로 읽은 논문</option>
          </select>
        </label>
        <small>이 기기에 자동 저장되며 다음 실행부터 적용됩니다.</small>
      </section>
      <section>
        <label className="row"><input type="checkbox" disabled={privacy} defaultChecked={autoReference()} onChange={e=>{
          try{localStorage.setItem(referenceKey,e.target.checked?'yes':'no')}
          catch{e.target.checked=!e.target.checked;setMsg('설정을 저장하지 못했습니다.')}
        }}/>새 PDF 등록 시 DOI로 서지 빈칸 채우기</label>
        <small>기본값은 꺼짐입니다. 켜면 DOI만 Crossref로 전송하고 조회 실패 시 DataCite, OpenAlex 순으로 확인합니다. 개인정보 보호 모드에서는 중지합니다. 기존 자료는 보관함의 서지 가져오기에서 검토하세요.</small>
      </section>
      <section>
        <div className="row"><Database/><b>현재 보관함</b><div className="grow"/><strong>{info&&storage(info.bytes)}</strong></div>
        <p>{info?.path}</p>
        <small>원본 PDF는 경로로 연결합니다. 용량 정리는 저장한 번역을 압축하고 비어 있는 공간을 회수합니다. 메모와 표시는 유지됩니다.</small>
        <div className="row">
          <button className="on" onClick={()=>run(async()=>{
            await reader.CompactLibrary()
            const next=await reader.StorageInfo()
            setMsg('정리 전 '+storage(info?.bytes??0)+' → 정리 후 '+storage(next.bytes))
          })}>용량 정리</button>
          <button onClick={()=>switchTo(false)}><FolderOpen/>저장 폴더 선택</button>
          {info?.external&&<button onClick={()=>switchTo(true)}>기본 보관함으로</button>}
          <button onClick={()=>run(migrate)}><ArchiveRestore/>이전 나란히 가져오기</button>
        </div>
        <small>선택한 폴더에 보관함이 있으면 열고, 비어 있으면 현재 보관함을 복사합니다. 폴더를 전환하면 화면을 다시 불러옵니다.</small>
        {terms&&<details><summary>이전 용어집 확인</summary><pre>{terms}</pre><button onClick={merge}>새 용어만 추가하고 다시 열기</button></details>}
      </section>
      <section>
        <div className="row"><LockKeyhole/><b>암호화 백업</b><div className="grow"/>
          <button aria-pressed={task==='backup'} onClick={()=>secret('backup')}>백업 만들기</button>
          <button aria-pressed={task==='restore'} onClick={()=>secret('restore')}>복원</button></div>
        <small>보관함의 서지, 번역, 메모, 표시와 원고를 백업합니다. 원본 PDF와 구독 설정은 별도로 보관하세요. 복원 시 새 폴더에 열며 기존 자료를 덮어쓰지 않습니다.</small>
        {task&&<form onSubmit={e=>{e.preventDefault();void run(submit)}}>
          <input type="password" autoComplete="new-password" aria-label="백업 암호" placeholder="암호 8자 이상" value={password} onChange={e=>setPass(e.target.value)}/>
          {task==='backup'&&<input type="password" autoComplete="new-password" aria-label="암호 확인" value={again} placeholder="암호 다시 입력" onChange={e=>repeat(e.target.value)}/>}
          <button type="button" onClick={()=>secret('')}>취소</button>
          <button className="primary" disabled={!valid||task==='backup'&&password!==again}>{task==='backup'?'암호화하여 저장':'파일 선택 후 복원'}</button>
          <small>암호를 잊으면 백업을 열 수 없습니다. 암호화는 백업 파일에 적용됩니다.</small>
        </form>}
      </section>
      </>:<section>
        <label className="row"><ShieldCheck/><b>개인정보 보호 모드</b><div className="grow"/>
        <input type="checkbox" checked={privacy} onChange={e=>{
          const on=e.target.checked
          void run(async()=>{await reader.SetPrivacy(on);setPrivacy(on);if(on)clearHistory()})
        }}/></label>
        <small>새 구독 번역, 채팅, AI 초안, 외부 검색, 낭독 도구 다운로드와 업데이트 확인을 중지합니다. 설치된 음성으로 저장된 자료를 읽을 수 있습니다.</small>
        <small>낭독 도구는 PyPI와 Hugging Face에서 받습니다. AI 초안은 제목과 관련 원문을, 오디오북 학습 기능은 편집한 장별 원고를 선택한 AI 서비스로 보냅니다.</small>
        <div className="row"><ArrowUpCircle/><b>새 버전 알림</b><div className="grow"/>
          <button type="button" disabled={!updates||privacy} onClick={e=>{
            e.preventDefault();close();window.dispatchEvent(new Event('naranhi-update-check'))
          }}>지금 확인</button>
          <input type="checkbox" aria-label="새 버전 알림" checked={updates} onChange={e=>{
           const next=e.target.checked
           void run(async()=>{await reader.SetUpdateEnabled(next);toggle(next);window.dispatchEvent(new Event('naranhi-update-settings'))})
          }}/>
        </div>
        <small>앱을 열 때와 실행 중 하루 한 번 공식 배포를 확인합니다. Windows에서는 새 버전마다 시스템 알림도 한 번 보냅니다. 설치는 직접 선택합니다.</small>
        <small>논문 채팅을 쓰면 질문과 선택한 글, 관련 원문과 최근 대화를 선택한 AI 서비스에 보냅니다.</small>
        <small>문헌 분석은 선택한 글과 해당 쪽 원문을 선택한 AI에 보냅니다. 참고문헌 찾기는 논문과 참고문헌 DOI를 Crossref와 OpenAlex에 보내고, 개별 분석은 해당 논문의 제목과 공개 초록을, 초록 비교·분류는 질문을 만들 때 제목을 최대 40개까지 선택한 AI에 보냅니다. 분류 시작을 누르면 공개 초록과 제목, 분류 기준과 앞서 만든 그룹명을 보냅니다. 관련 연구를 찾을 때는 검색어와 논문 DOI로 학술 자료를 조회하고, 검색어와 각 논문의 제목·초록으로 AI 요약을 만듭니다.</small>
      </section>}
    </fieldset>
    {(busy||msg)&&<div className="storage-status" role="status">{busy?<><LoaderCircle className="spin"/> 처리 중…</>:msg}</div>}
  </div>
}
