import {useEffect, useLayoutEffect, useRef, useState} from 'react'
import {createPortal} from 'react-dom'
import {ArrowLeft, ArrowRight, AudioLines, Check, Download, FolderOpen, FileAudio2, Headphones, LoaderCircle, Maximize2, Minimize2, Play, X} from 'lucide-react'
import {reader, type Paper} from './bridge'
import type {TranslationOptions, useTranslation} from './Settings'
import {sampleText} from './sample'
import {compileScript, pageRanges, type ScriptPage} from './audioScript'
import AudioPlayer, {type AudioBook} from './AudioPlayer'
import './audiobook.css'

type SavedBook=AudioBook & {folder:string}
type AudioStatus={ready:boolean,hasModel:boolean,private:boolean,message:string}
type Progress={done:number,total:number,chapter:string}
type Plan={titles:string[],sentences:number,studyCount:number}
type Request={title:string,text:string,voice:string,language:string,speed:number,clean:boolean}
declare module './bridge' {
  interface Reader {
    AudiobookStatus():Promise<AudioStatus>
    SetupAudiobook():Promise<void>
    SampleAudiobook(voice:string,speed:number,language:string):Promise<string>
    AudiobookPage(id:string,page:number,service:ServiceID,opts:TranslationOptions,translated:boolean):Promise<string>
    PreviewAudiobook(request:Request):Promise<Plan>
    CreateAudiobook(id:string,request:Request,studyService:string):Promise<SavedBook|null>
    AudiobookProgress():Promise<Progress>
    CancelAudiobook():Promise<void>
    OpenAudiobook():Promise<SavedBook|null>
    RevealAudiobook(id:string):Promise<void>
    AudiobookChapter(id:string,index:number):Promise<string>
  }
}

const languages:Record<string,string>={auto:'자동 (한·영·일)',ko:'한국어',en:'영어',ja:'일본어',
  de:'독일어',fr:'프랑스어',es:'스페인어',pt:'포르투갈어',it:'이탈리아어',ru:'러시아어',vi:'베트남어'}
const voices=['F1','F2','F3','F4','F5','M1','M2','M3','M4','M5']
const speeds=[.8,.9,1,1.1,1.2,1.3,1.4,1.5]
const voiceKey='naranhi.audiobook.voice'
function preferredVoice(){
  try{
    const saved=JSON.parse(localStorage.getItem(voiceKey)||'null')
    if(voices.includes(saved?.voice)&&speeds.includes(saved.speed)){
      return {voice:String(saved.voice),speed:Number(saved.speed)}
    }
  }catch{ /* Use defaults when storage is unavailable. */ }
  return {voice:'F1',speed:1}
}
type Task='check'|'setup'|'read'|'sample'|'create'|'open'
const taskText:Record<Task,string>={check:'낭독 도구 확인 중',setup:'낭독 도구 준비 중',read:'원고를 불러오는 중',
  sample:'목소리 준비 중',create:'저장 위치 선택 후 음성을 만듭니다.',open:'오디오북 폴더 선택 중'}
type Props={paper:Paper,listening?:boolean,onShow?:()=>void,tr:ReturnType<typeof useTranslation>}

export default function Audiobook({paper,tr,onShow,listening}:Props){
  const dialog=useRef<HTMLDialogElement>(null)
  const stopped=useRef(false)
  const [display,setDisplay]=useState<'closed'|'full'|'mini'>('closed')
  const mini=display==='mini',visible=display!=='closed'
  const [runtime,setRuntime]=useState<AudioStatus>()
  const [task,setTask]=useState<Task>()
  const [progress,setProgress]=useState<Progress>()
  const [error,setError]=useState('')
  const [book,setBook]=useState<SavedBook>()
  const [study,setStudy]=useState(false)
  const [plan,setPlan]=useState<Plan>()
  const [previewError,setPreviewError]=useState('')
  const [draft,setDraft]=useState<ReturnType<typeof compileScript>>()
  const [translated,setTranslated]=useState(true)
  const [scope,setScope]=useState<'all'|'page'|'range'>('all')
  const [first,setFirst]=useState(1)
  const [last,setLast]=useState(paper.pages)
  const [initial]=useState(preferredVoice)
  const [voice,setVoice]=useState(initial.voice)
  const [speed,setSpeed]=useState(initial.speed)
  const [clean,setClean]=useState(true)
  const [language,setLanguage]=useState('auto')
  const [sample,setSample]=useState('')
  const demo=paper.id==='demo'
  const start=scope==='page'?paper.page:scope==='range'?first:1
  const end=scope==='page'?paper.page:scope==='range'?last:paper.pages
  const sourceLanguage=translated?(demo?'ko':tr.options.target):tr.options.source
  const supported=!sourceLanguage.startsWith('zh')
  const cancelable=task && !['check','open'].includes(task)

  useEffect(()=>{
    if(listening&&book)setDisplay('closed')
  },[listening,book])

  const canStudy=!demo&&!runtime?.private&&!!plan&&plan.studyCount>0&&plan.studyCount<=20
  const serviceName=tr.service==='claude'?'Claude':'ChatGPT'

  useEffect(()=>{
    setPlan(undefined);setPreviewError('')
    if(!draft?.text.trim())return
    let active=true
    const timer=setTimeout(()=>{
      reader.PreviewAudiobook({title:'미리보기',text:draft.text,language,clean,voice:'F1',speed:1})
        .then(result=>{if(active)setPlan(result)})
        .catch(e=>{if(active)setPreviewError(String(e))})
    },350)
    return ()=>{clearTimeout(timer);active=false}
  },[draft,clean,language])

  useLayoutEffect(()=>{
    const d=dialog.current!
    if(d.open)d.close()
    if(display==='full')d.showModal()
    if(display==='mini')d.show()
  },[display])

  useEffect(()=>{
    if(task!=='setup'&&task!=='create')return
    let active=true
    const timer=setInterval(async()=>{
      try{
        const p=await reader.AudiobookProgress()
        if(active&&p.chapter)setProgress(p)
      }catch{ /* A progress read cannot interrupt synthesis. */ }
    },600)
    return ()=>{active=false;clearInterval(timer)}
  },[task])

  async function run(kind:Task,work:()=>Promise<void>){
    if(task)return
    setError('');setProgress(undefined);setSample('');setTask(kind);stopped.current=false
    try{await work()}catch(e){
      if(kind==='create')setDisplay('full')
      if(!stopped.current)setError(String(e))
      if(kind==='setup'||kind==='create'||kind==='sample'){
        try{setRuntime(await reader.AudiobookStatus())}catch{ /* preserve the first error */ }
      }
    }finally{setTask(undefined);setProgress(undefined)}
  }

  function show(){
    onShow?.()
    setDisplay('full')
    if(book||task)return
    prepare()
  }
  function prepare(){
    setBook(undefined);setRuntime(undefined)
    setTranslated(demo||tr.completed.length>0)
    setScope('all');setFirst(1);setLast(paper.pages)
    run('check',async()=>setRuntime(await reader.AudiobookStatus()))
  }
  function close(){
    if(task)return
    setSample('');setDisplay('closed');setDraft(undefined);setError('')
  }
  function cancel(){
    stopped.current=true
    if(task!=='read')reader.CancelAudiobook().catch(e=>setError(String(e)))
  }
  function openBook(){
    run('open',async()=>{
      const saved=await reader.OpenAudiobook()
      if(saved){setBook(saved);setDraft(undefined)}
    })
  }

  function read(){
    run('read',async()=>{
      if(!Number.isInteger(start)||!Number.isInteger(end)||start<1||end>paper.pages||start>end)throw Error('읽을 쪽 범위를 확인해 주세요.')
      const pages:ScriptPage[]=[]
      let size=0
      const encoder=new TextEncoder()
      for(let page=start;page<=end;page++){
        if(stopped.current)return
        setProgress({done:page-start,total:end-start+1,chapter:page+'쪽 확인 중'})
        const text=translated&&demo?sampleText(page):
          await reader.AudiobookPage(paper.id,page,tr.service,tr.options,translated)
        size+=encoder.encode(text).length
        if(size>2*1024*1024)throw Error('원고가 2MB를 넘습니다. 쪽 범위를 나눠 주세요.')
        pages.push({page,text})
      }
      if(stopped.current)return
      const script=compileScript(pages,translated&&demo)
      if(!script.count)throw Error(translated?'선택한 쪽에 저장된 번역이 없습니다. 원문을 선택하거나 먼저 번역해 주세요.':
        '읽을 본문이 없습니다. 스캔 문서는 먼저 문자 인식을 완료해 주세요.')
      setLanguage(Object.hasOwn(languages,sourceLanguage)?sourceLanguage:'auto')
      setStudy(false);setDraft(script)
    })
  }

  function create(){
    if(!draft)return
    run('create',async()=>{
      const where=scope==='all'?'':start===end?' · '+start+'쪽':' · '+start+'–'+end+'쪽'
      const title=(paper.title||'논문').slice(0,250)+' · '+(translated?tr.target+' 번역':'원문')+where
      const result=await reader.CreateAudiobook(paper.id,{title,text:draft.text,language,voice,speed,clean},
        canStudy&&study?tr.service:'')
      if(result){
        try{localStorage.setItem(voiceKey,JSON.stringify({voice,speed}))}catch{ /* optional */ }
        setBook(result);setDraft(undefined)
      }else setDisplay('full')
    })
  }

  return <>
    <button onClick={show} title="오디오북 파일 저장 · 열기" aria-label="오디오북"><FileAudio2/><span>오디오북 파일</span></button>
    {createPortal(<dialog ref={dialog} className={'reader-dialog audiobook'+(mini?' audio-mini':'')}
      aria-label="오디오북" onCancel={e=>{e.preventDefault();close()}}>
      <div className="ab-header">
        {!mini&&<><Headphones/><h2>오디오북</h2></>}
        <div className="grow"/>
        {(book||task==='create'&&progress)&&<button className="ab-toggle" onClick={()=>setDisplay(mini?'full':'mini')}
          aria-label={mini?'플레이어 펼치기':book?'읽으며 듣기':'창 접기'} title={mini?'플레이어 펼치기':book?'읽으며 듣기':'창 접기'}>
          {mini?<Maximize2/>:<><Minimize2/>{book?'읽으며 듣기':'창 접기'}</>}</button>}
        <button className="icon" disabled={!!task} onClick={close} title="닫기" aria-label="오디오북 닫기"><X/></button>
      </div>
      {visible&&<><div className="ab-title" title={book?.title||paper.title}>{book?.title||paper.title}</div>
      {book?<><AudioPlayer book={book} compact={mini} loadAudio={i=>reader.AudiobookChapter(book.id,i)}/>
        {!mini&&<><p className="ab-note"><Check/><span>{book.folder}</span><button onClick={()=>reader.RevealAudiobook(book.id).catch(e=>setError(String(e)))}>폴더 보기</button></p>
          <div className="ab-actions">
            <button disabled={!!task} onClick={openBook}><FolderOpen/>다른 책 열기</button>
            <button disabled={!!task} onClick={prepare}>새로 만들기</button>
          </div></>}
      </>:!mini&&<>
      {runtime&&!runtime.ready?<div className="ab-install">
        <strong>{runtime.message}</strong>
        <p>64비트 Python 3.11~3.13이 필요합니다. 처음 한 번 PyPI에서 낭독 도구를 전용 폴더에 설치합니다.
          {runtime.hasModel?' 이 기기의 음성 모델을 사용합니다.':' Hugging Face에서 Supertonic 3 모델도 받습니다(약 400MB).'}</p>
        {runtime.private&&<p className="failure">개인정보 보호 모드에서는 설치할 수 없습니다. 설치 후에는 보호 모드에서도 들을 수 있습니다.</p>}
      </div>:runtime?.ready&&!draft?<fieldset className="ab-fields" disabled={!!task}>
        <div className="ab-pair"><label>읽을 내용
          <select value={translated?'translation':'source'} onChange={e=>{setTranslated(e.target.value==='translation');setError('')}}>
            <option value="translation">저장된 번역 · {tr.target}</option><option value="source">원문</option>
          </select></label>
          <label>쪽 범위<select value={scope} onChange={e=>{setScope(e.target.value as typeof scope);setError('')}}>
            <option value="all">전체 {paper.pages}쪽</option><option value="page">현재 {paper.page}쪽</option>
            <option value="range">직접 지정</option>
          </select></label>
        </div>
        {scope==='range'&&<div className="ab-pair">
          <label>시작 쪽<input type="number" min={1} max={paper.pages} value={first||''} onChange={e=>setFirst(Number(e.target.value))}/></label>
          <label>끝 쪽<input type="number" min={1} max={paper.pages} value={last||''} onChange={e=>setLast(Number(e.target.value))}/></label>
        </div>}
        <div className="ab-info">{translated?'번역이 있는 쪽만 순서대로 읽습니다. 새로 번역하지 않습니다.':'PDF의 원문과 저장된 문자 인식 결과를 사용합니다.'}
          <br/>원고를 확인한 뒤 목소리와 속도를 고를 수 있습니다.</div>
        {!supported&&<div className="failure">중국어는 이 모델에서 지원하지 않습니다. 다른 언어의 원고를 선택해 주세요.</div>}
      </fieldset>:draft&&<fieldset className="ab-fields" disabled={!!task}>
        <div className="ab-count"><b>{translated?'번역':'원문'} {draft.count}쪽</b> · {draft.text.length.toLocaleString()}자
          <span>여기서 고친 내용은 낭독에만 쓰입니다.</span></div>
        {draft.skipped.length>0&&<div className="ab-warning">{translated?'번역이':'텍스트가'} 없는 {draft.skipped.length}쪽 제외 ({pageRanges(draft.skipped)}쪽)</div>}
        <textarea aria-label="낭독 원고" value={draft.text} onChange={e=>{setDraft({...draft,text:e.target.value});setStudy(false)}} spellCheck={false}/>
        <label className="ab-clean"><input type="checkbox" checked={clean} onChange={e=>{setClean(e.target.checked);setStudy(false)}}/>
          참고문헌 이후, 표 행, 괄호 인용과 각주 표시 건너뛰기</label>
        {plan?<details className="ab-plan"><summary>{plan.titles.length}개 장 · {plan.sentences.toLocaleString()}문장</summary>
          <ol>{plan.titles.map((title,i)=><li key={i}>{title}</li>)}</ol></details>:
          <div className={previewError?'failure':'ab-count'} role="status">{previewError||(draft.text.trim()?'장을 나누는 중…':'읽을 원고를 입력해 주세요.')}</div>}
        <div className="ab-voice">
          <label>언어<select value={language} onChange={e=>{setLanguage(e.target.value);setSample('')}}>
            {Object.entries(languages).map(([key,name])=><option key={key} value={key}>{name}</option>)}
          </select></label>
          <label>목소리<select value={voice} onChange={e=>{setVoice(e.target.value);setSample('')}}>
            {voices.map(v=><option key={v} value={v}>{v[0]==='F'?'여성':'남성'} {v}</option>)}
          </select></label>
          <label>낭독 속도<select value={speed} onChange={e=>{setSpeed(Number(e.target.value));setSample('')}}>
            {speeds.map(v=><option key={v} value={v}>{v}배</option>)}
          </select></label>
          <button className="ab-preview" onClick={()=>run('sample',async()=>{
            const data=await reader.SampleAudiobook(voice,speed,language)
            if(!stopped.current)setSample(data)
          })}><Play/>미리 듣기</button>
        </div>
        {sample&&<audio controls autoPlay src={sample} aria-label="목소리 예시"/>}
        {!demo&&<div className="ab-study">
          <label className="ab-clean"><input type="checkbox" disabled={!canStudy} checked={canStudy&&study}
            onChange={e=>setStudy(e.target.checked)}/>한국어 사전 질문·요약·퀴즈 추가 ({serviceName})</label>
          {runtime?.private?<small>개인정보 보호 모드에서는 학습 질문을 만들 수 없습니다.</small>:
            plan&&plan.studyCount===0?<small>‘제목과 요약’을 제외하고 본문 글자가 120자 이상인 장이 필요합니다.</small>:
            plan&&plan.studyCount>20?<small>질문을 만들려면 본문을 20개 장 이하로 나눠 주세요.</small>:
            canStudy&&study&&<div className="ab-warning">만들기를 누르면 본문 {plan.studyCount}개 장을 {serviceName}에 보냅니다.
              장마다 구독 사용량이 차감될 수 있습니다. 생성된 내용은 원문과 대조해 주세요.</div>}
        </div>}
        <div className="ab-info">저장 위치를 고르면 새 폴더에 장별 MP3, 자막과 듣기 페이지(index.html)를 저장합니다.</div>
      </fieldset>}
      <div className="ab-note"><AudioLines/>Supertonic 3 AI 음성 · {canStudy&&study?'음성은 이 기기에서 만듭니다.':'원고는 이 기기에서 처리합니다.'}</div>
      {!task&&<div className="ab-actions">
        {draft?<button onClick={()=>{setDraft(undefined);setSample('');setError('')}}><ArrowLeft/>범위 다시 선택</button>:
          <button onClick={openBook}><FolderOpen/>저장한 책 열기</button>}
        {runtime?.ready?draft?<button className="primary" disabled={!plan||!draft.text.trim()} onClick={create}><Download/>오디오북 만들기</button>:
          <button className="primary" disabled={!supported} onClick={read}>원고 확인<ArrowRight/></button>:
          runtime?<button className="primary" disabled={runtime.private}
            onClick={()=>run('setup',async()=>{await reader.SetupAudiobook();setRuntime(await reader.AudiobookStatus())})}><Download/>낭독 도구 설치</button>:
            <button onClick={show}>다시 확인</button>}
      </div>}</>}
      {task&&<div className="ab-working" role="status">
        <LoaderCircle className="spin"/><span>{progress?.chapter||taskText[task]}</span>
        {!!progress?.total&&<b>{progress.done} / {progress.total}</b>}
        {cancelable&&!mini&&<button onClick={cancel}>작업 취소</button>}
        {!!progress?.total&&<progress value={progress.done} max={progress.total}/>}
      </div>}
      {error&&<div className="failure ab-error" role="alert">{error.replace(/^Error: /,'')}</div>}
      </>}
    </dialog>,document.body)}
  </>
}
