import {useEffect,useRef,useState,type ReactNode} from 'react'
import {BookOpen,Check,ChevronRight,Copy,Download,FolderCog,FolderOpen,Maximize2,PenLine,RefreshCw,Trash2} from 'lucide-react'
import {reader,type Mark,type Metadata} from './bridge'
import {fileIn,readPercent,splitTags,storage,type Entry,type FolderRow,type Organization} from './catalogData'
import {entries,formatAPA,inspect,labels,normalize,verified} from './researchData'
import {CatalogDialog} from './CatalogTree'

declare const __EXAMPLE_HASH__: string
export const tabs=['서지','메모','채팅','표시'] as const
export type Tab=typeof tabs[number]
export type Change=Partial<Pick<Entry,'meta'|'memo'|'evidence'|'organization'|'reading'>>
interface Props {
  privacy:boolean
  item:Entry
  chat?:ReactNode
  folders:FolderRow[]
  tab:Tab
  selectTab:(tab:Tab)=>void
  edit:(patch:Change)=>void
  open:(page?:number)=>void
  research:()=>void
  remove:()=>void
  status:string
  notify:(message:string)=>void
  saveFile:(name:string,content:string)=>void
}

function MetadataEditor({initial,close,save,privacy,update}:{initial:Metadata,close:()=>void,save:(m:Metadata)=>void,privacy:boolean,update:boolean}){
  const [m,set]=useState(initial)
  const [busy,setBusy]=useState(false)
  const [message,report]=useState('')
  const [matches,showMatches]=useState<Metadata[]>([])
  const [suggestion,suggest]=useState<Metadata>()
  const started=useRef(false)
  const current=normalize(m)
  const differences=entries(labels).filter(([key])=>suggestion?.[key] && suggestion[key]!==current[key])
  function compare(found:Metadata){
    const next={...m}
    const added:string[]=[]
    for(const [key,label] of entries(labels)){
      if(!current[key] && found[key]){
        next[key]=found[key]
        added.push(label)
      }
    }
    set(next)
    suggest(found)
    showMatches([])
    report(added.length?added.join(', ')+' 항목을 채웠습니다. 검토 후 서지 저장을 눌러 주세요.':
      entries(labels).some(([key])=>found[key] && found[key]!==current[key])?'다른 값은 선택한 항목만 바뀝니다.':'새로 반영할 정보가 없습니다.')
  }
  async function fill(){
    if(privacy||busy)return
    const {doi,title}=current
    setBusy(true)
    showMatches([])
    suggest(undefined)
    report(doi?'Crossref에서 DOI를 조회하고 있습니다.':'제목으로 논문을 찾고 있습니다.')
    try{
      if(!doi){
        if(!title){report('제목 또는 DOI를 입력해 주세요.');return}
        const works=await reader.SearchWorks({title,query:'',author:'',journal:'',from:'',to:'',keyword:false,open:false,extended:false})
        const results=(works??[]).map(w=>normalize(w.meta)).filter(x=>x.title&&x.doi).slice(0,8)
        showMatches(results)
        report(results.length?'제목과 저자를 확인하고 일치하는 논문을 선택하세요.':'DOI가 있는 결과가 없습니다. 제목을 수정하거나 DOI를 입력하세요.')
        return
      }
      const result=await reader.LookupBibliography(doi)
      const found=normalize(result.meta)
      if(found.doi.toLowerCase()!==doi.toLowerCase())throw Error()
      compare({...found,doi})
      report(text=>result.source+' · '+text)
    }catch{report('서지를 불러오지 못했습니다. 제목, DOI와 연결 상태를 확인한 뒤 다시 조회하세요.')}
    finally{setBusy(false)}
  }
  useEffect(()=>{
    if(update&&!started.current){started.current=true;void fill()}
  },[])
  return <CatalogDialog title="서지 정보 편집" close={close}>
    <form onSubmit={e=>{e.preventDefault();if(!busy&&m.title.trim())save(normalize(m))}}>
      <div className="ct-row ct-lookup">
        <button type="button" disabled={privacy||busy||!(current.doi||current.title)} onClick={fill}>
          <RefreshCw/>{current.doi?'DOI 재조회':'제목으로 DOI 찾기'}
        </button>
        <small>{privacy?'비공개 모드에서는 직접 입력하세요.':current.doi?'Crossref → DataCite → OpenAlex 순으로 DOI만 조회합니다.':'외부 학술 검색에 제목을 전송합니다.'}</small>
      </div>
      {message&&<p role="status">{message}</p>}
      <div className="ct-results">
        {matches.map((x,i)=><button key={i} type="button" onClick={()=>compare(x)}>
          <b>{x.title}</b><small>{[x.authors,x.year,x.journal,x.doi].filter(Boolean).join(' · ')}</small>
        </button>)}
        {suggestion&&differences.map(([key,label])=><button type="button" key={key} onClick={()=>set({...m,[key]:suggestion[key]})}>
          <b>{label} 변경 적용</b><span>{current[key]} → {suggestion[key]}</span>
        </button>)}
      </div>
      <fieldset onChange={()=>{suggest(undefined);showMatches([]);report('')}} disabled={busy} className="ct-form-grid" style={{border:0,padding:0,margin:0}}>
        {entries(labels).map(([key,label])=><label key={key} className={['title','authors','doi','journal'].includes(key)?'ct-entire':''}>{label}
          {key==='title'||key==='authors'?
          <textarea rows={2} required={key==='title'} placeholder={key==='authors'?'저자를 줄바꿈 또는 세미콜론으로 구분':''}
            value={m[key]} onChange={e=>set({...m,[key]:e.target.value})}/>:
          <input value={m[key]} onChange={e=>set({...m,[key]:e.target.value})}/>}
        </label>)}
      </fieldset>
      <div className="ct-row ct-buttons"><div className="grow"/><button type="button" onClick={close}>취소</button>
        <button type="submit" className="primary" disabled={busy||!m.title.trim()}>서지 저장</button></div>
    </form>
  </CatalogDialog>
}

function OrganizationEditor({folders,initial,close,save}:{
  folders:FolderRow[],initial:Organization,close:()=>void,save:(o:Organization)=>void
}){
  const [names,setNames]=useState(initial.tags.join(', '))
  const [ids,setIDs]=useState(initial.folderIDs)
  return <CatalogDialog title="폴더와 태그 편집" close={close}>
    <form onSubmit={e=>{e.preventDefault();save({folderIDs:ids,tags:splitTags(names)})}}>
      <div className="ct-row"><b>폴더 {ids.length}개 선택</b><div className="grow"/>
        <button type="button" className="ct-plain" onClick={()=>setIDs([])}>모두 해제</button></div>
      <div className="ct-checklist">
        {!folders.length&&<small>왼쪽 폴더 목록에서 새 폴더를 만들어 주세요.</small>}
        {folders.map(f=><label className="ct-check" key={f.id} title={f.path} style={{paddingLeft:Math.min(f.depth,6)*14}}>
          <input type="checkbox" checked={ids.includes(f.id)}
            onChange={e=>setIDs(e.target.checked?[...ids,f.id]:ids.filter(id=>id!==f.id))}/>{f.name}</label>)}
      </div>
      <label>태그<input value={names} placeholder="교육, 인공지능, 논문 검토" onChange={e=>setNames(e.target.value)}/></label>
      <div className="ct-row ct-buttons"><small>여러 태그는 쉼표로 구분하세요.</small><div className="grow"/>
        <button type="submit" className="primary">분류 저장</button></div>
    </form>
  </CatalogDialog>
}

function MarkPreview({item,open,saveFile,copy}:Pick<Props,'item'|'open'|'saveFile'>&{copy:(text:string)=>void}){
  const [items,set]=useState<Mark[]>()
  const [error,fail]=useState(false)
  useEffect(()=>{
    let live=true
    reader.Marks(item.id).then(m=>{if(live)set((m??[]).sort((a,b)=>a.page-b.page))})
      .catch(()=>{if(live)fail(true)})
    return ()=>{live=false}
  },[item.id])
  if(error)return <p className="ct-alert">저장된 표시를 불러올 수 없습니다.</p>
  if(!items)return <small>표시 불러오는 중…</small>
  if(!items.length)return <small>읽기 화면에서 형광펜이나 영역 표시를 사용하면 여기에 모입니다.</small>
  return items.map(m=><div className="ct-mark" key={m.id}>
    <div className="ct-row">
      <i style={{backgroundColor:m.color}}/>{m.page}쪽 · {m.side==='original'?'원문':'번역'}<div className="grow"/>
      {m.image?<button className="ct-tiny" aria-label="영역 PNG 저장" onClick={()=>saveFile('영역-'+m.page+'쪽.png',m.image!)}><Download/></button>:
        <button className="ct-tiny" aria-label="발췌 복사" onClick={()=>copy(m.text)}><Copy/></button>}
    </div>
    <button onClick={()=>open(m.page)} title={m.page+'쪽 열기'}>
      {m.image?<img alt="선택한 영역" src={m.image} loading="lazy"/>:<span>{m.text}</span>}
    </button>
  </div>)
}

export default function CatalogInspector(props:Props){
  const {item:p,folders,tab,selectTab,edit,open,research,remove,status,notify,saveFile}=props
  const [dialog,setDialog]=useState<'memo'|'metadata'|'update'|'organization'|null>(null)
  const {missing,fingerprint}=inspect(p.meta)
  const checked=verified(p)
  const groups=folders.filter(f=>p.organization.folderIDs.includes(f.id))
  const {readPages}=p.reading
  const read=readPages.includes(p.page)
  const close=()=>setDialog(null)
  const updateMemo=(memo:string)=>edit({memo})

  async function copy(text:string){
    try{
      if(window.runtime){if(!await window.runtime.ClipboardSetText(text))throw Error()}
      else await navigator.clipboard.writeText(text)
      notify('복사했습니다.')
    }catch{notify('클립보드에 복사하지 못했습니다.')}
  }
  return <div className="ct-inspector">
    <div className="ct-tab-list">{tabs.map(t=><button key={t} aria-pressed={tab===t} onClick={()=>selectTab(t)}>{t}</button>)}</div>
    {tab==='채팅'?props.chat:<div className="ct-inspect-body" key={tab}>
      <div className="ct-inspect-title">{p.meta.title}</div>
      <div className="ct-meta">{[p.meta.authors,p.meta.year].filter(Boolean).join(' · ')||
        (p.id==='demo'||(typeof __EXAMPLE_HASH__!=='undefined'&&p.id===__EXAMPLE_HASH__)?'예제 논문 · 실제 출판 정보가 없습니다.':'저자 및 발행 연도 미입력')}</div>
      {tab==='서지'&&<>
        <div className="ct-row ct-heading"><b>서지 정보</b><div className="grow"/>
          <button className="ct-soft" disabled={props.privacy} title={props.privacy?'개인정보 보호 모드에서 조회할 수 없습니다.':p.meta.doi?'DOI 재조회':'제목으로 DOI 찾기'} onClick={()=>setDialog('update')}><RefreshCw/>서지 업데이트</button><button className="ct-plain" onClick={()=>setDialog('metadata')}><PenLine/>서지 편집</button></div>
        {p.evidence.bibSource&&p.evidence.bibDate&&<small>최근 가져오기 · {p.evidence.bibSource} · {new Date(p.evidence.bibDate).toLocaleDateString('ko-KR')}</small>}
        <dl className="ct-facts">
          {entries(labels).filter(([k])=>k!=='title'&&k!=='authors').map(([k,label])=>
            <div key={k}><dt>{k==='pages'?'쪽수':label}</dt><dd>{p.meta[k]||'—'}</dd></div>)}
        </dl>
        <div className="ct-apa">
          <div className="ct-row"><b>APA 참고문헌</b><div className="grow"/>
            {checked&&<button className="ct-plain" onClick={()=>copy(formatAPA(p.meta).reference)}><Copy/>복사</button>}
          </div>
          {missing.length?<p>{missing.join(', ')} 항목을 확인해 주세요.</p>:<>
            <p>{formatAPA(p.meta).reference}</p>
            <label className="ct-check"><input type="checkbox" checked={checked} onChange={e=>edit({evidence:{...p.evidence,verified:e.target.checked?fingerprint:undefined}})}/>원문 대조 완료</label>
          </>}
        </div>
        <div className="ct-row ct-heading"><b>폴더와 태그</b><div className="grow"/>
          <button className="ct-plain" onClick={()=>setDialog('organization')}><FolderCog/>분류 편집</button>
        </div>
        <div className="ct-classify">
          {groups.length?groups.map(f=><div key={f.id}><FolderOpen/>{f.path}</div>):<small>미분류</small>}
          {p.organization.tags.length>0&&<div className="ct-cloud">{p.organization.tags.map(t=><span key={t}>{t}</span>)}</div>}
          {folders.length>0&&<select aria-label="한 폴더로 이동" value="" onChange={e=>edit({organization:fileIn(p.organization,e.target.value==='unfiled'?'':e.target.value,true)})}>
            <option value="" disabled>한 폴더로 이동…</option>
            <option value="unfiled">미분류</option>
            {folders.map(f=><option value={f.id} key={f.id}>{f.path}</option>)}
          </select>}
        </div>
        <div className="ct-row ct-heading"><b>읽기 기록</b><div className="grow"/><span>{readPercent(p)}% 읽음</span></div>
        <div className="ct-row ct-stats">읽던 위치 {p.page} / {p.pages}쪽<div className="grow"/>읽음 표시 {readPages.length}쪽</div>
        <button className="ct-soft" aria-pressed={read} onClick={()=>edit({reading:{readPages:read?readPages.filter(n=>n!==p.page):[...readPages,p.page].sort((a,b)=>a-b)}})}>
          {read?<Check/>:<BookOpen/>}{p.page}쪽 {read?'읽음 해제':'읽음 표시'}</button>
        <div className="ct-row ct-heading"><b>파일 정보</b><div className="grow"/><span>{storage(p.bytes)}</span></div>
        <div className="ct-meta">{p.filename||p.title}</div>
        <div className="ct-row ct-file-actions">
          {p.id!=='demo'&&<button onClick={()=>reader.Reveal(p.id).catch(()=>notify('원본 위치를 열 수 없습니다. PDF를 다시 연결해 주세요.'))}><FolderOpen/>파일 위치</button>}
          <button className="ct-warning" onClick={remove}><Trash2/>보관함에서 삭제</button>
        </div>
      </>}
      {tab==='메모'&&<>
        <div className="ct-row ct-heading"><b>논문 메모</b><div className="grow"/>
          <button className="ct-plain" onClick={()=>setDialog('memo')}><Maximize2/>크게 편집</button>
        </div>
        <textarea className="ct-memo" aria-label="보관함 논문 메모" placeholder="논문에서 발견한 점을 적어 보세요." value={p.memo} onChange={e=>updateMemo(e.target.value)}/>
        <small>{p.memo.length}자 · {status}</small>
      </>}
      {tab==='표시'&&<><div className="ct-heading"><b>저장한 표시</b></div>
        <MarkPreview item={p} open={open} saveFile={saveFile} copy={copy}/></>}
    </div>}
    <div className="ct-row ct-inspect-actions">
      <button onClick={research}>연구 도구<ChevronRight/></button>
      <button className="primary" onClick={()=>open()}><BookOpen/>{p.page}쪽 열기</button>
    </div>
    {dialog==='organization'&&<OrganizationEditor folders={folders} initial={p.organization} close={close} save={organization=>{edit({organization});close()}}/>}
    {(dialog==='metadata'||dialog==='update')&&<MetadataEditor update={dialog==='update'} privacy={props.privacy} initial={p.meta} close={close} save={meta=>{edit({meta});close()}}/>}
    {dialog==='memo'&&<CatalogDialog title="논문 메모" close={close} wide>
      <h2>{p.meta.title}</h2>
      <textarea autoFocus aria-label="메모 크게 편집" value={p.memo} onChange={e=>updateMemo(e.target.value)} placeholder="여기에 논문 메모를 작성하세요."/>
      <div className="ct-row ct-buttons"><small>{p.memo.length}자 · {status}</small><div className="grow"/>
        <button onClick={()=>copy(p.memo)} disabled={!p.memo}><Copy/>복사</button>
        <button onClick={()=>saveFile('논문 메모.txt',p.memo)} disabled={!p.memo}><Download/>내보내기</button>
        <button className="primary" onClick={close}>완료</button>
      </div>
    </CatalogDialog>}
  </div>
}
