import {useRef,useState} from 'react'
import {ArrowUp, ArrowUpRight, BookOpenText, FlaskConical, NotebookPen, ScanSearch, Square, Target, TextQuote, Trash2, X} from 'lucide-react'
import {ChatAnswer,answerText} from './ChatAnswer'
import {reader,type Paper,type ServiceID} from './bridge'

type Quote={id:string,page:number,text:string}
type Pair={question:string,answer:string,sources:Quote[]}
type Request={id:string,ids?:string[],other:string,service:ServiceID,question:string,selection:string,page:number,history:Pair[]}
declare module './bridge' {
  interface Reader {
    Chat(q:Request):Promise<{text:string,sources:Quote[],warning?:string,examined?:number}>
    CancelChat():Promise<void>
    PageText(id:string,page:number):Promise<string>
    Outline(id:string):Promise<Quote[]>
  }
}
const history=new Map<string,Pair[]>()
// The reader accepts one chat request at a time, including paper drafts.
let inFlight:Request|undefined
async function runChat(request:Request,signal?:AbortSignal){
  if(inFlight)throw Error('진행 중인 논문 채팅이 끝난 뒤 다시 시도하세요.')
  const cancel=()=>{
    if(inFlight!==request)return
    inFlight=undefined
    void reader.CancelChat().catch(()=>{})
  }
  signal?.addEventListener('abort',cancel)
  inFlight=request
  try{return await reader.Chat(request)}
  finally{
    signal?.removeEventListener('abort',cancel)
    if(inFlight===request)inFlight=undefined
  }
}
export function requestPaperDraft(id:string,service:ServiceID,question:string,signal:AbortSignal){
  return runChat({id,other:'',selection:'',page:0,question,service,history:[]},signal)
}
const suggestions=[
  {icon:Target,text:'핵심 연구 질문과 결과를 알려 줘.'},
  {icon:FlaskConical,text:'연구 방법과 표본을 설명해 줘.'},
  {icon:ScanSearch,text:'이 연구의 한계는 뭐야?'}
]
export function clearHistory(id?:string){
  for(const key of history.keys())if(!id||key.split('/').includes(id))history.delete(key)
}

export default function Chat({paper,papers,service,privacy,openPaper,add,initialSelection=''}:{
  paper:Paper,papers:Paper[],service:ServiceID,privacy:boolean,
  openPaper:(id:string,page:number)=>void,add:(text:string)=>void,initialSelection?:string
}){
  const [scope,setScope]=useState('all')
  const [message,setMessage]=useState('')
  const [selected,setSelected]=useState(initialSelection)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [,refresh]=useState(0)
  const feed=useRef<HTMLDivElement>(null)
  const sending=useRef(false)
  const page=scope==='page'?paper.page:0
  const other=scope==='page'||scope==='all'?'':scope
  const key=[paper.id,service,page,other].join('/')
  const pairs=history.get(key)??[]
  function toggleSelection(){
    setError('')
    if(selected){setSelected('');return}
    const sel=window.getSelection()
    if(!sel?.anchorNode?.parentElement?.closest('.sheet')||!sel.toString().trim()){
      setError('원문이나 번역문에서 글을 선택해 주세요.')
      return
    }
    setSelected(sel.toString().slice(0,3000))
  }
  async function ask(suggestion?:string){
    const question=(suggestion??message).trim()
    if(!question||privacy||busy||sending.current)return
    sending.current=true
    setError('');setBusy(true)
    try{
      const result=await runChat({id:paper.id,other,service,page,selection:selected,question,history:pairs.slice(-3)})
      history.set(key,[...pairs,{question,answer:result.text,sources:result.sources??[]}].slice(-50))
      if(!suggestion)setMessage('')
      setSelected('')
      requestAnimationFrame(()=>feed.current?.scrollTo(0,feed.current.scrollHeight))
    }catch(e){setError(String(e))}
    finally{sending.current=false;setBusy(false)}
  }
  return <div className="chat">
    <div className="row">
      <select aria-label="질문 범위" value={scope} onChange={e=>{setScope(e.target.value);setSelected('');setError('')}} disabled={busy}>
        <option value="all">이 논문</option><option value="page">현재 {paper.page}쪽만</option>
        {papers.filter(p=>p.id!==paper.id).map(p=><option value={p.id} key={p.id}>비교 · {p.title}</option>)}
      </select>
      <button className="icon" disabled={busy||!pairs.length} title="대화 삭제" onClick={()=>{history.delete(key);refresh(n=>n+1)}}><Trash2/></button>
    </div>
    <div className="chat-log" ref={feed}>
      {!pairs.length && <div className="chat-start">
        <BookOpenText aria-hidden="true"/>
        <h3>원문을 근거로 질문해 보세요</h3>
        {suggestions.map(({icon:Icon,text})=>
          <button key={text} disabled={busy||privacy} onClick={()=>void ask(text)}>
            <Icon aria-hidden="true"/>{text}<ArrowUpRight aria-hidden="true"/>
          </button>)}
      </div>}
      {pairs.map((p,i)=><article key={i}>
        <b>{p.question}</b><ChatAnswer text={p.answer}/>
        {p.sources.length===0 && <small>원문에서 확인된 인용이 없습니다.</small>}
        {p.sources.map((s,j)=><button key={j} className="quote" onClick={()=>openPaper(s.id,s.page)}>
          {papers.find(x=>x.id===s.id)?.title} · {s.page}쪽<br/>{s.text}</button>)}
        <button onClick={()=>add(p.question+'\n'+answerText(p.answer)+'\n'+p.sources.map(s=>'['+s.page+'쪽] '+s.text).join('\n'))}><NotebookPen/>메모에 추가</button>
      </article>)}
    </div>
    {busy && <small role="status">원문과 인용문 대조 중…</small>}
    {error && <small role="alert" className="failure">{error}</small>}
    <div className="chat-composer">
      <textarea rows={2} aria-label="논문 질문" value={message} disabled={busy||privacy} onChange={e=>setMessage(e.target.value)}
        placeholder="질문을 입력하세요 · Enter로 보내기" onKeyDown={e=>{
          if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void ask()}
        }}/>
      <div className="row">
        <button className="chat-selection" title={selected?'선택 해제 · '+selected:undefined}
          aria-label={selected?'선택 해제 · '+selected.slice(0,40):undefined}
          disabled={busy||privacy} onMouseDown={e=>e.preventDefault()} onClick={toggleSelection}>
          <TextQuote/><span>{selected?'선택 해제 · '+selected:'선택한 글 질문하기'}</span>{selected&&<X/>}
        </button>
        {busy?<button className="icon" title="중지" onClick={()=>reader.CancelChat()}><Square/></button>:
          <button className="primary" title="질문 보내기" disabled={!message.trim()||privacy} onClick={()=>void ask()}><ArrowUp/></button>}
      </div>
    </div>
    {privacy && <small>보호 모드에서는 질문을 보낼 수 없습니다.</small>}
  </div>
}
