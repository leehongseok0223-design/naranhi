import {useEffect,useRef,useState} from 'react'
import type {ReactNode,DragEvent} from 'react'
import {ChevronDown,ChevronRight,Ellipsis,Folder,FolderOpen,FolderPlus,Inbox,Library,Plus,Tag,Trash2,X} from 'lucide-react'
import {collator,includesPaper,storage,type Entry,type FolderRow,type Folder as Collection} from './catalogData'

export function CatalogDialog({title,close,children,wide=false}:{
  title:string,close:()=>void,children:ReactNode,wide?:boolean
}){
  const dialog=useRef<HTMLDialogElement>(null)
  useEffect(()=>{
    const el=dialog.current!
    el.showModal()
    return ()=>el.close()
  },[])
  return <dialog ref={dialog} aria-label={title} className={'ct-dialog'+(wide?' ct-wide':'')} onCancel={close}>
    <div className="ct-row ct-dhead"><b>{title}</b><div className="grow"/><button className="icon" aria-label="닫기" onClick={close}><X/></button></div>
    {children}
  </dialog>
}

export const dragPaper='application/x-naranhi-paper'
const dragFolder='application/x-naranhi-folder'
interface TreeProps {
  papers:Entry[]
  rows:FolderRow[]
  scope:string
  choose:(scope:string)=>void
  tag:string
  filter:(tag:string)=>void
  add:(paperID:string,folderID:string)=>void
  change:(folder:Collection)=>void
  remove:(folder:FolderRow)=>void
}

export default function CatalogTree({papers,rows,scope,choose,tag,filter,add,change,remove}:TreeProps){
  const [editor,setEditor]=useState<Collection>()
  const [deleting,setDeleting]=useState<FolderRow>()
  const [message,setMessage]=useState('')
  const [collapsed,setCollapsed]=useState<string[]>([])
  const [drop,setDrop]=useState('')
  const [query,setQuery]=useState('')
  const list=useRef<HTMLDivElement>(null)
  const active=rows.find(f=>f.id===scope)
  useEffect(()=>{
    if(!active)return
    setCollapsed(previous=>previous.filter(id=>id===scope||!rows.find(f=>f.id===id)?.descendants.has(scope)))
    const frame=requestAnimationFrame(()=>list.current?.querySelector('.ct-chosen')?.scrollIntoView({block:'nearest'}))
    return ()=>cancelAnimationFrame(frame)
  },[scope,rows])
  const editing=rows.find(f=>f.id===editor?.id)
  const tags=new Map<string,number>()
  for(const p of papers)for(const name of p.organization.tags)tags.set(name,(tags.get(name)??0)+1)
  const filtered=[...tags].filter(([name])=>name.toLocaleLowerCase().includes(query.toLocaleLowerCase())).sort(([a],[b])=>collator.compare(a,b))

  function create(parentID?:string){setMessage('');setEditor({name:'',id:crypto.randomUUID(),parentID})}
  function submit(){
    if(!editor)return
    try{
      change(editor)
      if(editor.parentID)setCollapsed(collapsed.filter(id=>id!==editor.parentID))
      choose(editor.id);setEditor(undefined)
    }catch(e){setMessage((e as Error).message)}
  }
  function dragTarget(id:string){
    function accept(e:DragEvent){
      const types=e.dataTransfer.types
      return (id!=='all' && types.includes(dragPaper))||(id!=='unfiled'&&types.includes(dragFolder))
    }
    return {
      onDragOver:(e:DragEvent)=>{
        if(!accept(e))return
        e.preventDefault()
        e.dataTransfer.dropEffect=e.dataTransfer.types.includes(dragPaper)&&id!=='unfiled'?'copy':'move'
        setDrop(id)
      },
      onDragLeave:(e:DragEvent)=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null))setDrop('')},
      onDrop:(e:DragEvent)=>{
        setDrop('')
        if(!accept(e))return
        e.preventDefault()
        const paper=e.dataTransfer.getData(dragPaper)
        if(paper && papers.some(p=>p.id===paper))add(paper,id==='unfiled'?'':id)
        const source=rows.find(f=>f.id===e.dataTransfer.getData(dragFolder))
        if(source){
          try{
            change({id:source.id,name:source.name,parentID:id==='all'?undefined:id})
            setCollapsed(collapsed.filter(v=>v!==id))
          }catch(error){setMessage((error as Error).message)}
        }
      }
    }
  }
  function folder(id:string,label:string,count:number,row?:FolderRow){
    const expanded=!collapsed.includes(id)
    const Icon=id==='all'?Library:id==='unfiled'?Inbox:scope===id?FolderOpen:Folder
    return <div key={id} className={'ct-row ct-folder'+(scope===id?' ct-chosen':'')+(drop===id?' ct-drop':'')}
      style={{paddingLeft:row?Math.min(6,row.depth)*13:5}}
      draggable={!!row} onDragStart={e=>{
        if(!row)return
        e.dataTransfer.effectAllowed='move'
        e.dataTransfer.setData(dragFolder,id)
      }} onDragEnd={()=>setDrop('')} {...dragTarget(id)}>
      {row && (row.descendants.size>1?
        <button className="ct-tiny" aria-label={label+' 하위 폴더'} aria-expanded={expanded}
          onClick={()=>setCollapsed(expanded?[...collapsed,id]:collapsed.filter(it=>it!==id))}>
          {expanded?<ChevronDown/>:<ChevronRight/>}
        </button>:<span className="ct-indent"/>)}
      <button className="ct-folder-name" aria-current={scope===id} onClick={()=>choose(id)} title={row?.path||label}>
        <Icon/><span>{label}</span><small>{count}</small>
      </button>
      {row && <button className="ct-tiny" title="이름 및 상위 폴더 변경" aria-label={label+' 폴더 편집'}
        onClick={()=>{setMessage('');setEditor({id,name:row.name,parentID:row.parentID})}}><Ellipsis/></button>}
    </div>
  }
  return <div className="ct-nav">
    <div className="ct-folders" ref={list}>
      {folder('all','전체 논문',papers.length)}
      {folder('unfiled','미분류',papers.filter(p=>includesPaper(p,null)).length)}
      <div className="ct-row ct-nav-label"><b>폴더</b><div className="grow"/>
        <button className="ct-tiny" aria-label="새 폴더" title="새 폴더" onClick={()=>create(active?.id)}><FolderPlus/></button>
      </div>
      {!rows.length&&<button className="ct-create" onClick={()=>create()}><Plus/>첫 폴더 만들기</button>}
      {rows.map(f=>collapsed.some(id=>id!==f.id&&rows.find(r=>r.id===id)?.descendants.has(f.id))?null:
        folder(f.id,f.name,papers.filter(p=>includesPaper(p,f)).length,f))}
      {message&&!editor&&<p className="ct-alert" role="alert">{message}</p>}
    </div>
    <div className="ct-tags">
      <div className="ct-row ct-nav-label"><Tag/><b>태그</b><small>{tags.size}</small>
        <div className="grow"/>{tag&&<button className="ct-plain" onClick={()=>filter('')}>선택 해제</button>}
      </div>
      {tags.size>10&&<input aria-label="태그 검색" placeholder="태그 검색" value={query} onChange={e=>setQuery(e.target.value)}/>}
      <div className="ct-cloud">
        {filtered.map(([name,count])=><button key={name} aria-pressed={name===tag} onClick={()=>filter(tag===name?'':name)}>
          {name}<small>{count}</small></button>)}
        {!tags.size&&<small>논문을 선택해 태그를 추가하세요.</small>}
      </div>
    </div>
    <div className="ct-row ct-total"><span>저장 용량</span><div className="grow"/><b>{storage(papers.reduce((n,p)=>n+p.bytes,0))}</b></div>

    {editor&&<CatalogDialog title={editing?'폴더 편집':'새 폴더'} close={()=>setEditor(undefined)}>
      <form onSubmit={e=>{e.preventDefault();submit()}}>
        <label>폴더 이름<input autoFocus required maxLength={120} value={editor.name} onChange={e=>setEditor({...editor,name:e.target.value})}/></label>
        <label>상위 폴더<select value={editor.parentID||''} onChange={e=>setEditor({...editor,parentID:e.target.value||undefined})}>
          <option value="">최상위</option>
          {rows.filter(r=>!editing?.descendants.has(r.id)).map(r=><option value={r.id} key={r.id}>{r.path}</option>)}
        </select></label>
        {message&&<p className="ct-alert" role="alert">{message}</p>}
        <div className="ct-row ct-buttons">
          {editing&&<>
            <button type="button" className="ct-warning" aria-label="폴더 삭제" onClick={()=>{setEditor(undefined);setDeleting(editing)}}><Trash2/>삭제</button>
            <button type="button" onClick={()=>create(editing.id)}>하위 폴더 만들기</button>
          </>}
          <div className="grow"/>
          <button type="submit" className="primary">{editing?'변경 저장':'만들기'}</button>
        </div>
      </form>
    </CatalogDialog>}
    {deleting&&<CatalogDialog title="폴더 삭제" close={()=>setDeleting(undefined)}>
      <p>‘{deleting.name}’ 폴더를 삭제할까요? 논문과 다른 분류는 그대로 두고 하위 폴더를 한 단계 위로 옮깁니다.</p>
      <div className="ct-row ct-buttons"><div className="grow"/>
        <button onClick={()=>setDeleting(undefined)}>취소</button>
        <button className="ct-danger" onClick={()=>{remove(deleting);setDeleting(undefined)}}>폴더 삭제</button>
      </div>
    </CatalogDialog>}
  </div>
}
