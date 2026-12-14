import {useEffect, useRef, useState} from 'react'
import {ArrowUpRight, BookOpen, Check, ChevronDown, FilePlus2, Library, LoaderCircle, MessagesSquare,
  NotebookPen, Quote, Search, Sparkles, Square, TextSelect} from 'lucide-react'
import {reader,type Paper,type ServiceID} from './bridge'
import type {Work} from './Discover'
import {ChatAnswer,answerText} from './ChatAnswer'
import './insights.css'

export interface Focus {
  id:string
  page:number
  side:'original'|'translated'
  selection:string
  auto:boolean
}
interface Explanation {
  text:string
  sources:{page:number,text:string}[]
  query:string
  warning?:string
}
const relations={reference:'선행',citing:'후속',similar:'유사'}
const descriptions={reference:'이 논문이 인용한 연구',citing:'이 논문을 인용한 연구',similar:'주제가 비슷한 연구'}
type Relation=keyof typeof relations
type Study=Work & {relation:Relation,abstract:string}
const standardCriteria=['주제별 자동 분류','연구 방법별 분류(양적·질적·혼합 등)','연구 결과별 분류(공통점·차이점)']
const defaultQuestion={question:'초록을 어떤 기준으로 나눌까요?',options:[]}
type GroupQuestion={question:string,options:string[]}
type Assignment={index:number,label:string,reason:string,quote:string}
type Summary={index:number,text:string,quote:string}
type Synthesis={summaries:Summary[],comparison:string,warning?:string}
type Results={works:Study[],warning?:string,total?:number}
declare module './bridge' {
  interface Reader {
    ExplainSelection(q:Pick<Focus,'id'|'page'|'selection'> & {service:ServiceID,source:string}):Promise<Explanation>
    AskGrouping(service:ServiceID,titles:string[]):Promise<GroupQuestion>
    GroupAbstracts(q:{service:ServiceID,criterion:string,labels:string[],studies:{title:string,abstract:string}[]}):Promise<Assignment[]>
    Bibliography(id:string):Promise<Results>
    ReferenceDetails(ids:string[]):Promise<Study[]>
    RelatedWorks(id:string,query:string):Promise<Results>
    SynthesizeStudies(q:{query:string,service:ServiceID,studies:{title:string,abstract:string,relation:Relation}[]}):Promise<Synthesis>
    CancelInsights():Promise<void>
    SaveRelatedWork(work:Work):Promise<Paper>
  }
}
interface Props {
  paper:Paper
  focus:Focus|null
  service:ServiceID
  source:string
  privacy:boolean
  loading:boolean
  hidden:boolean
  memo:string
  add:(text:string)=>void
  reveal:(page:number,text:string)=>void
  ask:(text:string)=>void
  settings:()=>void
  connected:boolean
  savePDF:(work:Work)=>Promise<Paper>
}

const tasks={question:'AI가 분류 기준을 제안하는 중',group:'초록을 비교해 분류하는 중',details:'목록에 서지와 초록을 채우는 중',one:'선택한 초록을 확인하는 중',references:'참고문헌 목록을 찾는 중',explain:'원문에서 근거를 찾는 중',search:'관련 연구를 찾는 중',summarize:'초록을 읽고 비교하는 중'}
type Task=keyof typeof tasks
const link=(w:Work)=>w.meta.doi?'https://doi.org/'+w.meta.doi:w.url
function citation(w:Study){
  const m=w.meta
  return [m.title,[m.authors?.replaceAll('\n',' · '),m.year,m.journal].filter(Boolean).join(' · '),link(w)].filter(Boolean).join('\n')
}

// Keep both result sets in memory for the open paper. Switching tabs and turning pages
// must never create new subscription requests. Only explicit saves go to disk.
export default function Insights({paper,focus,service,source,privacy,loading,hidden,memo,add,reveal,ask,settings,connected,savePDF}:Props){
  const [explanation,explain]=useState<Explanation>()
  const [query,setQuery]=useState('')
  type SearchResult=Results & {topic:string}
  const [refs,showRefs]=useState(false)
  const [related,setRelated]=useState<SearchResult>()
  const [bibliography,setBibliography]=useState<SearchResult>()
  const [comparisonResult,setComparisonResult]=useState<Synthesis>()
  const [abstracts,setAbstracts]=useState<Synthesis>()
  const result=refs?bibliography:related
  const synthesis=refs?abstracts:comparisonResult
  const [criterion,setCriterion]=useState('')
  const [groupQuestion,setGroupQuestion]=useState<GroupQuestion>()
  const [applied,setApplied]=useState('')
  const [groups,setGroups]=useState<Map<number,Assignment>>()
  const [category,setCategory]=useState('')
  const [progress,setProgress]=useState(0)
  const [needle,setNeedle]=useState('')
  const [activeRow,setActiveRow]=useState(-1)
  const [filter,setFilter]=useState<Relation|'all'>('all')
  const [busy,setBusy]=useState<Task>()
  const [error,setError]=useState('')
  const [expanded,setExpanded]=useState(true)
  const [saving,setSaving]=useState('')
  const [saved,setSaved]=useState(new Map<string,string>())
  const [issue,setIssue]=useState<{key:string,message:string}>()
  const sequence=useRef(0)
  const stopping=useRef(Promise.resolve())
  const task=useRef<Task|undefined>(undefined)
  const feed=useRef<HTMLDivElement>(null)
  const topicInput=useRef<HTMLInputElement>(null)
  const selected=focus?.selection??''
  const label=focus?(focus.side==='original'?'원문':'번역')+' '+focus.page+'쪽':''
  const works=result?.works??[]
  const usable=(w:Study)=>(w.abstract?.trim().length??0)>=8 && !!w.meta.title?.trim()
  const eligible=works.flatMap((w,i)=>usable(w)?[i]:[])
  const missing=works.filter(w=>!usable(w)&&w.meta.doi).length
  const groupKey=(i:number)=>groups?.get(i)?.label?('label:'+groups.get(i)!.label):works[i].abstract?'unverified':'missing'
  const categories=new Map<string,number>()
  if(refs&&groups)works.forEach((_,i)=>{const key=groupKey(i);categories.set(key,(categories.get(key)??0)+1)})
  const provider=service==='chatgpt'?'ChatGPT':'Claude'

  function stop(){
    sequence.current++
    if(task.current)stopping.current=reader.CancelInsights().catch(()=>{})
    task.current=undefined
    setBusy(undefined)
  }
  function browse(references:boolean){
    if(task.current)return
    setError('');setIssue(undefined);setGroupQuestion(undefined);setExpanded(false)
    showRefs(references)
    if(references&&!bibliography?.works.length)void run('references')
    else if(!references)requestAnimationFrame(()=>topicInput.current?.focus())
  }
  async function run(kind:Task,row=-1){
    if(privacy||task.current)return
    const seq=++sequence.current
    const start=(next:Task)=>{task.current=next;setBusy(next)}
    setError('')
    setActiveRow(row)
    start(kind)
    try{
      await stopping.current
      if(seq!==sequence.current)return
      if(kind==='explain'){
        if(!focus)return
        const {id,page,selection}=focus
        const response=await reader.ExplainSelection({id,page,selection,source,service})
        if(seq!==sequence.current)return
        explain(response)
        if(response.query)setQuery(response.query)
        return
      }
      let papers=works,topic=result?.topic??''
      if(kind==='question'){
        if(eligible.length<2)return
        setCriterion('');setGroupQuestion(defaultQuestion)
        const n=Math.min(40,eligible.length)
        const titles=Array.from({length:n},(_,i)=>works[eligible[Math.round(i*(eligible.length-1)/(n-1))]].meta.title)
        const question=await reader.AskGrouping(service,titles).catch(()=>({
          ...defaultQuestion,question:'AI 제안을 불러오지 못했습니다. 어떤 기준으로 나눌까요?'
        }))
        if(seq===sequence.current)setGroupQuestion(question)
        return
      }
      if(kind==='group'){
        if(!groupQuestion||!criterion.trim())return
        setGroupQuestion(undefined);setApplied(criterion.trim())
        const assigned=new Map<number,Assignment>()
        setProgress(0);setGroups(undefined);setCategory('');setNeedle('')
        for(let pos=0;pos<eligible.length;pos+=10){
          const indices=eligible.slice(pos,pos+10)
          const labels=[...new Set([...assigned.values()].map(a=>a.label))].slice(0,40)
          const items=await reader.GroupAbstracts({service,criterion:criterion.trim(),labels,
            studies:indices.map(i=>({title:works[i].meta.title,abstract:works[i].abstract}))})
          if(seq!==sequence.current)return
          for(const item of items)assigned.set(indices[item.index-1],item)
          setGroups(new Map(assigned));setProgress(pos+indices.length)
        }
        return
      }
      if(kind==='search'||kind==='references'||kind==='details'){
        const refs=kind!=='search'
        const setResult=refs?setBibliography:setRelated
        if(kind==='references'){
          setGroups(undefined);setCategory('');setNeedle('');setAbstracts(undefined)
        }else if(!refs){
          setFilter('all');setComparisonResult(undefined)
        }
        topic=refs?'참고문헌의 연구 목적, 방법, 주요 결과와 한계':query.trim()
        if(!topic)return
        if(kind!=='details'){
          setResult(undefined);setExpanded(false)
          feed.current?.scrollTo(0,0)
        }
        const response=kind==='details'?bibliography:refs?await reader.Bibliography(paper.id):await reader.RelatedWorks(paper.id,topic)
        if(!response)return
        if(seq!==sequence.current)return
        papers=response.works??[]
        setResult({...response,works:papers,topic})
        if(refs){
          start('details')
          let partial=false
          const pending=[...new Set(papers.filter(w=>!usable(w)).map(w=>w.meta.doi?.trim()).filter(Boolean))]
          for(let i=0;i<pending.length;i+=30){
            const ids=pending.slice(i,i+30)
            try{
              const updates=await reader.ReferenceDetails(ids)
              if(seq!==sequence.current)return
              const found=new Map((updates??[]).map(w=>[w.meta.doi.toLowerCase(),w]))
              papers=papers.map(w=>{
                const next=found.get(w.meta.doi?.toLowerCase())
                if(!next||usable(w))return w
                return {...w,...next,pdf:next.pdf||w.pdf,url:next.url||w.url,
                  abstract:next.abstract||w.abstract,meta:{...w.meta,...next.meta,title:next.meta.title||w.meta.title}}
              })
              setResult({...response,works:papers,topic})
            }catch{
              if(seq!==sequence.current)return
              partial=true
            }
          }
          if(partial)setError('일부 참고문헌을 조회하지 못했습니다. 확보한 초록은 그대로 사용할 수 있습니다.')
          return
        }
        if(!connected||!papers.some(w=>w.abstract))return
        start('summarize')
      }
      if(kind==='one'){
        let w=papers[row]
        if(!w.abstract){
          const detail=await reader.ReferenceDetails([w.meta.doi])
          if(seq!==sequence.current)return
          if(detail?.[0]){
            w=detail[0]
            setBibliography(old=>old&&({...old,works:old.works.map((item,i)=>i===row?w:item)}))
          }
          if(!w.abstract){setIssue({key:w.pdf||link(w),message:'공개 초록이 없습니다. DOI 링크를 확인해 주세요.'});return}
        }
        if(!connected)return
        papers=[w]
      }
      const response=await reader.SynthesizeStudies({query:topic,service,
        studies:papers.map(w=>({title:w.meta.title,abstract:w.abstract,relation:w.relation}))})
      if(seq!==sequence.current)return
      if(kind==='one'){
        const summary=response.summaries?.find(s=>s.index===1)
        if(!summary){setIssue({key:link(papers[0]),message:'초록에서 근거를 확인하지 못했습니다.'});return}
        setAbstracts(old=>({comparison:'',summaries:[...(old?.summaries??[]),{...summary,index:row+1}]}))
      }else setComparisonResult(response)
    }catch(e){
      if(seq===sequence.current){
        if(kind==='one')setIssue({key:link(works[row]),message:String(e)})
        else setError(String(e))
      }
    }finally{
      if(seq===sequence.current){task.current=undefined;setBusy(undefined)}
    }
  }
  useEffect(()=>{
    setGroupQuestion(undefined);explain(undefined);setError('');setIssue(undefined)
    showRefs(false);setExpanded(true);setRelated(undefined);setComparisonResult(undefined);setFilter('all')
    setQuery(selected.length<=120?selected.replace(/\s+/g,' '):'')
    feed.current?.scrollTo(0,0)
    if(focus?.auto&&connected)void run('explain')
    return stop
  },[focus])
  useEffect(()=>{if(privacy)stop();setGroupQuestion(undefined)},[privacy,service,connected])

  async function save(w:Study){
    if(privacy||saving||!w.pdf)return
    setSaving(w.pdf);setIssue(undefined)
    try{
      const {meta,source,url,pdf}=w
      const p=await savePDF({meta,source,url,pdf})
      setSaved(old=>new Map(old).set(pdf,p.id))
    }catch(e){setIssue({key:w.pdf,message:String(e)})}
    finally{setSaving('')}
  }
  function note(body:string,label='메모에 담기'){
    const added=memo.includes(body)
    return <button disabled={loading||added} onClick={()=>add(body)}>{added?<><Check/>메모에 담음</>:<><NotebookPen/>{label}</>}</button>
  }
  function studyCard(w:Study,i:number){
    if(refs&&needle.trim()&&!citation(w).toLowerCase().includes(needle.trim().toLowerCase()))return null
    const assignment=refs?groups?.get(i):undefined
    const summary=synthesis?.summaries.find(s=>s.index===i+1)
    const index='['+(i+1)+']'
    const author=w.meta.authors?.split('\n').filter(Boolean)??[]
    const byline=[author[0] && author[0]+(author.length>1?' 외':''),w.meta.year,w.meta.journal].filter(Boolean).join(' · ')
    const href=link(w)
    const brief=[descriptions[w.relation],citation(w),summary&&'초록 요약\n'+answerText(summary.text),summary&&'“'+summary.quote+'”'].filter(Boolean).join('\n')
    return <article key={refs?href:index+w.meta.title} className="study">
      {!refs&&<div className="study-info"><b>{index} {descriptions[w.relation]}</b><span>{w.source}</span></div>}
      <h3>{refs&&<b>{i+1}. </b>}{w.meta.title}</h3>
      <small>{byline}</small>
      {assignment&&<details className="ins-evidence">
        <summary>{assignment.label}</summary>
        <p>{assignment.reason}</p><blockquote>{assignment.quote}</blockquote>
      </details>}
      {summary && <div className="study-summary"><b>초록 요약</b><ChatAnswer text={summary.text}/></div>}
      {w.abstract?<details>
        <summary>{summary?'인용 근거와 초록':'초록 보기'}</summary>
        {summary&&<blockquote>{summary.quote}</blockquote>}<p>{w.abstract}</p>
      </details>:refs?null:<small>{w.source==='DOI'?'초록과 서지 미확인 · DOI 링크만 제공':'초록 없음 · 서지 정보만 제공'}</small>}
      <div className="ins-actions">
        {href && <button disabled={privacy} title={href} onClick={()=>reader.Visit(href).catch(e=>setIssue({key:w.pdf||href,message:String(e)}))}>
          {w.meta.doi?(refs?'DOI 열기':'DOI'):'논문'}<ArrowUpRight/></button>}
        {refs&&!summary&&(connected||!w.abstract)&&<button disabled={!!busy} onClick={()=>{setIssue(undefined);void run('one',i)}}>
          {busy==='one'&&activeRow===i?<><LoaderCircle className="spin"/>확인 중</>:connected?'초록 분석':'초록 찾기'}
        </button>}
        {note(brief,summary?'요약 담기':'서지 담기')}
        {w.pdf && (saved.has(w.pdf)?<span className="ins-saved"><Check/>보관함에 저장됨</span>:
          <button disabled={privacy||!!saving} title="보관함에 PDF 저장" onClick={()=>void save(w)}>
            {saving===w.pdf?<><LoaderCircle className="spin"/>저장 중</>:<><FilePlus2/>PDF 저장</>}
          </button>)}
      </div>
      {issue&&(issue.key===(w.pdf||href)||issue.key===href)&&<small role="alert">{issue.message}</small>}
    </article>
  }
  const verified=!!explanation?.sources?.length
  const comparison=synthesis?.comparison
  const total=bibliography?.total??0
  return <div ref={feed} hidden={hidden} className="insights" role="region" aria-label="문헌 분석">
    {focus?<section className="ins-focus">
      <div className="ins-label"><Quote/>{label}<span className="grow"/>
        {explanation&&expanded&&<button onClick={()=>browse(false)}><Search/>관련 연구</button>}
        {explanation&&<button aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>
          <span>{expanded?'설명 접기':'설명 보기'}</span><ChevronDown/></button>}
      </div>
      <p title={selected}>{selected}</p>
    </section>:!privacy&&!refs&&!result&&!busy&&<small className="ins-hint" title="원문이나 번역문에서 글을 선택하고 ‘문헌 분석’을 누르세요.">
      <TextSelect/>문장 선택 → 문헌 분석으로 개념 확인
    </small>}
    {privacy?<p role="status">보호 모드에서는 개념 설명과 외부 검색이 꺼져 있습니다.</p>:<>
      {focus && expanded && explanation && <section className="ins-explanation">
        <ChatAnswer text={explanation.text}/>
        {explanation.warning&&<small>{explanation.warning}</small>}
        {explanation.sources?.map((s,i)=><button key={i} className="ins-quote" disabled={loading} onClick={()=>reveal(s.page,s.text)}>
          <b><BookOpen/>원문 {s.page}쪽<ArrowUpRight/></b>{s.text}
        </button>)}
        <div className="ins-actions">
          {verified&&note(['['+label+'] '+selected,answerText(explanation.text),...explanation.sources.map(s=>'['+s.page+'쪽] '+s.text)].join('\n'))}
          <button onClick={()=>ask(selected)}><MessagesSquare/>이어서 질문</button>
        </div>
      </section>}
      {!connected?<div className="ins-connect">
        <small>개념 설명과 초록 요약에 사용할 AI를 연결해 주세요. 논문 검색은 바로 이용할 수 있습니다.</small>
        <button className="on" onClick={settings}>구독 설정</button>
      </div>:focus&&!verified&&!busy&&<button className="on" onClick={()=>{setExpanded(true);void run('explain')}}><Sparkles/>개념 설명</button>}
      <div className="ins-scope" role="group" aria-label="문헌 탐색 범위">
        <button aria-pressed={!refs} disabled={!!busy} aria-label="관련 연구 보기" onClick={()=>browse(false)}><Library/>관련 연구</button>
        <button aria-pressed={refs} disabled={!!busy} aria-label="참고문헌 전체 보기" title="DOI로 이 논문의 참고문헌과 공개 초록 찾기" onClick={()=>browse(true)}><BookOpen/>참고문헌{total>0&&<span>{total}편</span>}</button>
      </div>
      {!refs&&<form className="ins-search" onSubmit={e=>{e.preventDefault();void run('search')}}>
        <div className="row">
          <input ref={topicInput} id="study-topic" placeholder="연구 주제나 핵심어" aria-label="관련 연구 검색어" maxLength={120}
            value={query} onChange={e=>setQuery(e.target.value)} disabled={!!busy}/>
          <button className="primary" title={connected?'관련 연구 검색 및 초록 요약':'관련 연구 검색'} aria-label={connected?'관련 연구 검색 및 초록 요약':'관련 연구 검색'}
            disabled={!!busy||!query.trim()||!!synthesis&&result?.topic===query.trim()}><Search/>찾기</button>
        </div>
        {connected&&!result&&!busy&&<small>검색한 논문의 초록을 {provider}로 요약하고 비교합니다.</small>}
      </form>}
      {refs&&total>0&&<section className="ins-bibliography">
        <input type="search" aria-label="참고문헌 목록 검색" placeholder="제목, 저자, 연도, DOI"
          value={needle} onChange={e=>setNeedle(e.target.value)}/>
        {connected&&!groupQuestion&&eligible.length>=2&&<button className="ins-lookup" disabled={!!busy}
          title={provider+'가 논문 제목을 보고 분류 기준을 물어봅니다.'}
          onClick={()=>void run('question')}><Sparkles/>초록 비교·분류</button>}
      </section>}
      {refs&&total>0&&!groupQuestion&&<div className="ins-coverage">
        <small role="status">공개 초록 {eligible.length} / {works.length}편
          {eligible.length<2&&!busy&&' · 비교하려면 2편 이상 필요합니다.'}</small>
        {!busy&&missing>0&&<button disabled={privacy} onClick={()=>void run('details')}
          title="이미 확보한 초록을 유지하고 누락된 DOI를 다시 조회합니다">누락 초록 다시 찾기</button>}
      </div>}
      {refs&&total>0&&connected&&(groupQuestion||groups)&&<section className="ins-group">
        {groupQuestion&&<form onSubmit={e=>{e.preventDefault();if(!criterion.trim())return;if(task.current==='question')stop();void run('group')}}>
          <label htmlFor="ins-criterion">{groupQuestion.question}</label>
          <div className="ins-actions ins-presets" role="group" aria-label="기본 분류 기준">
            {standardCriteria.map(option=><button type="button" key={option} aria-pressed={criterion===option}
              onClick={()=>setCriterion(option)}>{option}</button>)}
          </div>
          {groupQuestion.options.length>0&&<small>이 문헌에 맞춘 AI 제안</small>}
          <div className="ins-actions">{[...new Set(groupQuestion.options)].filter(option=>!standardCriteria.includes(option)).map(option=>
            <button type="button" key={option} aria-pressed={criterion===option} onClick={()=>setCriterion(option)}>{option}</button>)}</div>
          <small>선택한 기준을 수정하거나 직접 입력하세요.</small>
          <input id="ins-criterion" aria-label="초록 분류 기준" maxLength={100} value={criterion} placeholder="기준 선택 또는 직접 입력"
            onChange={e=>setCriterion(e.target.value)}/>
          <small>시작하면 공개 초록 {eligible.length}편과 제목, 분류 기준을 {provider}에 보냅니다.</small>
          <div className="ins-actions"><button type="submit" disabled={(!!busy&&busy!=='question')||!criterion.trim()}>분류 시작</button>
            <button type="button" onClick={()=>{if(task.current==='question')stop();setGroupQuestion(undefined)}}>취소</button></div>
        </form>}
        {groups&&!groupQuestion&&<small>{applied} · 근거 확인 {groups.size}편 · 미분류 {total-groups.size}편</small>}
        {groups&&!groupQuestion&&<select aria-label="분류별 문헌 보기" value={category} onChange={e=>setCategory(e.target.value)}>
          <option value="">전체 {total}편</option>
          {[...categories].map(([key,count])=><option key={key} value={key}>{key==='missing'?'초록 없음':key==='unverified'?'미분류':key.slice(6)} · {count}편</option>)}
        </select>}
      </section>}
      {busy&&<div className="ins-busy" role="status"><LoaderCircle className="spin"/>{tasks[busy]}{busy==='group'&&` ${progress}/${eligible.length}편`}<span className="grow"/>
        <button onClick={stop} aria-label="문헌 분석 중지" title="중지"><Square/></button></div>}
      {error&&<small role="alert">{error}</small>}
      {refs&&!total&&!busy&&<button className="on" onClick={()=>browse(true)}>참고문헌 다시 찾기</button>}
      {result&&<>
        {!refs&&<h3 className="ins-topic">관련 연구 · {result.topic}</h3>}
        {result.warning&&<small>{result.warning}</small>}
        {!works.length&&refs?<div className="ins-empty">
          <h3>참고문헌 DOI를 찾지 못했습니다</h3>
          <small>논문 서지에 DOI를 추가하거나 관련 연구에서 제목으로 검색해 주세요.</small>
        </div>:!works.length?<div className="ins-empty"><Search/><h3>관련 연구를 찾지 못했습니다</h3>
          <button onClick={()=>topicInput.current?.select()}>검색어 바꾸기</button></div>:<>
          {synthesis?.warning&&<small>{synthesis.warning}</small>}
          {!refs&&connected&&!busy&&!synthesis&&works.some(w=>w.abstract)&&<button className="on" onClick={()=>void run('summarize')}><Sparkles/>초록 요약 및 비교</button>}
          {comparison&&<section className="ins-comparison">
            <h3>연구의 공통점과 차이점</h3>
            <ChatAnswer text={comparison}/>
            <div className="ins-actions">{note(['['+result.topic+'] 초록 비교',answerText(comparison),
              ...works.flatMap((w,i)=>comparison.includes('['+(i+1)+']')?['['+(i+1)+'] '+citation(w)]:[])].join('\n'),'비교 담기')}</div>
          </section>}
          {works.some(w=>w.relation!==works[0].relation)&&<div className="ins-filter" role="group" aria-label="인용 관계 필터">
            {(['all','reference','citing','similar'] as const).map(k=>{
              const count=k==='all'?works.length:works.filter(w=>w.relation===k).length
              return count>0&&<button key={k} aria-pressed={filter===k} onClick={()=>setFilter(k)}>
                {k==='all'?'전체':relations[k]} {count}</button>
            })}
          </div>}
          {refs&&needle.trim()&&!works.some((w,i)=>(!category||groupKey(i)===category)&&citation(w).toLowerCase().includes(needle.trim().toLowerCase()))&&<small>일치하는 참고문헌이 없습니다.</small>}
          {works.map((w,i)=>(refs?(!category||groupKey(i)===category):(filter==='all'||w.relation===filter))&&studyCard(w,i))}
        </>}
      </>}
    </>}
  </div>
}
