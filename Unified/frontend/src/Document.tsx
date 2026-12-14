import {figureArea,figureSlots} from './figure'
import { useLayoutEffect, useMemo, useRef, useState, useEffect } from 'react'
import {readingTurn,uprightGeometry,uprightPage} from './sideways'
import {rotatedSheet} from './rotation'
import type { CSSProperties, ReactNode } from 'react'
import type { Page } from './bridge'
import Translation, {translatedInk} from './Translation'
import { headingTag, layout } from './layout'
import { cells, readingDocument } from './reading'
import './reading.css'
import {needsCleanText,ScanPage,ScanText} from './Scan'
import type {Placement} from './Scan'
import { isScannedCover } from './cover'

declare const __EXAMPLE_HASH__: string

function Figure({page,caption}:{page:Page,caption:string}){
  const ref=useRef<HTMLCanvasElement>(null)
  useLayoutEffect(()=>{
    const canvas=ref.current,area=figureArea(page,caption)
    if(!canvas || !area)return
    const image=new Image()
    image.onload=()=>{
      const ctx=canvas.getContext('2d')
      if(!ctx)return
      const sx=image.naturalWidth/page.width,sy=image.naturalHeight/page.height
      const scale=Math.min(sx,1600/area.width,1800/area.height)
      const w=canvas.width=Math.ceil(area.width*scale),h=canvas.height=Math.ceil(area.height*scale)
      ctx.drawImage(image,area.x*sx,area.y*sy,area.width*sx,area.height*sy,0,0,w,h)
      // Ignore blank gaps and trim the surrounding paper.
      const pixels=ctx.getImageData(0,0,w,h)
      let left=w,right=0,top=h,bottom=0,count=0
      for(let i=0;i<w*h;i++){
        const j=i*4,d=pixels.data
        if(d[j+3]<100 || Math.min(d[j],d[j+1],d[j+2])>208)continue
        const x=i%w,y=Math.floor(i/w)
        left=Math.min(left,x);right=Math.max(right,x)
        top=Math.min(top,y);bottom=Math.max(bottom,y);count++
      }
      if(count<w*h*.002 || bottom-top<h*.16 || right-left<w*.15)return
      canvas.width=right-left+9
      canvas.height=bottom-top+9
      ctx.putImageData(pixels,4-left,4-top)
      canvas.hidden=false
    }
    image.src=page.image
    return ()=>{image.onload=null;canvas.hidden=true}
  },[page,caption])
  return <figure className="doc-figure"><canvas ref={ref} hidden aria-hidden="true"/>
    <figcaption className="doc-caption">{caption}</figcaption></figure>
}

export function TextPage({text,page}:{text:string,page:Page}) {
  const doc=useMemo(()=>readingDocument(uprightGeometry(page,readingTurn(page)),text,layout),[page,text])
  const figures=useMemo(()=>figureSlots(page,text,doc.blocks),[page,text,doc])
  const summary=doc.title && doc.author && doc.info.length>=3 && doc.blocks.length &&
    doc.blocks.every(b=>b.kind==='body'||b.kind==='keywords')
  return <article className="reading doc-reading">
    {doc.title && <h1>{doc.title}</h1>}
    {doc.author && <p className="doc-author">{doc.author}</p>}
    {!!doc.info.length && <details key={page.number} className="doc-info">
      <summary>{doc.title?'학술지 및 출판 정보':'머리말 및 쪽 정보'}</summary>
      {doc.info.map((line,i)=><p key={i}>{/[:：]$/.test(line)?<b>{line}</b>:line}</p>)}
    </details>}
    {!!summary && <h2 className="doc-inferred" title="첫 쪽의 배치로 추정한 구분입니다.">{/[가-힣]/.test(doc.title)?'초록':'Abstract'}</h2>}
    {doc.blocks.map((b,i)=>{
      if(b.kind==='table')return <div className="text-table" key={i}><table><tbody>
        {b.rows.map((r,j)=><tr key={j}>{r.map((cell,n)=><td key={n}>{cell}</td>)}</tr>)}
      </tbody></table></div>
      if(b.kind==='heading'){
        const Heading=headingTag(b.text)
        return <Heading key={i}>{b.text}</Heading>
      }
      if(b.kind==='contents')return <p className="doc-contents" key={i}>
        <span>{b.text}</span><i aria-hidden="true"/><span>{b.number}</span>
      </p>
      if(b.kind==='caption' && figures.has(i))return <Figure key={i} page={page} caption={b.text}/>
      const list=/^\s*(?:\d+[.)]|[•▪])\s+/.test(b.text)
      return <p className={'doc-'+b.kind+(list?' doc-item':'')} key={i}>{b.text}</p>
    })}
    {!text.trim() && '추출할 수 있는 텍스트가 없습니다.'}
  </article>
}

// Match short tabular rows by column count, keeping the PDF's lines, fills,
// figures and numbers intact. Unknown structures always retain the full text.
function positionedRows(page:Page,text:string) {
  if (page.originalRows?.some(Boolean) || page.lines?.some(l=>l.clipped || l.vertical) || !page.background || !page.text.includes('\t') || page.lines.length>650) return
  const originals=page.text.split('\n').filter(x=>x.trim()).map(cells)
  const translated=text.split(/\r?\n/).filter(x=>x.trim()&&!/^\s*\|?[\s|:-]{5,}$/.test(x)).map(cells)
  if (originals.length!==translated.length || originals.flat().length!==page.lines.length ||
      originals.some((r,i)=>r.length!==translated[i].length)) return
  const unit=(n:number)=>n*100/page.width+'cqw'
  const margin=Math.min(...page.lines.map(l=>l.x))
  const output:{style:CSSProperties,text:string}[]=[]
  let i=0, prevEnd=0
  for (const row of translated) {
    const runs=page.lines.slice(i,i+row.length)
    const y=Math.min(...runs.map(l=>l.y))
    if(y < prevEnd-1 || runs.some(l=>Math.abs(l.y-y)>l.size*.55)) return
    prevEnd=Math.max(...runs.map(l=>l.y+l.height))
    for (const [col,word] of row.entries()) {
      const l=page.lines[i++]
      const limit=runs[col+1]?.x ?? Math.max(l.x+l.width,page.width-margin)
      if (limit<=l.x || !word.trim()) return
      output.push({text:word, style:{
        left:unit(l.x),top:unit(l.y+(l.height-1.14*l.size)/2),
        width:unit(limit-l.x-(col+1<row.length?l.size*.25:0)),fontSize:unit(l.size),
        ...translatedInk(l.color,l.bold),fontStyle:l.italic?'italic':'normal'
      }})
    }
  }
  return output
}

function Rows({items,page,sample,children}:{
  items:NonNullable<ReturnType<typeof positionedRows>>,page:Page,sample:boolean,children:ReactNode
}) {
  const root=useRef<HTMLElement>(null)
  useLayoutEffect(()=>{
    const el=root.current!
    const adjust=()=>{
      const spans=Array.from(el.querySelectorAll<HTMLElement>('.located-cell'))
      const scale=spans.map(s=>s.clientWidth/Math.max(1,s.scrollWidth))
      el.parentElement?.classList.toggle('too-wide',scale.some(f=>f<.82))
      spans.forEach((s,i)=>{s.style.transform='scaleX('+Math.min(1,scale[i])+')'})
    }
    adjust()
    const observer=new ResizeObserver(adjust)
    observer.observe(el)
    document.fonts.addEventListener('loadingdone',adjust)
    window.addEventListener('naranhi-typography',adjust)
    return ()=>{
      observer.disconnect()
      document.fonts.removeEventListener('loadingdone',adjust)
      window.removeEventListener('naranhi-typography',adjust)
    }
  },[items])
  return <div className="table-frame">
    <article ref={root} className="located">
      <img className="scan" src={page.background} alt=""/>
      {items.map(({text,style},i)=><div key={i} className="located-cell" style={style}>{text}</div>)}
      {/* These three labels belong to the raster image in the bundled PDF.
          Only its exact byte fingerprint has this accompanying translation. */}
      {sample && page.number===3 && <div className="figure-labels">
        <b>평균 회상 점수</b><b>4분 이상</b><b>4분 미만</b>
      </div>}
    </article>
    <div className="table-flow">{children}</div>
  </div>
}

function Sideways({page,text,turn,onConflict}:{page:Page,text:string,turn:number,onConflict?:()=>void}){
  const [ready,setReady]=useState<{source:Page,view:Page}|null>(null)
  useEffect(()=>{
    let current=true
    uprightPage(page,turn).then(view=>{
      if(current)setReady({source:page,view})
    }).catch(()=>{if(current)onConflict?.()})
    return ()=>{current=false}
  },[page,turn])
  if(ready?.source!==page)return <ScanText page={page} text={text}/>
  // Transform back inside the original sheet so marks, rotation and linked
  // scrolling all keep their original PDF coordinates.
  const view=ready.view
  return <div data-sideways={turn} style={{...rotatedSheet(360-turn,view.width,view.height).sheet,
    position:'absolute',transformOrigin:'0 0',containerType:'inline-size'}}>
    <Translation page={view} text={text} onConflict={onConflict}/>
  </div>
}

export default function Document({page,text,id,korean=true,placement,onConflict}:{
  page:Page,text:string,id:string,korean?:boolean,placement?:Placement|null,onConflict?:()=>void
}) {
  const cover=isScannedCover(page,text)
  const items=useMemo(()=>cover?undefined:positionedRows(page,text),[page,text,cover])
  if(cover)return <img className="scan" data-cover="true" alt="원본 표지" draggable={false} src={page.image}/>
  // The PDF exporter renders Document directly, without the reader toolbar.
  if(needsCleanText(page))return <ScanText page={page} text={text}/>
  const turn=readingTurn(page)
  if(turn)return <Sideways page={page} text={text} turn={turn} onConflict={onConflict}/>
  if(!page.lines?.length && text.trim())return <ScanPage key={id+'/'+page.number+'/'+text} page={page} text={text} id={id} placement={placement}/>
  const normal=<Translation page={page} text={text} onConflict={onConflict}/>
  if(!items) return normal
  return <Rows page={page} items={items} sample={korean && (id==='demo'||id===__EXAMPLE_HASH__)}>{normal}</Rows>
}
