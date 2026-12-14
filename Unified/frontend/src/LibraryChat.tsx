import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import {ArrowUp,FolderOpen,MessagesSquare,FolderCog,Undo2,Check,Square,Trash2,BookOpenText} from 'lucide-react'
import {ChatAnswer,answerText} from './ChatAnswer'
import {reader,type ServiceID} from './bridge'
import {folderRows,includesPaper,type Entry,type Folder} from './catalogData'
import {describe,differences,inverse,preview,type Batch} from './organize'
import {isFolderCommand,destinations} from './folderCommand'
import {CatalogDialog} from './CatalogTree'
import './libraryChat.css'

type Source={id:string,page:number,text:string}
type Message={question:string,answer:string,sources:Source[],warning?:string,examined?:number}
export type Threads=Map<string,Message[]>
type Props={
 item:Entry; papers:Entry[]; visible:Entry[]; folders:Folder[]; service:ServiceID; privacy:boolean
 apply:(plan:Batch,request?:string)=>Promise<void>; last?:Batch; lastRequest?:string; showFolder:(id:string)=>void; threads:Threads
 open:(id:string,page:number,text:string)=>void; note:(s:string)=>void
}
export default function LibraryChat({item,papers,visible,folders,service,privacy,apply,last,lastRequest,showFolder,threads,open,note}:Props){
 const [scope,setScope]=useState('one')
 const [organize,setOrganize]=useState(false)
 const [draft,input]=useState('')
 const [operation,wait]=useState<'chat'|'plan'|'file'|'save'>()
 const busy=!!operation
 const filing=!organize&&isFolderCommand(draft)
 const [info,inform]=useState('')
 const [error,alert]=useState('')
 const [plan,review]=useState<Batch>()
 const [summary,setSummary]=useState('')
 const [,tick]=useState(0)
 const feed=useRef<HTMLDivElement>(null)
 const sending=useRef(false)
 const session=useRef(0)
 const added=last&&lastRequest?destinations(last):undefined
 const tree=folderRows(folders)
 const tags=Array.from(new Set(papers.flatMap(x=>x.organization.tags)))
 const selected=scope==='one'?[item]:scope==='visible'?visible:scope==='all'?papers:
     scope.startsWith('tag:')?papers.filter(p=>p.organization.tags.includes(scope.slice(4))):
     papers.filter(p=>tree.some(f=>scope==='folder:'+f.id&&includesPaper(p,f)))
 const key=JSON.stringify([service,...selected.map(p=>p.id).sort()])
 const messages=threads.get(key)??[]
 // A delayed response must never reorganize the previous selection after
 // switching papers, leaving chat or enabling privacy mode.
 useLayoutEffect(()=>{
   inform('');alert('')
   return ()=>{session.current++}
 },[key,privacy])
 const title=(id:string)=>papers.find(p=>p.id===id)?.meta.title??'논문'
 const serviceName=service==='claude'?'Claude':'ChatGPT'
 const samples=organize?['논문 주제별로 폴더를 만들고 분류해 줘','각 논문에 핵심 태그 3개를 붙여 줘','제목과 저자 표기 오류를 찾아 정리해 줘']:
     ['연구 질문과 주요 결과를 근거 문장과 함께 정리해 줘','연구 방법과 표본을 비교해 줘','각 논문의 한계와 후속 연구 방향을 알려 줘']
 useEffect(()=>{
   if(feed.current)feed.current.scrollTop=feed.current.scrollHeight
 },[messages.length,key,lastRequest,info])
 async function send(suggestion?:string){
   const question=(suggestion??draft).trim()
   if(!question||busy||sending.current||privacy||!selected.length)return
   const file=!organize&&isFolderCommand(question)
   const token=session.current
   sending.current=true
   wait(organize?'plan':file?'file':'chat');alert('');inform('')
   try{
     if(organize||file){
       if(selected.length>100)throw Error('한 번에 100편까지 정리할 수 있습니다. 폴더나 태그로 범위를 좁혀 주세요.')
       const result=await reader.PlanOrganization({instruction:question,service,foldersOnly:file,items:selected.map(describe),
         folders:tree.map(f=>({id:f.id,name:f.path}))})
       if(session.current!==token)return
       const batch=preview(result,selected,folders,file)
       if(file){
         if(!result.changes.length)throw Error('분류할 폴더를 찾지 못했습니다. 원하는 폴더 이름이나 기준을 적어 주세요.')
         if(!batch.edits.length){inform('이미 해당 폴더에 분류되어 있습니다.');return}
         wait('save')
         await apply(batch,question)
         input('')
       }else{
         if(!batch.edits.length)throw Error(result.summary||'적용할 변경이 없습니다.')
         setSummary(result.summary);review(batch)
       }
     }else{
       const answer=await reader.Chat({id:selected[0].id,ids:selected.map(p=>p.id),other:'',page:0,service,question,
         selection:'',history:messages.slice(-3)})
       if(session.current===token){
         threads.set(key,[...messages,{question,answer:answer.text,sources:answer.sources??[],warning:answer.warning,examined:answer.examined}].slice(-24))
         while(threads.size>20)threads.delete(threads.keys().next().value!)
         tick(x=>x+1)
       }
       if(!suggestion)input('')
     }
   }catch(e){if(session.current===token)alert(String(e))}
   finally{sending.current=false;wait(undefined)}
 }
 async function save(batch:Batch){
   if(busy||sending.current)return
   sending.current=true
   wait('save');alert('');inform('')
   try{await apply(batch);review(undefined);input('')}
   catch(e){alert(String(e))}
   finally{sending.current=false;wait(undefined)}
 }
 return <div className="lc">
   <div className="lc-tabs">
     <button disabled={busy} aria-pressed={!organize} onClick={()=>{setOrganize(false);alert('')}}><MessagesSquare/>질문</button>
     <button disabled={busy} aria-pressed={organize} onClick={()=>{setOrganize(true);alert('')}}><FolderCog/>자료 정리</button>
   </div>
   <div className="ct-row">
     <select aria-label="채팅 범위" value={scope} disabled={busy} onChange={e=>{setScope(e.target.value);alert('')}}>
       <option value="one">선택 논문 1편</option>
       <option value="visible">현재 목록 {visible.length}편</option>
       <option value="all">전체 보관함 {papers.length}편</option>
       {tree.length>0&&<optgroup label="폴더">{tree.map(f=><option key={f.id} value={'folder:'+f.id}>{f.path}</option>)}</optgroup>}
       {tags.length>0&&<optgroup label="태그">{tags.map(t=><option key={t} value={'tag:'+t}>#{t}</option>)}</optgroup>}
     </select>
     {!organize&&<button className="icon" title="이 범위의 대화 지우기" disabled={!messages.length||busy} onClick={()=>{threads.delete(key);tick(x=>x+1)}}><Trash2/></button>}
   </div>
   {scope==='one'&&<div className="lc-name" title={item.meta.title}>{item.meta.title}</div>}
   <div className="lc-feed" ref={feed}>
    {(organize||(!messages.length&&!added))&&<div className="lc-ideas">
      <BookOpenText/><b>{organize?'폴더와 태그, 서지를 정리해 보세요':'논문에서 근거를 찾아보세요'}</b>
      <small>{organize?'변경 내용을 먼저 보여 드립니다.':'논문에 관해 질문하거나 보관함 폴더 정리를 요청하세요.'}</small>
      {samples.map(s=><button key={s} disabled={busy||privacy||!selected.length}
         onClick={()=>organize?input(s):void send(s)}>{s}</button>)}
    </div>}
    {!organize&&messages.map((m,i)=><article key={i}>
      <b>{m.question}</b><ChatAnswer text={m.answer}/>
      {m.examined!=null&&<small>검토한 논문 {m.examined}편</small>}
      {m.warning&&<p className="ct-alert">{m.warning}</p>}
      {!m.sources.length&&<p className="ct-alert">원문에서 확인된 인용문이 없습니다.</p>}
      {m.sources.map((s,j)=><button key={j} title={s.text} onClick={()=>open(s.id,s.page,s.text)}>
        <strong>{j+1}. {title(s.id)} · {s.page}쪽</strong><span>{s.text}</span></button>)}
      <button className="ct-plain" onClick={()=>note([m.question,answerText(m.answer),...m.sources.map(s=>'['+title(s.id)+' · '+s.page+'쪽] '+s.text)].join('\n'))}>선택 논문 메모에 추가</button>
    </article>)}
    {!organize&&added&&last&&<article className="lc-filed">
      <b>{lastRequest}</b>
      <div className="ct-row"><Check/><strong>보관함에 {last.edits.length}편을 분류했습니다.</strong></div>
      {tree.filter(f=>added.has(f.id)).map(f=><button key={f.id} onClick={()=>showFolder(f.id)}>
        <FolderOpen/>{f.path}<small>{added.get(f.id)}편</small>
      </button>)}
    </article>}
    {info&&<p role="status">{info}</p>}
    {busy&&<p role="status">{operation==='file'?'보관함 폴더 분류 중…':operation==='save'?'보관함에 저장 중…':organize?'변경안 검토 중…':'원문과 인용문 대조 중…'}</p>}
   </div>
   {last&&<button disabled={busy} className="ct-plain" onClick={()=>save(inverse(last))}><Undo2/>직전 정리 {last.edits.length}편 되돌리기</button>}
   {error&&<small role="alert" className="ct-alert">{error}</small>}
   <div className="lc-compose">
     <textarea rows={3} disabled={busy||privacy} aria-label="보관함 채팅 입력" value={draft}
      placeholder={organize?'어떻게 정리할까요?':'질문하거나 “주제별로 폴더를 만들어 분류해 줘”라고 입력하세요'} onChange={e=>input(e.target.value)}
      onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void send()}}}/>
     {busy&&operation!=='save'?<button aria-label={operation==='chat'?'질문 중지':'정리 중지'} onClick={()=>{
       session.current++;void reader.CancelChat()
     }}><Square/></button>:
     <button className="primary" disabled={!draft.trim()||!selected.length||busy||privacy}
       aria-label={organize?'변경안 만들기':filing?'보관함에 분류':'질문 보내기'} onClick={()=>void send()}>{filing?<FolderOpen/>:<ArrowUp/>}</button>}
   </div>
   <small>{privacy?'보호 모드가 켜져 있습니다.':filing?
     <strong>{selected.length}편 · {serviceName}으로 분류해 보관함 폴더에 바로 추가합니다.</strong>:
     selected.length+'편 · '+serviceName+'에 '+(organize?'요청과 서지·분류 정보를 보냅니다.':'질문, 최근 대화와 관련 원문을 보냅니다.')}</small>
   {plan&&<CatalogDialog title={'변경 전 확인 · '+plan.edits.length+'편'} close={()=>{if(!busy)review(undefined)}}>
     <p>{summary}</p><div className="lc-changes">
     {plan.edits.map(e=><section key={e.id}><b>{e.before.meta.title}</b>
       {differences(e,plan.after).map((v,i)=><p key={i}>{v}</p>)}</section>)}</div>
     {error&&<p role="alert" className="ct-alert">{error}</p>}
     <div className="ct-row ct-buttons"><small>보관함을 닫기 전까지 직전 정리를 되돌릴 수 있습니다.</small><div className="grow"/>
       <button disabled={busy} onClick={()=>review(undefined)}>취소</button>
       <button className="primary" disabled={busy} onClick={()=>save(plan)}><Check/>변경 적용</button></div>
   </CatalogDialog>}
 </div>
}
