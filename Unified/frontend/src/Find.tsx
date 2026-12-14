import {useEffect,useRef,useState} from 'react'
import { Search, X } from 'lucide-react'
import {reader} from './bridge'
import type {Paper} from './bridge'

export default function Find({paper,close,jump}:{paper:Paper,close:()=>void,jump:(n:number)=>void}){
  const ref=useRef<HTMLDialogElement>(null)
  const [q,setQ]=useState('')
  const [notice,setNotice]=useState('')
  const [hits,setHits]=useState<{page:number,text:string}[]>([])
  const generation=useRef(0)
  async function run(term:string) {
    const token=++generation.current
    setNotice('본문 확인 중')
    try{
      const data=term?await reader.SearchLibrary([paper.id],term):await reader.Outline(paper.id)
      if(token!==generation.current)return
      setHits(data)
      setNotice(term?data.length+'쪽에서 찾았습니다.':data.length?'목차':'표시할 목차가 없습니다.')
    }catch(e){if(token===generation.current)setNotice(String(e))}
  }
  useEffect(()=>{ref.current?.showModal();void run('')},[])
  return <dialog className="reader-dialog" ref={ref} onCancel={close}>
    <div className="row"><h2>본문 찾기</h2><div className="grow"/><button onClick={close} className="icon"><X/></button></div>
    <form className="row" onSubmit={e=>{e.preventDefault();void run(q.trim())}}>
      <input aria-label="찾을 내용" autoFocus value={q} onChange={e=>setQ(e.target.value)} placeholder="원문에서 검색"/>
      <button className="primary"><Search/>찾기</button>
      <button type="button" onClick={()=>{setQ('');void run('')}}>목차</button>
    </form>
    <p>{notice}</p>
    {hits.map((h,i)=><button className="hit" key={i} onClick={()=>jump(h.page)}><b>{h.page}쪽</b>{h.text}</button>)}
  </dialog>
}
