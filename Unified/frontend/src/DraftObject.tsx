import {useLayoutEffect,useRef,useState} from 'react'
import type {ObjectData} from './researchData'
import {ImagePlus, Trash2, X} from 'lucide-react'

export function DraftObject({data}:{data:ObjectData}) {
  return <figure className="rs-object">
    {data.cells && <table><tbody>{data.cells.map((row,i)=><tr key={i}>{row.map((text,j)=>
      i?<td key={j}>{text}</td>:<th key={j}>{text}</th>)}</tr>)}</tbody></table>}
    {data.image && <img src={data.image} alt={data.caption||'그림'}/>}
    {data.caption && <figcaption>{data.caption}</figcaption>}
  </figure>
}

async function png(file:File){
  if(!/^image\/(jpeg|png|webp)$/.test(file.type))throw Error('PNG, JPEG, WebP 파일을 선택하세요.')
  const bitmap=await createImageBitmap(file)
  try {
    const canvas=document.createElement('canvas')
    let scale=Math.min(1,1800/Math.max(bitmap.width,bitmap.height))
    for(;;scale*=.8){
      canvas.width=Math.max(1,Math.round(bitmap.width*scale))
      canvas.height=Math.max(1,Math.round(bitmap.height*scale))
      canvas.getContext('2d')!.drawImage(bitmap,0,0,canvas.width,canvas.height)
      const url=canvas.toDataURL('image/png')
      if(url.startsWith('data:image/png;') && url.length<1800000)return url
      if(Math.max(canvas.width,canvas.height)<500)throw Error('그림 크기를 줄여 주세요.')
    }
  } finally {bitmap.close()}
}
export function ObjectDialog({initial,file,editing,close,apply}:{
  initial:ObjectData;file?:File;editing:boolean;close:()=>void;apply:(data?:ObjectData)=>void
}){
  const dialog=useRef<HTMLDialogElement>(null)
  const [caption,setCaption]=useState(initial.caption)
  const [cells,setCells]=useState(initial.cells)
  const [image,setImage]=useState(initial.image)
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const task=useRef(0)
  async function load(f:File){
    const id=++task.current
    setBusy(true);setError('')
    try{const result=await png(f); if(id===task.current)setImage(result)}
    catch{if(id===task.current)setError('그림을 열 수 없습니다. PNG, JPEG, WebP 파일을 선택하세요.')}
    finally{if(id===task.current)setBusy(false)}
  }
  useLayoutEffect(()=>{
    dialog.current!.showModal()
    if(file)void load(file)
  },[])
  function put(i:number,j:number,values:string[][]){
    if(!cells)return
    const rows=Math.max(cells.length,i+values.length)
    const cols=Math.max(cells[0].length,...values.map(r=>j+r.length))
    if(rows>100||cols>20){setError('표는 최대 100행 20열까지 입력할 수 있습니다.');return}
    setError('')
    setCells(Array.from({length:rows},(_,a)=>Array.from({length:cols},(_,b)=>values[a-i]?.[b-j]??cells[a]?.[b]??'')))
  }
  const name=(cells?'표':'그림')+(editing?' 편집':' 삽입')
  return <dialog ref={dialog} className="rs-object-dialog" aria-label={name} onCancel={close}>
    <div className="rs-line rs-apart"><h3>{name}</h3><button aria-label="닫기" onClick={close}><X/></button></div>
    <input aria-label={cells?'표 제목':'그림 설명'} placeholder={cells?'표 제목 (선택)':'그림 설명 (선택)'} maxLength={300} value={caption} onChange={e=>setCaption(e.target.value)}/>
    {cells?<>
      <div className="rs-line rs-wrap"><small>{cells.length}행 × {cells[0].length}열</small>
        <button onClick={()=>put(cells.length,0,[['']])}>＋ 행</button>
        <button onClick={()=>put(0,cells[0].length,[['']])}>＋ 열</button>
        <button disabled={cells.length<=1} onClick={()=>setCells(cells.slice(0,-1))}>마지막 행 삭제</button>
        <button disabled={cells[0].length<=1} onClick={()=>setCells(cells.map(row=>row.slice(0,-1)))}>마지막 열 삭제</button>
      </div>
      <div className="rs-grid-scroll"><table><tbody>{cells.map((row,i)=><tr key={i}>{row.map((text,j)=>
        <td key={j}><input aria-label={(i+1)+'행 '+(j+1)+'열'} placeholder={i?'':'열 제목'} value={text}
          onChange={e=>put(i,j,[[e.target.value]])} onPaste={e=>{
            const t=e.clipboardData.getData('text/plain')
            if(/[\t\r\n]/.test(t)){e.preventDefault();put(i,j,t.replace(/\r\n?/g,'\n').replace(/\n$/,'').split('\n').map(s=>s.split('\t')))}
          }}/></td>)}</tr>)}</tbody></table></div>
      <small>첫 행은 머리글입니다. 엑셀에서 복사한 셀을 붙여넣을 수 있습니다.</small>
    </>:<>
      <label className="rs-file"><ImagePlus/>{image?'그림 교체':'그림 선택'}<input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{const f=e.target.files?.[0];if(f)void load(f)}}/></label>
      {busy?<p>그림을 불러오는 중…</p>:image?<img src={image} alt="그림 미리보기"/>:<small>PNG · JPEG · WebP</small>}
    </>}
    {error&&<p role="alert">{error}</p>}
    <div className="rs-line">{editing&&<button onClick={()=>apply()}><Trash2/>삭제</button>}<div className="grow"/>
      <button onClick={close}>취소</button><button className="primary" disabled={busy||(!cells&&!image)} onClick={()=>apply({caption:caption.trim(),cells,image})}>{editing?'수정 완료':'본문에 넣기'}</button></div>
  </dialog>
}
