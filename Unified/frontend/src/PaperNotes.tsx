import {useEffect,useRef,useState} from 'react'
import {Check,ChevronRight,Download,Quote,Sparkles,Square,X} from 'lucide-react'
import {reader,registerWriteGuard,trackWrite,type Paper,type ServiceID} from './bridge'
import {requestPaperDraft} from './Chat'
import {ResearchQueue} from './researchQueue'
import {draftNotes,draftPrompt,fields,fillBlanks,noteText,readReview,type Notes,type Review,type Excerpt} from './paperNotesData'
import './paperNotes.css'

type Props={
  paper:Paper,service:ServiceID,privacy:boolean,hidden:boolean,
  reveal:(page:number,text:string,side:Excerpt['side'])=>void,
}
const hints=['어떤 문제를 해결하려고 했나요?','연구 대상, 표본 수, 설계와 분석 방법','핵심 발견과 수치를 적어 보세요.','해석할 때 주의할 점과 후속 연구 방향','내 연구와의 연결점이나 남은 질문']
const empty:Notes={fields:{},quotes:[]}

// The parent keys this editor by paper id. Keep it mounted across sidebar
// tab switches so a pending save or an unaccepted draft stays with its paper.
export default function PaperNotes({paper,service,privacy,hidden,reveal}:Props){
  const {id,title,pages}=paper
  const [record,load]=useState<Review>()
  const [failed,fail]=useState(false)
  const [attempt,retry]=useState(0)
  const [queue]=useState(()=>new ResearchQueue())
  const [state,status]=useState<'saving'|'saved'|'failed'>('saved')
  const [busy,wait]=useState(false)
  const [draft,preview]=useState<(Notes & {warning?:string})>()
  const [notice,notify]=useState('')
  const [exporting,sending]=useState(false)
  const job=useRef<AbortController|null>(null)
  const scroll=useRef<HTMLDivElement>(null)
  const ready=!!record
  const note=record?.paperNotes??empty
  const count=fields.filter(k=>note.fields[k]?.trim()).length
  const provider=service==='chatgpt'?'ChatGPT':'Claude'
  useEffect(()=>registerWriteGuard(()=>queue.flush()),[queue])
  useEffect(()=>{
    if(ready||hidden)return
    let alive=true
    fail(false)
    reader.LoadData('review',id).then(data=>{if(alive)load(readReview(data))}).catch(()=>{if(alive)fail(true)})
    return ()=>{alive=false}
  },[ready,hidden,id,attempt])
  useEffect(()=>{
    preview(undefined);wait(false);notify('')
    return ()=>{job.current?.abort();job.current=null}
  },[privacy,service,id])
  useEffect(()=>{if(draft)scroll.current?.scrollTo(0,0)},[draft,hidden])
  function cancel(){
    job.current?.abort()
    job.current=null
    wait(false)
    notify('초안 작성을 중지했습니다.')
  }
  function save(value:Notes){
    if(!record)return
    const updated={...record,paperNotes:value}
    load(updated);status('saving')
    trackWrite(queue.put(id,()=>reader.SaveData('review',id,JSON.stringify(updated))))
      .then(()=>status('saved'),()=>status('failed'))
  }
  function capture(){
    const sel=window.getSelection()
    const sheet=sel?.anchorNode?.parentElement?.closest<HTMLElement>('.sheet[data-read-side]:not([data-preview])')
    const side=sheet?.dataset.readSide
    const page=Number(sheet?.closest<HTMLElement>('[data-page]')?.dataset.page)
    const text=sel?.toString().trim()
    if(!text||!sel?.focusNode||!sheet?.contains(sel.focusNode)||sheet.closest('.ra-ahead')||
      !Number.isInteger(page)||page<1||page>pages||(side!=='original'&&side!=='translated')){
      notify('PDF 원문이나 번역에서 문장을 먼저 선택하세요.');return
    }
    const next=fillBlanks(note,{fields:{},quotes:[{page,text,side}]})
    if(next.quotes.length===note.quotes.length){notify('이미 담은 근거입니다.');return}
    save(next);notify(page+'쪽 근거를 담았습니다.')
    sel.removeAllRanges()
  }
  async function generate(){
    if(privacy||job.current)return
    const task=new AbortController()
    job.current=task
    wait(true);notify('')
    try{
      const result=await requestPaperDraft(id,service,draftPrompt,task.signal)
      if(task.signal.aborted)return
      const data=draftNotes(result.text,result.sources??[],id,pages)
      preview({...data,warning:result.warning})
    }catch(e){if(!task.signal.aborted)notify(String(e).replace(/^Error: /,''))}
    finally{if(job.current===task){job.current=null;wait(false)}}
  }
  async function download(){
    sending(true);notify('')
    try{
      const base=Array.from(title.replace(/[\\/:*?"<>|\p{C}]/gu,' ').trim()).slice(0,42).join('')
      const metadata=await reader.Metadata(id).catch(()=>undefined)
      if(await reader.Export((base?base+' - ':'')+'논문 정리.md',noteText(title,note,metadata)))notify('정리 파일을 저장했습니다.')
    }catch(e){notify(String(e).replace(/^Error: /,''))}
    finally{sending(false)}
  }
  function quote(q:Excerpt,index:number,removable=false){
    return <div className="pn-quote" key={index}>
      <button onClick={()=>reveal(q.page,q.text,q.side)}>
        <strong>{q.page}쪽 · {q.side==='original'?'원문':'번역'}<ChevronRight/></strong>
        <span>{q.text}</span></button>
      {removable&&<button className="icon" aria-label={(index+1)+'번째 근거 삭제'}
        onClick={()=>{save({...note,quotes:note.quotes.filter((_,i)=>i!==index)});notify('')}}><X/></button>}
    </div>
  }
  if(hidden)return null
  if(!record)return failed?<div role="alert">논문 정리를 불러올 수 없습니다.
    <button onClick={()=>retry(n=>n+1)}>다시 불러오기</button></div>:<small>논문 정리 불러오는 중…</small>
  return <section className="paper-notes" aria-label="논문 정리">
    <div className="pn-top">
      <strong title={title}>{title}</strong>
      <div className="pn-actions">
        {busy?<button onClick={cancel}><Square/>초안 작성 중지</button>:
          !draft&&<button className="pn-draft" disabled={privacy||fields.every(k=>k==='내 생각'||note.fields[k]?.trim())}
            onClick={generate}><Sparkles/>AI 초안 만들기</button>}
        <button onMouseDown={e=>e.preventDefault()} onClick={capture}><Quote/>선택한 문장 담기</button>
      </div>
      {!draft&&<small>{privacy?'보호 모드에서는 직접 정리할 수 있습니다.':
        '초안 생성 시 제목과 관련 원문을 '+provider+'에 보냅니다.'}</small>}
      {notice&&<div role="status" className="pn-notice">{notice}</div>}
    </div>
    <div className="pn-scroll" ref={scroll}>
      {draft&&<section className="pn-preview">
        <div className="row"><b>AI 초안</b><div className="grow"/><button className="icon" aria-label="초안 닫기" onClick={()=>preview(undefined)}><X/></button></div>
        {draft.warning&&<p role="alert">{draft.warning}</p>}
        <small>근거와 대조해 보세요. 작성한 항목과 내 생각은 그대로 둡니다.</small>
        {fields.map(name=>draft.fields[name]&&<div key={name}><b>{name}</b>
          {note.fields[name]?.trim()&&<small> · 작성한 내용 유지</small>}<p>{draft.fields[name]}</p></div>)}
        {draft.quotes.map((q,i)=>quote(q,i))}
        <button className="primary" onClick={()=>{save(fillBlanks(note,draft));preview(undefined);notify('빈 항목에 초안을 채우고 근거를 담았습니다.')}}>
          <Check/>빈 항목에 적용</button>
      </section>}
      <div className="pn-progress"><b>정리 항목</b><span>{count} / {fields.length}</span></div>
      {fields.map((name,i)=><label key={name}>
        <span>{name}</span>
        <textarea rows={2} placeholder={hints[i]} aria-label={name} value={note.fields[name]??''}
          onChange={e=>{save({...note,fields:{...note.fields,[name]:e.target.value}});notify('')}}/>
      </label>)}
      <div className="pn-progress"><b>근거 문장</b><span>{note.quotes.length}개</span></div>
      {note.quotes.length?note.quotes.map((q,i)=>quote(q,i,true)):<small>본문에서 문장을 선택해 담으면 쪽수도 함께 저장됩니다.</small>}
    </div>
    <div className="pn-bottom">
      {state==='failed'?<button className="failure" onClick={()=>save(note)}>저장 재시도</button>:
        <small role="status">{state==='saving'?'저장 중':record.paperNotes?'자동 저장됨':'논문별 자동 저장'}</small>}
      <div className="grow"/>
      <button disabled={exporting||(!count&&!note.quotes.length)} onClick={download} title="Markdown 파일로 저장"><Download/>내보내기</button>
    </div>
  </section>
}
