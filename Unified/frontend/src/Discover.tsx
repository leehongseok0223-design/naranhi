import {useEffect, useRef, useState} from 'react'
import {BookOpen, ExternalLink, Search, Sparkles, X, FileSearch, SlidersHorizontal, Copy, LoaderCircle} from 'lucide-react'
import {reader,type Metadata,type ServiceID,type View} from './bridge'
import './discover.css'

export type Work={meta:Metadata,pdf:string,url:string,source:string}
type Criteria={query:string,keyword:boolean,title:string,journal:string,author:string,from:string,to:string,open:boolean,extended:boolean}
const fields={title:'제목',author:'저자',journal:'학술지',from:'시작 연도',to:'종료 연도'}
const scopes={auto:'통합 검색',keyword:'키워드',title:'제목',author:'저자',journal:'학회·학술지'}
type Scope=keyof typeof scopes
const hints={auto:'주제, 제목, 저자, 학회·학술지 또는 DOI',keyword:'모든 학술지에서 찾을 주제나 검색어',title:'논문 제목의 일부 또는 전체',author:'저자 이름',journal:'학회명, 학술지명 또는 ISSN'}
const basic={title:'',author:'',journal:'',from:'',to:''}
const initial={...basic,query:'',keyword:false,open:false,extended:false}
const keywords=(c:Criteria)=>[c.query,c.title,c.author,c.journal].map(s=>s.trim()).filter(Boolean).join(' ')
declare module './bridge' {
  interface Reader {
    SearchWorks(c:Criteria):Promise<Work[]>
    HasPaperSearch():Promise<boolean>
    Suggest(service:string,query:string):Promise<string>
    Visit(url:string):Promise<void>
    DownloadWork(work:Work):Promise<View>
  }
}

export default function Discover({close,service,privacy,navigate}:{
  close:()=>void,service:ServiceID,privacy:boolean,navigate:(open:()=>Promise<View>,fail:(e:unknown)=>void)=>Promise<void>
}){
  const ref=useRef<HTMLDialogElement>(null)
  const [filter,setFilter]=useState<Criteria>(initial)
  const [scope,setScope]=useState<Scope>('auto')
  const [available,setAvailable]=useState(false)
  const [works,setWorks]=useState<Work[]>([])
  const [message,setMessage]=useState('')
  const [last,setLast]=useState<Criteria|null>(null)
  const [order,setOrder]=useState('relevance')
  const [busy,setBusy]=useState(false)
  const [more,setMore]=useState(false)
  const [copied,setCopied]=useState<Work>()
  useEffect(()=>ref.current?.showModal(),[])
  useEffect(()=>{
    if(!privacy&&reader.HasPaperSearch)reader.HasPaperSearch().then(setAvailable).catch(()=>setAvailable(false))
  },[privacy])
  const free=scope==='auto'||scope==='keyword'
  const criteria={...filter,...(more?{}:basic),keyword:scope==='keyword',
    extended:!more&&free&&available&&filter.extended}
  if(!free){
    criteria[scope]=filter.query
    criteria.query=''
  }
  async function download(w:Work){
    if(busy||privacy)return
    setBusy(true);setMessage('PDF를 내려받고 있습니다…')
    try{
      await navigate(()=>reader.DownloadWork(w),e=>setMessage(String(e)))
    }finally{setBusy(false)}
  }
  async function run(input:Criteria,suggest=false){
    if(busy||privacy||!keywords(input))return
    setBusy(true);setWorks([]);setLast(null);setCopied(undefined)
    setMessage(suggest?'검색어 추천 중':'학술 자료를 찾고 있습니다…')
    try{
      if(suggest){
        const query=await reader.Suggest(service,input.query)
        setFilter({...filter,query});setMessage('추천 검색어를 확인하고 검색해 주세요.')
      }else{
        const data=await reader.SearchWorks(input)??[]
        setLast(input);setWorks(data)
        setMessage(data.length?'검색 결과 '+data.length+'편':
          input.open?'직접 열 수 있는 PDF가 없습니다.':'조건에 맞는 논문이 없습니다.')
      }
    }catch(e){if(!suggest)setLast(input);setMessage(String(e))}
    finally{setBusy(false)}
  }
  function reset(){
    setFilter(initial);setScope('auto');setMore(false);setLast(null);setMessage('');setWorks([]);setOrder('relevance')
    ref.current?.querySelector('input')?.focus()
  }
  function searchExample(query:string,keyword=false){
    const next={...initial,query,keyword}
    setScope(keyword?'keyword':'auto');setFilter(next);setMore(false);void run(next)
  }
  async function copy(w:Work){
    const m=w.meta
    const citation=[m.authors?.replaceAll('\n',' · '),m.year,m.title,m.journal,
      [m.volume,m.issue&&'('+m.issue+')'].filter(Boolean).join(''),m.pages,
      m.doi?'https://doi.org/'+m.doi:w.url].filter(Boolean).join(' · ')
    try{
      if(window.runtime)await window.runtime.ClipboardSetText(citation)
      else await navigator.clipboard.writeText(citation)
      setCopied(w)
    }catch{setMessage('복사하지 못했습니다. 서지 내용을 선택해서 복사해 주세요.')}
  }
  function visit(url:string){reader.Visit(url).catch(e=>setMessage(String(e)))}
  const q=last?encodeURIComponent(keywords(last)):''
  const sorted=order==='relevance'?works:[...works].sort((a,b)=>order==='pdf'?
    Number(!!b.pdf)-Number(!!a.pdf):Number(b.meta.year||0)-Number(a.meta.year||0))
  return <dialog className="reader-dialog discover" ref={ref} onCancel={close} aria-label="논문 검색">
    <div className="row"><BookOpen/><h2>논문 검색</h2><div className="grow"/><button className="icon" aria-label="논문 검색 닫기" onClick={close}><X/></button></div>
    {privacy ? <p>보호 모드에서 학술 검색은 꺼져 있습니다.</p> :
      <>
        <form onSubmit={e=>{e.preventDefault();void run(criteria)}}>
          <div className="row search-entry">
            <select aria-label="검색 범위" disabled={busy} value={scope} onChange={e=>setScope(e.target.value as Scope)}>
              {Object.entries(scopes).map(([key,label])=><option key={key} value={key}>{label}</option>)}
            </select>
            <input value={filter.query} disabled={busy} autoFocus aria-label={scope==='auto'?'논문 제목, 검색어 또는 DOI':scopes[scope]+' 검색어'} placeholder={hints[scope]}
              onChange={e=>setFilter({...filter,query:e.target.value})}/>
            <button type="button" disabled={busy} className={more?'on':''} onClick={()=>setMore(!more)} aria-expanded={more}><SlidersHorizontal/>상세 검색</button>
            <button className="primary" disabled={busy||!keywords(criteria)}><Search/>검색</button>
            {free&&<button disabled={busy||!filter.query.trim()} type="button" onClick={()=>run(criteria,true)}><Sparkles/>AI 검색어 추천</button>}
          </div>
          {more && <div className="search-fields">{(Object.keys(fields) as (keyof typeof fields)[]).filter(key=>key!==scope).map(key=>
            <input key={key} disabled={busy} aria-label={fields[key]} placeholder={fields[key]} value={filter[key]}
              onChange={e=>setFilter({...filter,[key]:e.target.value})}/>)}</div>}
          <div className="row search-options">
            <label><input type="checkbox" disabled={busy} checked={filter.open}
              onChange={e=>setFilter({...filter,open:e.target.checked})}/> PDF 링크가 있는 논문만</label>
            {available&&!more&&free&&<label><input type="checkbox" disabled={busy} checked={filter.extended}
              onChange={e=>setFilter({...filter,extended:e.target.checked})}/> paper-search-pro 확장 검색</label>}
            <div className="grow"/>
            <button type="button" disabled={busy} onClick={reset}>초기화</button>
          </div>
        </form>
        <div className="search-summary row">
          {busy&&<LoaderCircle className="spin"/>}<span role="status">{message}</span>
          <div className="grow"/>
          {last&&<><button title="브라우저에서 검색" onClick={()=>visit('https://www.riss.kr/search/Search.do?query='+q)}>RISS<ExternalLink/></button>
            <button title="브라우저에서 검색" onClick={()=>visit('https://scholar.google.com/scholar?q='+q)}>Google Scholar<ExternalLink/></button></>}
          {works.length>1&&<select aria-label="결과 정렬" value={order} onChange={e=>setOrder(e.target.value)}>
            <option value="relevance">관련성순</option><option value="recent">최신순</option><option value="pdf">PDF 우선</option>
          </select>}
        </div>
        {!busy&&!works.length&&<div className="search-intro">
          <FileSearch size={36}/><strong>{last?'다른 조건으로 찾아보세요.':'어떤 연구를 찾으시나요?'}</strong>
          {last&&(last.open||last.title||last.journal||last.author||last.from||last.to)&&
            <button className="primary" onClick={()=>searchExample(last.query.trim()||last.title.trim()||last.author.trim()||last.journal.trim(),last.keyword)}>조건을 풀고 다시 검색</button>}
          <div className="row">{['학습 분석','기후변화','인공지능','self-regulated learning'].map(q=>
            <button className="on" key={q} onClick={()=>searchExample(q)}>{q}</button>)}</div>
          <small>국내 학술지와 학회는 한국연구재단 KCI 목록에서 찾습니다. 논문은 Crossref·OpenAlex·DataCite에서 검색합니다.<br/>AI 추천을 누르면 {service==='claude'?'Claude':'ChatGPT'}에 검색어를 보냅니다.</small>
        </div>}
        {works.length>0&&<div className="result-list" key={JSON.stringify(last)}>
          {sorted.map((w,i)=><section key={i} className="work-result">
            <div className="work-detail">
              <strong>{w.meta.title}</strong>
              <p>{[w.meta.authors?.split('\n').slice(0,4).join(' · '),w.meta.year,w.meta.journal].filter(Boolean).join(' · ')}</p>
              <small>{[w.source,w.meta.doi&&'DOI '+w.meta.doi].filter(Boolean).join('  ·  ')}</small>
            </div>
            <div className="work-actions">
              <button onClick={()=>copy(w)}><Copy/>{copied===w?'복사됨':'서지 복사'}</button>
              {w.url&&<button onClick={()=>visit(w.url)}><ExternalLink/>원문 링크</button>}
              {w.pdf&&<button className="on" disabled={busy} onClick={()=>void download(w)}>
                <BookOpen/>PDF 내려받아 열기</button>}
            </div>
          </section>)}
        </div>}
      </>}
  </dialog>
}
