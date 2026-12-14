import BugReport from './BugReport'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowRight, Bug, BookOpenText, Check, Download, Type, ShieldCheck, Database, LogIn, RefreshCw, Settings2, Settings, X } from 'lucide-react'
import { reader } from './bridge'
import type { Paper, Service, ServiceID } from './bridge'
import DataPanel from './DataPanel'
import type { Management } from './DataPanel'
import { useReadingPreferences } from './ReadingPreferences'
import disciplines from '../../internal/provider/disciplines.json'
import './settings.css'

declare const __SOURCE_REVISION__: string
const sourceRevision=typeof __SOURCE_REVISION__==='string'?__SOURCE_REVISION__:''

const categories=[
  ['translation','구독 및 번역',Settings2],
  ['type','글씨체',Type],
  ['storage','보관함 및 백업',Database],
  ['privacy','개인정보 및 업데이트',ShieldCheck],
  ['bug','버그 신고',Bug]
] as const
type Category=typeof categories[number][0]

export interface TranslationOptions {
  source:string
  target:string
  glossary:string
  discipline?:string
  specialty?:string
}
interface PagePreview {
  page:number
  body:string
  complete?:boolean
}
interface Progress {
  id:string
  service:ServiceID
  running:boolean
  stopped:boolean
  page:number
  whole?:boolean
  grouped?:boolean
  batchOnly?:boolean
  batchEnd?:number
  submitted?:number
  preview?:PagePreview[]
  total:number
  done:number
  skipped:number
  failed:number[]
  error:string
}

declare module './bridge' {
  interface Reader {
    ConfigureProvider(id:ServiceID, action:'login'|'install'): Promise<void>
    ReadingTranslation(id:string,page:number,service:ServiceID,opts:TranslationOptions):Promise<{body:string;service:ServiceID|'apple'|''}>
    TranslateWith(id:string,page:number,service:ServiceID,opts:TranslationOptions):Promise<string>
    StartBookAuto(id:string,service:ServiceID,opts:TranslationOptions):Promise<void>
    StartBookWithReferences(id:string,service:ServiceID,opts:TranslationOptions):Promise<void>
    StopTranslation():Promise<void>
    RetryPage(id:string,page:number,service:ServiceID,opts:TranslationOptions):Promise<void>
    TranslationProgress():Promise<Progress>
    ReadingPageNumbers(id:string,service:ServiceID,opts:TranslationOptions):Promise<number[]>
    ReadingPages(id:string,service:ServiceID,opts:TranslationOptions):Promise<Record<number,string>>
  }
}

const languageNames:Record<string,string>={
  ko:'한국어',en:'영어',ja:'일본어','zh-Hans':'중국어 간체','zh-Hant':'중국어 번체',
  de:'독일어',fr:'프랑스어',es:'스페인어',pt:'포르투갈어',it:'이탈리아어',ru:'러시아어',vi:'베트남어',
}
const defaults:TranslationOptions={source:'auto',target:'ko',glossary:''}
const preferenceKey='naranhi.translation.options'
const autoKey='naranhi.translation.auto'
const bookReferencesKey='naranhi.translation.bookReferences'
const runningBookKey='naranhi.translation.runningBook'
function clearRunningBook(){
  try{localStorage.removeItem(runningBookKey)}catch{/* Storage is unavailable. */}
}
// Only a digest goes into the restart marker. Include all normalized options,
// including terminology and academic context, but never the reading position.
async function bookDigest(scope:string){
  if(!crypto.subtle)return reader.MarkTranslationKey(scope)
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(scope))
  return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('')
}
const services:Service[]=[
  {id:'chatgpt',name:'ChatGPT',installed:false,ready:false},
  {id:'claude',name:'Claude',installed:false,ready:false},
]

function groupFor(id?:string) {
  return disciplines.find(group=>group.id===id || group.fields.some(field=>field.id===id))
}

// Keep the original preferences and cache key when automatic detection is selected.
function normalized({source,target,glossary,discipline,specialty}:TranslationOptions):TranslationOptions {
  const options:TranslationOptions={source,target,glossary}
  if(discipline)options.discipline=discipline
  if(specialty?.trim())options.specialty=specialty.trim()
  return options
}

function invalid(o:TranslationOptions) {
  if ((!Object.hasOwn(languageNames,o.source) && o.source!=='auto') ||
      !Object.hasOwn(languageNames,o.target) || o.source===o.target) return '원문과 번역 언어를 다르게 선택해 주세요.'
  if (typeof o.glossary!=='string' || new TextEncoder().encode(o.glossary).length>8192) return '용어집은 8KB 이내로 작성해 주세요.'
  const seen=new Set<string>()
  for(const line of o.glossary.split('\n')){
    if (!line.trim()) continue
    const i=line.indexOf('='), word=line.slice(0,i).trim()
    if(i<1 || !word || !line.slice(i+1).trim() || seen.has(word)) return '용어집에는 한 줄에 한 쌍씩 ‘원어 = 번역어’를 입력하고 중복된 원어를 지워 주세요.'
    seen.add(word)
  }
  if(o.discipline!==undefined && o.discipline!=='' && o.discipline!=='custom' && !groupFor(o.discipline))
    return '목록에서 학문 분야와 세부 전공을 다시 선택해 주세요.'
  if(o.discipline==='custom' || o.specialty!==undefined){
    if(typeof o.specialty!=='string' || !o.specialty.trim())return '세부 전공을 입력해 주세요.'
    if(o.discipline!=='custom' && (!o.discipline || groupFor(o.discipline)?.id!==o.discipline))
      return '세부 전공을 직접 입력하려면 학문 분야를 선택해 주세요.'
    if(/[\p{Cc}\p{Zl}\p{Zp}]/u.test(o.specialty) || [...o.specialty.trim()].length>60)
      return '세부 전공은 줄바꿈과 제어 문자 없이 60자 이내로 입력해 주세요.'
  }
  return ''
}
function readPreferences():TranslationOptions {
  try{
    const o=JSON.parse(localStorage.getItem(preferenceKey)??'null')
    if(o && !invalid(o))return normalized(o)
    // A discontinued field should not discard the user's glossary or languages.
    if(o){
      const previous={source:o.source,target:o.target,glossary:o.glossary}
      if(!invalid(previous))return previous
    }
  }catch { /* use defaults for malformed local settings */ }
  return defaults
}
function serviceName(id:ServiceID|'apple'){return id==='apple'?'Apple 번역':id==='chatgpt'?'ChatGPT':'Claude'}

function DisciplinePicker({value,onChange}:{value:TranslationOptions,onChange:(next:TranslationOptions)=>void}) {
  const group=groupFor(value.discipline)
  const field=group?.fields.find(item=>item.id===value.discipline)
  const custom=value.discipline==='custom'
  // An empty specialty marks an unfinished "직접 입력" draft. It cannot be saved.
  const manual=custom || value.specialty!==undefined
  const choose=(discipline:string,specialty?:string)=>onChange({...value,discipline:discipline||undefined,specialty})
  const count=[...(value.specialty?.trim()??'')].length
  const input=<label>세부 전공 직접 입력 <small>{count} / 60자</small>
    <input aria-label="세부 전공 직접 입력" required value={value.specialty??''}
      placeholder="예) 다문화 문해교육" aria-invalid={count>60}
      onChange={e=>onChange({...value,specialty:e.target.value})}/>
  </label>
  return <section className="ts-discipline" aria-labelledby="ts-discipline-heading">
    <h3 id="ts-discipline-heading">학문별 맥락</h3>
    <div className="ts-fields">
      <label>학문 분야
        <select aria-label="학문 분야" value={custom?'custom':group?.id??''}
          onChange={e=>choose(e.target.value)}>
          <option value="">자동 감지</option>
          {disciplines.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}
          <option value="custom">직접 입력</option>
        </select>
      </label>
      {custom?input:<label>세부 전공
        <select aria-label="세부 전공" disabled={!group} value={manual?'custom':field?.id??''}
          onChange={e=>{
            const id=e.target.value
            if(group)choose(id==='custom'||!id?group.id:id,id==='custom'?'':undefined)
          }}>
          <option value="">{group?'전체':'자동 감지'}</option>
          {group?.fields.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}
          {group && <option value="custom">직접 입력</option>}
        </select>
      </label>}
    </div>
    {!custom && manual && input}
    <p>{manual?'직접 입력한 전공에 맞춰 학술 용어를 번역합니다.':group?
      (field?.label??group.label)+' 분야에서 쓰는 용어와 표현을 적용합니다.':
      '원문에서 분야를 파악합니다. 교육학 → 교육공학·학습분석처럼 직접 지정할 수도 있습니다.'}
      <br/>내 용어집을 우선하며, 분야와 세부 전공별로 번역을 따로 저장합니다.</p>
  </section>
}

export function useTranslation(paper:Paper|undefined, loading:boolean, report:(e:unknown)=>void, enabled:boolean, restored=false, manage?:Management){
  const [category,setCategory]=useState<Category>('translation')
  const [saving,setSaving]=useState(false)
  const typography=useReadingPreferences()
  const [service,setService]=useState<ServiceID>(()=>localStorage.getItem('service')==='claude'?'claude':'chatgpt')
  const [options,setOptions]=useState(readPreferences)
  const [available,setAvailable]=useState(services)
  const [pendingChecks,setChecks]=useState<ServiceID[]>([])
  const checking=pendingChecks.includes(service)
  const [configuring,setConfiguring]=useState(false)
  const [setup,setSetup]=useState<{id:ServiceID;until:number}>()
  // Preserve a previous opt-out even after retiring the speed settings.
  const [auto]=useState(()=>localStorage.getItem(autoKey)!=='off')
  // Affects future book requests only. Keep the translation cache key stable.
  const [bookReferences,setBookReferences]=useState(()=>localStorage.getItem(bookReferencesKey)==='on')
  const [draftReferences,setDraftReferences]=useState(bookReferences)
  const [paused,setPaused]=useState(false)
  const [failed,setFailed]=useState('')
  const [approvedRestore,setApprovedRestore]=useState('')
  const [interrupted,setInterrupted]=useState(()=>localStorage.getItem(runningBookKey))
  const initialDocument=useRef('')
  const started=useRef('')
  const [manual,setManual]=useState('')
  const [progress,setProgress]=useState<Progress|null>(null)
  const [poll,setPoll]=useState(false)
  const [liveScope,setLiveScope]=useState('')
  const [handoff,setHandoff]=useState<PagePreview[]>()
  const [cache,setCache]=useState<{key:string;revision:number;body:string;service:ServiceID|'apple'|''}>({key:'',revision:0,body:'',service:''})
  const [completed,setCompleted]=useState<number[]>([])
  const [revision,setRevision]=useState(0)
  const dialog=useRef<HTMLDialogElement>(null)
  const [draft,setDraft]=useState(options)
  const [selected,setSelected]=useState(service)
  const choseService=useRef(false)
  const [notice,setNotice]=useState('')
  const [warning,setWarning]=useState('')
  const [glossary,setGlossary]=useState(false)
  const running=!!manual || poll
  const lock=useRef(false)
  const checkID=useRef(0)
  const checkBusy=useRef(false)
  const errorHandler=useRef(report)
  errorHandler.current=report
  const id=paper?.id??'', page=paper?.page??0, demo=id==='demo'
  const scope=JSON.stringify([id,service,options])
  const key=scope+'/'+page
  const ready=(id:ServiceID)=>!pendingChecks.includes(id) && available.find(s=>s.id===id)?.ready===true
  const activeProgress=progress?.id===id && progress.service===service ? progress : null
  const result=cache.key===key?cache.body:''
  // A preview is display-only. Never feed it to saved translations, annotations
  // or exports. In particular a late event may belong to the previous settings.
  const canPreview=enabled && !paused && !failed && !result && liveScope===scope &&
    !!activeProgress && !activeProgress.stopped && !activeProgress.error
  const live=canPreview && poll && activeProgress.running?activeProgress.preview:undefined
  const readingSaved=cache.key!==key || cache.revision!==revision
  const current=(item:PagePreview)=>item.page===page && !!item.body.trim()
  const preview=live?.find(current) ?? (canPreview && readingSaved?handoff?.find(current):undefined)
  useEffect(()=>{
    if(!canPreview || !readingSaved)setHandoff(undefined)
  },[canPreview,readingSaved])

  async function check(onlyMissing=false){
    if(!enabled || checkBusy.current)return
    const candidates=onlyMissing?available:services
    const pending=candidates.filter(s=>!s.ready).map(s=>s.id)
    if(!pending.length)return
    checkBusy.current=true
    const request=++checkID.current
    setChecks(pending)
    // Resolve the selected subscription independently. On first use, keep
    // the ChatGPT preference even if Claude finishes its local check first.
    const values=await Promise.all(candidates.map(async service=>{
      if(service.ready)return service
      let value=service
      try {value=await reader.ServiceStatus(service.id)}
      catch(e){if(request===checkID.current)errorHandler.current(e)}
      if(request===checkID.current){
        setAvailable(prev=>prev.map(s=>s.id===service.id?value:s))
        setChecks(prev=>prev.filter(id=>id!==service.id))
      }
      return value
    }))
    if(request!==checkID.current)return
    checkBusy.current=false
    const preferred=localStorage.getItem('service')
    if(!values.some(s=>s.ready && (!preferred || s.id===preferred)))setInterrupted(null)
    // Never override a saved choice, an unsaved choice in the dialog, or the
    // service used by a running, stopped or already completed book.
    if(!preferred && !choseService.current && !lock.current && !started.current){
      const connected=values.find(s=>s.id===selected && s.ready) ??
        (dialog.current?.open && setup?.id===selected?undefined:values.find(s=>s.ready))
      if(connected) {
        setService(connected.id)
        setSelected(connected.id)
      }
    }
    if(setup && (Date.now()>=setup.until || values.some(s=>s.id===setup.id && s.ready)))setSetup(undefined)
    setNotice('')
  }

  useEffect(()=>{
    if(enabled) void check()
    else {
      started.current=''
      setApprovedRestore('')
      setLiveScope('')
      checkID.current++
      checkBusy.current=false
      setSetup(undefined)
      setAvailable(services)
      setChecks([])
      if(lock.current){
        setPaused(true)
        void reader.StopTranslation().catch(errorHandler.current)
      }
    }
  },[enabled])

  // Installation and login finish in another window. Recheck on return and
  // briefly after setup, including when the browser never took focus.
  useEffect(()=>{
    if(!enabled || running || configuring || pendingChecks.length || (ready(service) && !setup))return
    let timer=0
    const schedule=(delay:number)=>{
      window.clearTimeout(timer)
      timer=window.setTimeout(()=>{if(!document.hidden)void check(true)},delay)
    }
    const onReturn=()=>{if(!document.hidden)schedule(180)}
    if(setup && Date.now()<setup.until)schedule(3000)
    window.addEventListener('focus',onReturn)
    document.addEventListener('visibilitychange',onReturn)
    return ()=>{
      window.clearTimeout(timer)
      window.removeEventListener('focus',onReturn)
      document.removeEventListener('visibilitychange',onReturn)
    }
  },[enabled,running,configuring,pendingChecks,service,available,setup])

  useEffect(()=>{
    if(id && !demo && !ready(service) && !running && !configuring)void check(true)
  },[id])

  useEffect(()=>{
    const refresh=()=>setRevision(v=>v+1)
    window.addEventListener('naranhi-region-saved',refresh)
    window.addEventListener('naranhi-imported',refresh)
    return ()=>{
      window.removeEventListener('naranhi-region-saved',refresh)
      window.removeEventListener('naranhi-imported',refresh)
    }
  },[])

  // Local reads remain available without a subscription and in privacy mode.
  useEffect(()=>{
    if(!id || demo){setCache({key:'',revision,body:'',service:''});return}
    let stale=false
    reader.ReadingTranslation(id,page,service,options).then(saved=>{
      if(!stale)setCache({key,revision,...saved})
    }).catch(e=>{if(!stale){setCache({key,revision,body:'',service:''});errorHandler.current(e)}})
    return ()=>{stale=true}
  },[key,revision])
  useEffect(()=>{
    let stale=false
    if(!id || demo){setCompleted([]);return}
    reader.ReadingPageNumbers(id,service,options).then(saved=>{
      if(!stale)setCompleted(saved)
    }).catch(e=>{if(!stale){setCompleted([]);errorHandler.current(e)}})
    return ()=>{stale=true}
  },[scope,revision])
  useEffect(()=>{setProgress(null);setLiveScope('');setCompleted([]);setPaused(false);setFailed('')},[scope])
  useEffect(()=>{started.current='';setApprovedRestore('')},[id])

  useEffect(()=>{
    if(!poll)return
    let stale=false,timer=0,previous:Progress|undefined
    let reading=false,queued=false,snapshot=''
    async function tick(){
      if(stale)return
      clearTimeout(timer)
      // Events only signal that the backend may have changed. Coalesce any
      // burst during a pending lookup into one fresh read, in order.
      if(reading){queued=true;return}
      reading=true
      try{
        const next=await reader.TranslationProgress()
        if(stale)return
        const value=JSON.stringify(next)
        if(snapshot!==value){snapshot=value;setProgress(next)}
        if(previous?.done!==next.done || !next.running){
          // Saving clears the group's previews. Keep its latest paragraphs on
          // screen until the local read resolves, even if events coalesced.
          if(previous?.preview?.length && !next.error && !next.stopped)setHandoff(previous.preview)
          setRevision(v=>v+1)
        }
        previous=next
        if(next.running){
          reading=false
          if(queued){queued=false;void tick()}
          else timer=window.setTimeout(tick,650)
          return
        }
        if(next.error)errorHandler.current(next.error)
      }catch(e){
        if(stale)return
        setFailed(String(e))
        errorHandler.current(e)
        void reader.StopTranslation().catch(errorHandler.current)
      }
      stale=true
      lock.current=false
      setPoll(false)
    }
    const off=window.runtime?.EventsOn?.('translation-progress',tick)
    void tick()
    return ()=>{stale=true;clearTimeout(timer);off?.()}
  },[poll])

  // Start once per document and saved settings, never on page turns.
  // The backend verifies the active document and each page's cache again.
  const connected=ready(service)
  // Reference sharing must match before a paid request resumes. Keep
  // legacy restart markers valid with sharing off and retain saved pages.
  const restartScope=bookReferences?scope+'|bookReferences':scope
  // Consume a restart marker once, only for the first document restored at
  // startup. Browsing the library, changing settings or turning off privacy
  // later must never re-authorize a previous document.
  useEffect(()=>{
    if(!interrupted || loading)return
    if(!enabled || !auto || !restored || !id || demo || running || paused ||
       (initialDocument.current && initialDocument.current!==id)){
      setInterrupted(null)
      return
    }
    initialDocument.current=id
    if(checking || !connected)return
    let stale=false
    void bookDigest(restartScope).then(hash=>{
      if(!stale && hash===interrupted)setApprovedRestore(id)
    }).catch(()=>{}).finally(()=>{if(!stale)setInterrupted(null)})
    return ()=>{stale=true}
  },[interrupted,loading,enabled,auto,restored,restartScope,running,paused,checking,connected])
  // This marker outlives an app exit, but not a stop, failure, completion,
  // provider change, page-only retry or library replacement.
  const runningBook=!!(enabled && !paused && poll && liveScope===scope && activeProgress?.whole &&
    activeProgress.running && !activeProgress.stopped && !activeProgress.error)
  useEffect(()=>{
    if(!runningBook){clearRunningBook();return}
    let stale=false
    void bookDigest(restartScope).then(hash=>{
      if(!stale)localStorage.setItem(runningBookKey,hash)
    }).catch(()=>{/* A book can still translate without restart support. */})
    return ()=>{stale=true}
  },[runningBook,restartScope])
  const awaitingChoice=restored && approvedRestore!==id
  useEffect(()=>{
    if(awaitingChoice || !auto || !enabled || !id || demo || paused || loading || checking || !connected ||
      running || lock.current || started.current===scope || (dialog.current?.open && selected!==service))return
    started.current=scope
    void begin()
  },[scope,auto,enabled,paused,loading,checking,connected,running,awaitingChoice,selected])

  async function switchTo(next:Category){
    if(saving||next===category)return
    try{
      if(next==='storage'&&manage&&!await manage.ready())return
      setCategory(next)
    }catch(e){report(e)}
  }
  function show(){
    choseService.current=false
    setCategory('translation')
    setDraft(options)
    setDraftReferences(bookReferences)
    setSelected(service)
    setWarning('')
    setNotice('')
    setGlossary(false)
    dialog.current?.showModal()
  }

  async function configure(s:Service){
    if(!enabled || configuring || s.ready)return
    // On first setup the dialog may be saved before the CLI finishes.
    if(!ready(service) && !started.current && !choseService.current && !localStorage.getItem('service'))setSelected(s.id)
    setConfiguring(true)
    setWarning('')
    try{
      await reader.ConfigureProvider(s.id,s.installed?'login':'install')
      setSetup({id:s.id,until:Date.now()+120000})
      setNotice('설치나 로그인을 마치고 돌아오면 연결을 다시 확인합니다.')
    }catch(e){setWarning(String(e))}
    finally {setConfiguring(false)}
  }

  function apply(){
    const issue=invalid(draft)
    if(issue){setWarning(issue);return false}
    const next=normalized(draft)
    try{
      localStorage.setItem(preferenceKey,JSON.stringify(next))
      localStorage.setItem('service',selected)
      localStorage.setItem(bookReferencesKey,draftReferences?'on':'off')
    }catch{
      setWarning('이 기기에서 번역 설정을 저장할 수 없습니다.')
      return false
    }
    if(selected!==service || JSON.stringify(options)!==JSON.stringify(next)){
      started.current=''
      setPaused(false)
      setApprovedRestore(id)
      if(lock.current) void reader.StopTranslation().catch(errorHandler.current)
    }
    setOptions(next)
    setService(selected)
    setBookReferences(draftReferences)
    return true
  }

  async function translate(){
    if(!id || demo || lock.current || loading || !enabled)return
    if(!ready(service)){show();return}
    lock.current=true
    setManual(key)
    try{await reader.TranslateWith(id,page,service,options)}
    catch(e){report(e)}
    finally{lock.current=false;setRevision(v=>v+1);setManual('')}
  }

  async function begin(number=0,svc=service,opts=options){
    if(!enabled || !id || demo || loading || lock.current)return
    if(!ready(svc)){show();setWarning('선택한 구독 서비스의 연결을 확인해 주세요.');return}
    lock.current=true
    setLiveScope(JSON.stringify([id,svc,opts]))
    setFailed('')
    setWarning('')
    try{
      if(number)await reader.RetryPage(id,number,svc,opts)
      else if(bookReferences)await reader.StartBookWithReferences(id,svc,opts)
      else await reader.StartBookAuto(id,svc,opts)
      setProgress(null)
      setPoll(true)
    }catch(e){
      lock.current=false
      setFailed(String(e))
      if(dialog.current?.open)setWarning(String(e))
      else report(e)
    }
  }
  function resume(svc=service,opts=options){
    if(lock.current || !enabled || loading || !id || demo)return
    started.current=JSON.stringify([id,svc,opts])
    setPaused(false)
    setApprovedRestore(id)
    void begin(0,svc,opts)
  }
  async function pause(){
    clearRunningBook()
    setPaused(true)
    try{await reader.StopTranslation()}catch(e){setWarning(String(e))}
  }

  const issue=failed || activeProgress?.error
  const action=!id || demo || !enabled?'idle':running || checking || loading?'waiting':
    !connected?'connect':issue?'retry':paused || activeProgress?.stopped?'paused':
    !auto?'manual':awaitingChoice?'restored':started.current!==scope || !activeProgress?'waiting':'idle'
  // The queue position and the saved-page count differ when reopening a
  // partially translated paper, especially after changing subscriptions.
  const queuedPage=poll && activeProgress?.running?activeProgress.page:0
  const whole=poll && activeProgress?.running && activeProgress.whole
  const book=activeProgress?.grouped?activeProgress:null
  // The group starts at book.page, but the stream may be several pages ahead.
  // Follow the live page only when the reader explicitly jumps to it.
  const latest=enabled && !paused && !failed && poll && liveScope===scope && book?.running &&
    !book.stopped && !book.error ? book.preview?.at(-1)?.page : undefined
  const previewPage=latest && latest!==page && latest>0 && latest<=(paper?.pages??0)?latest:0
  const counts=book?book.done+'쪽 번역 · '+book.skipped+'쪽 제외':''
  const group=book?.batchEnd && book.batchEnd!==book.page?book.page+'~'+book.batchEnd:queuedPage
  const resultService=cache.key===key && cache.service || service
  const cli=service==='chatgpt'?'Codex':'Claude Code'
  const status=manual?page+'쪽 번역 중':whole && book && book.submitted?
    (book.batchOnly?'묶음 완료 후 표시 · ':'')+group+'쪽 번역 중 · '+counts:whole?
    (activeProgress?.submitted?activeProgress.submitted+'쪽 한 번에 번역 중':'번역 준비 중 '+queuedPage+' / '+paper?.pages+'쪽'):
    queuedPage?queuedPage+'쪽 번역 중':poll?'번역 준비 중':
    issue?(book?book.page+'쪽 번역 확인 필요':'번역 확인 필요'):
    paused || activeProgress?.stopped?'번역 일시정지':
    book && book.done+book.skipped===book.total?'전체 번역 완료 · '+counts:
    action==='connect' && !completed.length?cli+(available.find(s=>s.id===service)?.installed?' 로그인 확인 필요':' 설치 확인 필요'):
    completed.length?completed.length+'쪽 번역됨':
    action==='waiting' && auto?'자동 번역 대기 중':''
  const settings=<>
    <button className="icon translation-settings-trigger" title="설정" aria-label="설정" onClick={show}><Settings/></button>
    {createPortal(<dialog className="translation-settings" ref={dialog} aria-labelledby="translation-heading"
      onCancel={event=>{if(saving)event.preventDefault()}} onClose={()=>{choseService.current=false;setSelected(service);setCategory('translation')}}
      onKeyDown={e=>e.stopPropagation()}>
      <div className="ts-title"><Settings/><h2 id="translation-heading">설정</h2>
        {sourceRevision && <small title="이 화면을 빌드한 Git 커밋">빌드 {sourceRevision}</small>}
        <button className="icon" disabled={saving} aria-label="설정 닫기" onClick={()=>dialog.current?.close()}><X/></button>
      </div>
      <div className="ts-layout">
        <nav aria-label="설정 카테고리">
          {categories.map(([id,label,Icon])=><button key={id} aria-pressed={id===category} disabled={saving}
            onClick={()=>switchTo(id)}><Icon/>{label}</button>)}
        </nav>
        <div className="ts-body" key={category}>
          {category==='bug'?<BugReport enabled={enabled} onBusy={setSaving}/>:category==='type'?typography:category!=='translation'?
            manage&&<DataPanel {...manage} onBusy={setSaving} onReload={clearRunningBook} section={category} close={()=>dialog.current?.close()}/>:<>
        <div className="ts-row">
          <b>구독 연결</b>
          <button className="ts-check" onClick={()=>void check()} disabled={!enabled || !!pendingChecks.length || configuring}>
            <RefreshCw className={pendingChecks.length?'spin':''}/>{pendingChecks.length?'확인 중':'다시 확인'}
          </button>
        </div>
        <div className="ts-providers">
          {available.map(s=><div key={s.id} className={'ts-provider'+(selected===s.id?' chosen':'')}>
            <button className="ts-choice" aria-pressed={s.id===selected} onClick={()=>{choseService.current=true;setSelected(s.id)}}>
              <span className="ts-radio">{selected===s.id && <Check/>}</span>
              <span><b>{s.name}</b><small>{s.id==='chatgpt'?'Codex':'Claude Code'} · {!enabled?'확인 중지':pendingChecks.includes(s.id)?'확인 중':s.ready?'연결됨':s.installed?'로그인 필요':'설치 필요'}</small></span>
            </button>
            {!s.ready && enabled && !pendingChecks.includes(s.id) && <button className="ts-connect" disabled={configuring || running}
              onClick={()=>configure(s)}>{s.installed?<LogIn/>:<Download/>}{s.installed?'로그인':'설치'}</button>}
          </div>)}
        </div>
        <p>{enabled?notice||'공식 프로그램에서 구독 계정으로 로그인하세요. 나란히는 비밀번호나 API 키를 보관하지 않습니다.':
          '보호 모드를 끄면 구독 서비스를 사용할 수 있습니다.'}</p>
        <div className="ts-languages">
          <label>원문 언어<select value={draft.source} onChange={e=>setDraft({...draft,source:e.target.value})}>
            <option value="auto">자동 감지</option>
            {Object.entries(languageNames).map(([code,name])=><option key={code} value={code}>{name}</option>)}
          </select></label><ArrowRight/>
          <label>번역 언어<select value={draft.target} onChange={e=>setDraft({...draft,target:e.target.value})}>
            {Object.entries(languageNames).map(([code,name])=><option key={code} value={code}>{name}</option>)}
          </select></label>
        </div>
        <button className="ts-glossary" aria-expanded={glossary} onClick={()=>setGlossary(!glossary)}>
          <BookOpenText/>내 용어집 <span>{draft.glossary.split('\n').filter(v=>v.trim()).length}개</span><span>{glossary?'접기':'편집'}</span>
        </button>
        {glossary && <>
            {draft.target==='ko' && <p>통용되는 학술어를 우선합니다. 새로 만든 용어에 한국어 표기가 없으면 ‘에이전티비즘(Agentivism)’처럼 발음과 원어를 함께 적습니다. 내 용어집에 등록한 표현을 가장 먼저 적용합니다.</p>}
          <textarea aria-label="내 용어집" rows={4} spellCheck={false}
            placeholder={'event log = 이벤트 로그\nlearning analytics = 학습 분석'}
            value={draft.glossary} onChange={e=>setDraft({...draft,glossary:e.target.value})}/>
          <p>한 줄에 한 쌍씩 원어 = 번역어로 입력하세요. 해당 쪽에 등장하는 용어만 번역 서비스에 보냅니다.</p>
        </>}
        <DisciplinePicker value={draft} onChange={value=>{setDraft(value);setWarning('')}}/>
        <label className="ts-book-references">
          <input type="checkbox" aria-describedby="book-references-help" checked={draftReferences}
            disabled={running} onChange={e=>setDraftReferences(e.target.checked)}/>
          앞 장의 인용 문헌 활용
        </label>
        <p id="book-references-help">
          전체 번역 시 저자·연도나 DOI가 일치하는 참고문헌을 발췌해 선택한 AI에 쪽당 최대 4개까지 보냅니다. 외부 검색 없이 미번역 본문에만 적용합니다.
          {running&&' 번역을 중단한 뒤 변경할 수 있습니다.'}
        </p>
        {(warning || issue) && <p role="alert" className="ts-warning">{warning || issue}</p>}
          </>}
        </div>
      </div>
      <div className="ts-footer">
        {category==='type'&&<small>이 기기에 자동 저장</small>}
        <button disabled={saving} onClick={()=>dialog.current?.close()}>닫기</button>
        {(category==='translation'||selected!==service||bookReferences!==draftReferences||JSON.stringify(options)!==JSON.stringify(draft))&&
          <button className="primary" disabled={saving} onClick={()=>{if(apply())dialog.current?.close();else setCategory('translation')}}>설정 저장</button>}
      </div>
    </dialog>,document.body)}
  </>
  return {
    settings, service, connected, resultService, options, running, status, queuedPage, completed, auto, action, pause, show, resume:()=>resume(),
    result, preview, previewPage, bookReferences, revision, savedReady:cache.key===key,
    pending:manual===key || !!preview || (!result && poll && (!!whole || activeProgress?.page===page)),
    busy:running || checking || loading || !enabled || (!demo && cache.key!==key),
    provider:cache.key===key && cache.body && !cache.service?'원문 유지':serviceName(resultService),
    target:demo?'한국어':languageNames[options.target],
    translate,
    retry:(number:number)=>begin(number),
  }
}
