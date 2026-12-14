import {useLayoutEffect,useRef,useState} from 'react'
import type {Dispatch,PointerEvent,ReactNode,SetStateAction} from 'react'
import {ArrowDown,ArrowUp,GripVertical} from 'lucide-react'
import {columnLabels,columnWidths,descending,minimum,maximum,moveColumn} from './catalogData'
import type {Column,CatalogLayout} from './catalogData'

type Props={
  children:ReactNode
  layout:CatalogLayout
  update:Dispatch<SetStateAction<CatalogLayout>>
  extra:string
}

export default function CatalogTable({children,layout,update,extra}:Props){
  const scroller=useRef<HTMLDivElement>(null)
  const [available,setAvailable]=useState(0)
  const [drag,setDrag]=useState<Column>()
  const [target,setTarget]=useState<Column>()
  const [announcement,speak]=useState('')
  useLayoutEffect(()=>{
    const el=scroller.current!
    const measure=()=>setAvailable(el.clientWidth)
    const observer=new ResizeObserver(measure)
    observer.observe(el);measure()
    return ()=>observer.disconnect()
  },[])
  const {columns,sort,reverse}=layout
  const extraWidth=extra?93:0
  const widths=columnWidths(layout,available-extraWidth)
  const total=columns.reduce((sum,k)=>sum+widths[k],extraWidth)
  function setWidth(k:Column,value?:number){
    const size=value===undefined?undefined:Math.round(Math.min(maximum[k],Math.max(minimum[k],value)))
    update(prev=>({...prev,widths:{...prev.widths,[k]:size}}))
  }
  function startResize(e:PointerEvent<HTMLSpanElement>,k:Column){
    if(e.button!==0)return
    e.stopPropagation()
    const node=e.currentTarget,start=e.clientX,initial=widths[k]
    node.setPointerCapture(e.pointerId)
    node.onpointermove=event=>{
      if(node.hasPointerCapture(event.pointerId))setWidth(k,initial+event.clientX-start)
    }
    node.onlostpointercapture=()=>{node.onpointermove=null}
  }
  function move(from:Column,to:Column){
    if(from!==to){
      const next=moveColumn(columns,from,to)
      update(prev=>({...prev,columns:next}))
      speak(columnLabels[from]+' 열을 '+(next.indexOf(from)+1)+'번째로 이동했습니다.')
    }
    setDrag(undefined);setTarget(undefined)
  }
  return <div className="ct-scroll" role="region" tabIndex={0} aria-label="보관함 표 · 좌우 스크롤" ref={scroller}>
    <span role="status" className="ct-sr">{announcement}</span>
    <table className="ct-table" style={{width:total}}>
      <colgroup>
        {columns.map(k=><col key={k} style={{width:widths[k]}}/>)}
        {extra&&<col style={{width:extraWidth}}/>}
      </colgroup>
      <thead><tr>
        {columns.map((k,i)=>{
          const title=columnLabels[k],down=descending(k,reverse)
          const drop=drag&&drag!==k&&target===k?(columns.indexOf(drag)<i?'after':'before'):''
          return <th scope="col" key={k} data-column={k} data-drop={drop}
            aria-sort={sort===k?(down?'descending':'ascending'):'none'}
            onDragOver={e=>{if(drag){e.preventDefault();e.dataTransfer.dropEffect='move';setTarget(k)}}}
            onDrop={e=>{if(drag){e.preventDefault();move(drag,k)}}}>
            <button draggable className="ct-col" aria-label={title+' 정렬'} aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight"
              title={title+' 정렬 · 드래그 또는 Alt + ← → 로 순서 변경'}
              onClick={()=>update(prev=>({...prev,sort:k,reverse:prev.sort===k&&!prev.reverse}))}
              onDragStart={e=>{
                e.dataTransfer.effectAllowed='move'
                e.dataTransfer.setData('application/x-naranhi-column',k)
                setDrag(k)
              }}
              onDragEnd={()=>{setDrag(undefined);setTarget(undefined)}}
              onKeyDown={e=>{
                if(!e.altKey||!['ArrowLeft','ArrowRight'].includes(e.key))return
                e.preventDefault()
                const to=columns[i+(e.key==='ArrowRight'?1:-1)]
                if(to){
                  move(k,to)
                  const node=e.currentTarget
                  requestAnimationFrame(()=>{node.focus();node.scrollIntoView({block:'nearest',inline:'nearest'})})
                }
              }}>
              <GripVertical className="ct-grip-icon"/>{title}
              {sort===k&&(down?<ArrowDown/>:<ArrowUp/>)}
            </button>
            <span className="ct-resize" role="separator" aria-orientation="vertical" aria-label={title+' 열 너비'}
              tabIndex={0} aria-valuemin={minimum[k]} aria-valuemax={maximum[k]} aria-valuenow={widths[k]}
              title="드래그 또는 ← → 로 너비 조절 · 두 번 클릭하면 자동 너비"
              onDoubleClick={()=>setWidth(k)} onPointerDown={e=>startResize(e,k)}
              onKeyDown={e=>{
                if(e.key==='Home'){e.preventDefault();setWidth(k);return}
                if(!['ArrowLeft','ArrowRight'].includes(e.key))return
                e.preventDefault();setWidth(k,widths[k]+(e.key==='ArrowRight'?1:-1)*(e.shiftKey?1:12))
              }}/>
          </th>
        })}
        {extra&&<th scope="col">{extra}</th>}
      </tr></thead>
      <tbody>{children}</tbody>
    </table>
  </div>
}
