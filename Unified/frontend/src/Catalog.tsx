import {useEffect,useMemo,useRef,useState} from 'react'
import type {PointerEvent} from 'react'
import {ArrowUpRight,BookOpen,CopyCheck,FileSearch,FileText,FolderOpen,Highlighter,Library,Link2,LoaderCircle,RotateCcw,Search,Settings,Unlink,X} from 'lucide-react'
import {reader,trackWrite,type Paper} from './bridge'
import CatalogInspector,{type Change,type Tab} from './CatalogInspector'
import CatalogTree,{CatalogDialog,dragPaper} from './CatalogTree'
import CatalogTable from './CatalogTable'
import {defaultLayout,layoutKey,parseLayout,reverseOrders} from './catalogData'
import {candidates,fileIn,folderRows,includesPaper,orders,paperList,parseFolders,parseGroups,parseOrganization,parseReading,readPercent,removeFolder,setFolder,storage} from './catalogData'
import type {DuplicateGroup,Entry,Folder,FolderRow,Order} from './catalogData'
import {entries,parseEvidence} from './researchData'
import {ResearchQueue} from './researchQueue'
import LibraryChat,{type Threads} from './LibraryChat'
import type {Batch} from './organize'
import BibliographyDialog from './BibliographyDialog'
import type {Proposal} from './bibliography'
import {destinations} from './folderCommand'
import type {ServiceID} from './bridge'
import './catalog.css'

interface Props {
  onSettings?:()=>void
  service?:ServiceID
  privacy?:boolean
  conversations?:Threads
  papers:Paper[]
  current:string
  close:()=>void
  refresh:()=>Promise<void>
  openPaper:(id:string,page?:number,quote?:string)=>void
  research:(id:string)=>void
  onRemove:(paper:Paper)=>void
  onPick:()=>void
  onSearch?:()=>void
  onAnnotate?:(id:string)=>void
}
type Section='list'|'duplicates'
type Hit={id:string,page:number,text:string}
const pages={list:'논문',duplicates:'중복 후보'}

async function readEntry(p:Paper,folders:Set<string>):Promise<Entry>{
  const [meta,org,seen,evidence,bytes]=await Promise.all([
    reader.Metadata(p.id),reader.LoadData('organization',p.id),reader.LoadData('reading',p.id),
    reader.LoadData('evidence',p.id),reader.Usage(p.id)
  ])
  const organization=parseOrganization(org)
  organization.folderIDs=organization.folderIDs.filter(id=>folders.has(id))
  return {...p,meta,organization,bytes,evidence:parseEvidence(evidence),reading:parseReading(seen,p.pages)}
}

function FullText({rows,open}:{rows:Entry[],open:(id:string,page:number)=>void}){
  const [term,setTerm]=useState('')
  const [result,setResult]=useState<Hit[]>()
  const [pending,busy]=useState(false)
  const [message,notice]=useState('')
  async function search(){
    if(!term.trim()||pending)return
    busy(true);setResult(undefined);notice('')
    try{setResult(await reader.SearchLibrary(rows.map(p=>p.id),term.trim())??[])}
    catch{notice('원문을 검색할 수 없습니다. 파일 위치와 검색어를 확인해 주세요.')}
    finally{busy(false)}
  }
  const byID=new Map(rows.map(p=>[p.id,p]))
  return <div className="ct-fulltext">
    <form className="ct-row" onSubmit={e=>{e.preventDefault();void search()}}>
      <input autoFocus type="search" aria-label="원문에서 찾기" value={term} maxLength={110}
        onChange={e=>{setTerm(e.target.value);setResult(undefined)}} disabled={pending} placeholder="원문에서 찾을 단어나 문장"/>
      <button className="primary" disabled={!term.trim()||pending}>{pending?<LoaderCircle className="spin"/>:<Search/>}검색</button>
    </form>
    <p>현재 목록 {rows.length}편의 원문에서 검색합니다. 스캔 이미지와 열 수 없는 파일은 빠질 수 있습니다.</p>
    {message&&<p className="ct-alert">{message}</p>}
    {result&&<small>{result.length===250?'처음 ':''}검색 결과 {result.length}건</small>}
    {result?.map(hit=><button className="ct-hit" key={hit.id+'-'+hit.page} onClick={()=>open(hit.id,hit.page)}>
      <b>{byID.get(hit.id)?.meta.title} · {hit.page}쪽</b><span>{hit.text}</span>
    </button>)}
  </div>
}

export default function Catalog({papers,current,close,refresh,openPaper,research,onRemove,onPick,onSearch,onAnnotate,onSettings,service='chatgpt',privacy=true,conversations}:Props){
  const [receipt,setReceipt]=useState<Batch>()
  const [lastRequest,setLastRequest]=useState<string>()
  const threads=useRef<Threads>(new Map())
  const [data,setData]=useState<Entry[]>([])
  const [folders,setFolders]=useState<Folder[]>([])
  const [groups,setGroups]=useState<DuplicateGroup[]>([])
  const [chosen,select]=useState(current)
  const [scope,setScope]=useState('all')
  const [tag,setTag]=useState('')
  const [section,setSection]=useState<Section>('list')
  const [tab,setTab]=useState<Tab>('서지')
  const [layout,setLayout]=useState(()=>{
    try{return parseLayout(localStorage.getItem(layoutKey)??'')}
    catch{return defaultLayout()}
  })
  const {sort,reverse,panes:widths}=layout
  useEffect(()=>{
    try{localStorage.setItem(layoutKey,JSON.stringify(layout))}catch{/* Keep session settings if storage is disabled. */}
  },[layout])
  const [query,setQuery]=useState('')
  const [searching,setSearching]=useState(false)
  const [importing,setImporting]=useState(false)
  const [checked,check]=useState<string[]>([])
  const [primary,setPrimary]=useState('')
  const [loading,load]=useState(true)
  const [failure,setFailure]=useState(false)
  const [attempt,retry]=useState(0)
  const [notice,notify]=useState('')
  const [saving,status]=useState<'saved'|'pending'|'error'>('saved')
  const queue=useMemo(()=>new ResearchQueue(),[])
  const changed=useRef(false)
  const latest=useRef(0)
  const paperKey=JSON.stringify(papers.map(p=>p.id))
  const loadedPapers=useRef(papers)
  const editedMetadata=useRef(new Set<string>())

  useEffect(()=>{
    let active=true
    async function read(){
      load(true);setFailure(false)
      await queue.flush()
      const [tree,selected]=await Promise.all(['folders','duplicates'].map(k=>reader.LoadData(k,'')))
      const collections=parseFolders(tree)
      const ids=new Set(collections.map(f=>f.id))
      const entries:Entry[]=[]
      // Keep bridge concurrency bounded. Opening the catalog must not render
      // every PDF or load every saved area image.
      for(let i=0;i<papers.length;i+=4){
        if(!active)return
        entries.push(...await Promise.all(papers.slice(i,i+4).map(p=>readEntry(p,ids))))
      }
      if(!active)return
      const merged=parseGroups(selected,new Set(entries.map(p=>p.id)))
      loadedPapers.current=papers
      editedMetadata.current.clear()
      setFolders(collections);setData(entries);setGroups(merged)
    }
    read().catch(()=>{if(active)setFailure(true)}).finally(()=>{if(active)load(false)})
    return ()=>{active=false}
  },[paperKey,attempt,queue])

  // Background PDF metadata repair can refresh the list without changing IDs.
  // Keep inspectors and drafts mounted, and never replace a manual edit.
  useEffect(()=>{
    if(loading||failure||loadedPapers.current===papers)return
    let active=true
    async function update(){
      const fresh=new Map<string,Entry['meta']>()
      for(let i=0;i<papers.length&&active;i+=4){
        await Promise.all(papers.slice(i,i+4).map(async p=>{
          if(!editedMetadata.current.has(p.id))fresh.set(p.id,await reader.Metadata(p.id))
        }))
      }
      if(!active)return
      loadedPapers.current=papers
      setData(prev=>prev.map(p=>{
        const meta=fresh.get(p.id)
        return meta&&!editedMetadata.current.has(p.id)?{...p,title:meta.title,meta}:p
      }))
    }
    update().catch(()=>{if(active)notify('새 서지 정보를 읽지 못했습니다.')})
    return ()=>{active=false}
  },[papers,loading,failure])

  useEffect(()=>{
    if(!notice)return
    const timer=setTimeout(()=>notify(''),3800)
    return ()=>clearTimeout(timer)
  },[notice])

  const tree=useMemo(()=>folderRows(folders),[folders])
  const folder=scope==='unfiled'?null:tree.find(f=>f.id===scope)
  const candidatesByID=useMemo(()=>candidates(data),[data])
  const grouped=new Map(groups.flatMap(g=>g.ids.map(id=>[id,g] as const)))
  const duplicates=data.filter(p=>candidatesByID.has(p.id)||grouped.has(p.id))
  const selectedTag=data.some(p=>p.organization.tags.includes(tag))?tag:''
  const base=section==='duplicates'?duplicates:data.filter(p=>includesPaper(p,folder)&&(!selectedTag||p.organization.tags.includes(selectedTag)))
  const rows=paperList(base,query,sort,reverse)
  const item=rows.find(p=>p.id===chosen)??rows[0]
  const selected=duplicates.filter(p=>checked.includes(p.id)&&!grouped.has(p.id))
  const main=selected.find(p=>p.id===primary)??selected[0]
  const state=saving==='saved'?'저장됨':saving==='pending'?'저장 중':'저장 실패'
  const name=section==='duplicates'?'중복 문헌 검토':folder?.name??(scope==='unfiled'?'미분류':'전체 논문')

  function enqueue(key:string,save:()=>Promise<void>){
    const token=++latest.current
    status('pending');changed.current=true
    trackWrite(queue.put(key,save)).then(()=>{
      if(token===latest.current)status('saved')
    }).catch(()=>{if(token===latest.current)status('error')})
  }

  function store(scope:string,id:string,value:unknown){
    const body=JSON.stringify(value)
    enqueue(scope+id,()=>reader.SaveData(scope,id,body))
  }
  function edit(id:string,patch:Change){
    if(patch.memo!==undefined)enqueue('memo'+id,()=>reader.SaveMemo(id,patch.memo!))
    if(patch.meta){
      editedMetadata.current.add(id)
      enqueue('metadata'+id,()=>reader.SaveMetadata(id,patch.meta!))
    }
    for(const key of ['evidence','organization','reading'] as const){
      if(patch[key])store(key,id,patch[key])
    }
    setData(items=>items.map(p=>p.id===id?{...p,...patch,title:patch.meta?.title??p.title}:p))
  }

  async function importReferences(rows:Proposal[]){
    const edits=rows.map(({item,next})=>{
      const {id,meta,memo,organization}=item
      const before={meta,memo,organization}
      return {id,before,after:{...before,meta:next}}
    })
    await queue.flush()
    await trackWrite(reader.ApplyOrganization({before:folders,after:folders,edits}))
    const updated=new Map(rows.map(r=>[r.item.id,r.next]))
    for(const {item,source} of rows){
      editedMetadata.current.add(item.id)
      edit(item.id,{evidence:{...item.evidence,bibSource:source,bibDate:new Date().toISOString()}})
    }
    setData(items=>items.map(p=>updated.has(p.id)?{...p,meta:updated.get(p.id)!}:p))
    changed.current=true
    notify(rows.length+'편의 서지를 저장했습니다.')
  }

  async function applyPlan(batch:Batch,request?:string){
    await queue.flush()
    await trackWrite(reader.ApplyOrganization(batch))
    const map=new Map(batch.edits.map(e=>[e.id,e.after]))
    setFolders(batch.after)
    setData(items=>items.map(p=>{
      const state=map.get(p.id)
      if(!state)return p
      editedMetadata.current.add(p.id)
      return {...p,...state,title:state.meta.title}
    }))
    changed.current=true
    const undo=!!receipt && batch.before===receipt.after && batch.after===receipt.before
    setReceipt(undo?undefined:batch)
    setLastRequest(request)
    if(section!=='list')setSection('list')
    if(request){
      const targets=destinations(batch)
      const shared=folderRows(batch.after).filter(f=>[...targets.keys()].every(id=>f.descendants.has(id)))
      choose(shared.at(-1)?.id??'all')
      select(batch.edits.find(e=>e.id===item?.id)?.id??batch.edits[0].id)
    }else if(scope!=='all'||selectedTag||query)choose('all')
    setTab('채팅')
    notify(undo?'직전 정리를 되돌렸습니다.':batch.edits.length+'편에 적용했습니다.')
  }

  async function finish(next?:()=>void){
    try{
      await trackWrite(queue.flush())
      status('saved')
      if(changed.current){await refresh();changed.current=false}
      next?.()
    }catch{status('error')}
  }

  function choose(value:string){
    setScope(value);setTag('');setQuery('');check([])
    if(section==='duplicates'){setSection('list');setTab('서지')}
  }
  function show(which:Section){
    setSection(which);check([]);setQuery('')
    setTab('서지')
    if(which==='duplicates'){setScope('all');setTag('')}
  }
  function updateFolders(next:Folder[]){
    setFolders(next);store('folders','',next)
  }
  function deleteFolder(f:FolderRow){
    updateFolders(removeFolder(folders,f.id))
    for(const p of data)if(p.organization.folderIDs.includes(f.id)){
      edit(p.id,{organization:{...p.organization,folderIDs:p.organization.folderIDs.filter(id=>id!==f.id)}})
    }
    if(scope===f.id)choose(f.parentID||'all')
  }
  function group(next:DuplicateGroup[]){
    setGroups(next);store('duplicates','',next);check([]);setPrimary('')
  }
  function open(id:string,page?:number){void finish(()=>openPaper(id,page))}

  async function saveFile(file:string,body:string){
    try{if(await reader.Export(file,body))notify('저장했습니다.')}
    catch{notify('파일을 저장하지 못했습니다.')}
  }
  function resize(e:PointerEvent<HTMLDivElement>,side:number){
    const node=e.currentTarget
    node.setPointerCapture(e.pointerId)
    const left=e.clientX
    node.onpointermove=event=>{
      if(!node.hasPointerCapture(event.pointerId))return
      const w=widths[side]+(event.clientX-left)*(side?-1:1)
      const max=innerWidth-widths[1-side]-345
      const next=[...widths]
      next[side]=Math.min(max,Math.max(side?274:155,w))
      setLayout(prev=>({...prev,panes:next}))
    }
    node.onlostpointercapture=()=>{node.onpointermove=null}
  }

  return <div className="catalog" role="dialog" aria-label="논문 보관함" aria-modal="true"
    onKeyDown={e=>{
      e.stopPropagation()
      if(e.key==='Escape'&&!e.currentTarget.querySelector('dialog[open]'))void finish(close)
      if(e.key==='s'&&(e.metaKey||e.ctrlKey)){e.preventDefault();void finish()}
    }}>
    <div className="ct-top ct-row">
      <Library/><h2>논문 보관함</h2>
      <span className="ct-pill">{papers.length}편</span>
      <div className="ct-switch">
        {entries(pages).map(([k,label])=><button key={k} aria-pressed={section===k} onClick={()=>show(k)}>
          {k==='list'?<FileText/>:<CopyCheck/>}{label}
          {k==='duplicates'&&duplicates.length>0&&<small>{duplicates.length}</small>}
        </button>)}
      </div>
      <div className="grow"/>
      {saving==='error'?<button className="ct-warning" onClick={()=>finish()}>저장 재시도</button>:<small>{state}</small>}
      {onSettings&&<button className="icon" aria-label="보관함 설정" title="설정" onClick={()=>finish(onSettings)}><Settings/></button>}
      {onSearch&&<button className="ct-find" onClick={()=>finish(onSearch)}><Search/>논문 검색</button>}
      {onAnnotate&&<button className="ct-soft" disabled={!item||loading||failure}
        onClick={()=>finish(()=>onAnnotate(item.id))}><Highlighter/>메모·형광펜</button>}
      <button onClick={()=>finish(close)}>{current?<><BookOpen/>이어 읽기</>:<><X/>닫기</>}</button>
      <button className="primary" onClick={()=>finish(onPick)}><FolderOpen/>PDF 열기</button>
    </div>
    {loading||failure?<div className="ct-empty">
      {loading?<><LoaderCircle className="spin"/>보관함 불러오는 중…</>:<>
        보관함 자료를 불러올 수 없습니다.
        <button onClick={()=>retry(attempt+1)}>다시 시도</button>
      </>}
    </div>:<div className="ct-body" style={{gridTemplateColumns:'min('+widths[0]+'px,24vw) 1px minmax(0,1fr) 1px min('+widths[1]+'px,37vw)'}}>
      <CatalogTree papers={data} rows={tree} scope={scope} choose={choose} tag={selectedTag}
        filter={tag=>{setTag(tag);if(section==='duplicates')show('list')}}
        change={f=>updateFolders(setFolder(folders,f))} remove={deleteFolder}
        add={(id,folderID)=>{
          const p=data.find(p=>p.id===id)
          if(p){edit(id,{organization:fileIn(p.organization,folderID)});notify(folderID?'폴더에 추가했습니다.':'미분류로 옮겼습니다.')}
        }}/>
      <div className="ct-grip" onPointerDown={e=>resize(e,0)}/>
      <div className="ct-center">
        <div className="ct-row ct-center-head">
          <h3>{name}</h3><span>{rows.length}편</span>
          {selectedTag&&<button className="ct-tag-filter" onClick={()=>setTag('')}>{selectedTag}<X/></button>}
          <div className="grow"/>
          <button className="ct-soft" disabled={!rows.length||loading||failure} onClick={()=>setImporting(true)}>서지 가져오기</button>
        </div>
        <div className="ct-row ct-filters">
          <div className="ct-row ct-search"><Search/>
            <input type="search" value={query} aria-label="서지 정보 검색" placeholder="제목, 저자, 연도, 학술지, DOI, 태그" onChange={e=>setQuery(e.target.value)}/>
          </div>
          <button className="ct-soft" title="본문 검색" disabled={!rows.length} onClick={()=>setSearching(true)}><FileSearch/>본문 검색</button>
          <select aria-label="정렬" value={sort+(reverse?'-reverse':'')} onChange={e=>{
            const [key,direction]=e.target.value.split('-')
            setLayout(prev=>({...prev,sort:key as Order,reverse:!!direction}))
          }}>
            {entries(orders).flatMap(([k,label])=>[
              <option key={k} value={k}>{label}</option>,
              <option key={k+'-reverse'} value={k+'-reverse'}>{reverseOrders[k]}</option>
            ])}
          </select>
          <button className="ct-tiny" aria-label="표 설정 초기화" title="열 순서, 너비, 정렬과 사이드바 너비 초기화"
            onClick={()=>setLayout(defaultLayout())}><RotateCcw/></button>
        </div>
        {section==='duplicates'&&<div className="ct-special">
          <p>제목 또는 DOI가 같은 후보입니다. 같은 연구의 파일만 선택하고 대표 문헌을 지정하세요. 개별 메모와 번역은 유지됩니다.</p>
          <div className="ct-row">
            <select aria-label="대표 문헌" value={main?.id??''} disabled={!main} onChange={e=>setPrimary(e.target.value)}>
              {!main&&<option value="">대표 문헌 선택</option>}
              {selected.map(p=><option key={p.id} value={p.id}>{p.meta.title} · {p.filename||p.id.slice(0,8)}</option>)}
            </select>
            <button disabled={selected.length<2} className="ct-soft" onClick={()=>group([...groups,{primary:main.id,ids:selected.map(p=>p.id)}])}><Link2/>{selected.length}편 묶기</button>
          </div>
        </div>}
        {rows.length?<CatalogTable layout={layout} update={setLayout} extra={section==='list'?'':'중복'}>
            {rows.map(p=>{
              const g=grouped.get(p.id)
              const percent=readPercent(p)
              return <tr key={p.id} aria-selected={p.id===item?.id} tabIndex={0} draggable
                onDragStart={e=>{e.dataTransfer.effectAllowed='copyMove';e.dataTransfer.setData(dragPaper,p.id)}}
                onClick={()=>select(p.id)}
                onKeyDown={e=>{if(e.target===e.currentTarget&&(e.key==='Enter'||e.key===' ')){e.preventDefault();select(p.id)}}}>
                {layout.columns.map(k=><td key={k} data-column={k} title={k==='read'?undefined:p.meta[k]}>
                  {k==='title'?<><div className="ct-row">
                  {section==='duplicates'&&!g?<input type="checkbox" aria-label={p.meta.title+' 묶기'}
                    checked={checked.includes(p.id)} onChange={e=>check(e.target.checked?[...checked,p.id]:checked.filter(id=>id!==p.id))}/>:
                    <button className="ct-tiny" aria-label={p.meta.title+' 상세 정보'}><FileText/></button>}
                  <button className="ct-title" title={p.meta.title+' 열기'} onClick={e=>{e.stopPropagation();open(p.id)}}>{p.meta.title}</button>
                </div>
                <div className="ct-meta">{section==='duplicates'?p.meta.doi||p.filename||p.id.slice(0,12):[...p.organization.tags,storage(p.bytes)].filter(Boolean).join(' · ')}</div></>
                  :k==='read'?<>
                    <span>{p.page} / {p.pages}쪽</span>
                    <div className="ct-progress" title={'읽음 표시 '+p.reading.readPages.length+'쪽'}><div style={{width:percent+'%'}}/></div>
                    <small>{percent}% 읽음</small>
                  </>:p.meta[k]||'—'}
                </td>)}
                {section==='duplicates'&&<td>{g?
                  <button className="ct-unlink" title="묶음 해제" onClick={()=>group(groups.filter(other=>other!==g))}>
                    {g.primary===p.id?'대표':'묶임'}<Unlink/>
                  </button>:candidatesByID.get(p.id)?.join(' · ')}</td>}
              </tr>
            })}
        </CatalogTable>:<div className="ct-empty">
          <Library/>{!data.length?'PDF를 열면 이곳에 저장됩니다.':section==='duplicates'?'일치하는 중복 후보가 없습니다.':'이 조건에 맞는 논문이 없습니다.'}
          {query&&<button onClick={()=>setQuery('')}>검색 지우기</button>}
        </div>}
        <div className="ct-row ct-foot"><span>제목을 누르면 논문이 열립니다.</span><div className="grow"/>
          <button className="ct-plain" onClick={()=>finish(()=>research(item?.id??''))}>연구 도구<ArrowUpRight/></button>
        </div>
      </div>
      <div className="ct-grip" onPointerDown={e=>resize(e,1)}/>
      {item?<CatalogInspector key={item.id} item={item} folders={tree} tab={tab} selectTab={setTab} privacy={privacy}
        chat={tab==='채팅'&&<LibraryChat item={item} papers={data} visible={rows} folders={folders} service={service} privacy={privacy}
          last={receipt} lastRequest={lastRequest} showFolder={choose} apply={applyPlan} threads={conversations??threads.current} open={(id,page,quote)=>finish(()=>openPaper(id,page,quote))}
          note={s=>{edit(item.id,{memo:[item.memo,s].filter(Boolean).join('\n\n')});setTab('메모')}}/>}
        edit={change=>edit(item.id,change)} open={page=>open(item.id,page)} research={()=>finish(()=>research(item.id))}
        remove={()=>finish(()=>onRemove(item))} status={state} notify={notify} saveFile={saveFile}/>:
        <div className="ct-empty"><FileText/>논문을 선택해 주세요.</div>}
    </div>}
    {importing&&<BibliographyDialog items={rows} privacy={privacy} close={()=>setImporting(false)} save={importReferences}/>}
    {searching&&<CatalogDialog title="본문 검색" close={()=>setSearching(false)}><FullText rows={rows} open={open}/></CatalogDialog>}
    {notice&&<button className="ct-notice" role="status" onClick={()=>notify('')}>{notice}<X/></button>}
  </div>
}
