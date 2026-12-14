import { useLayoutEffect, useMemo, useRef } from 'react'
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

export function TextPage({text,page}:{text:string,page:Page}) {
  const doc=useMemo(()=>readingDocument(page,text,layout),[page,text])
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

export default function Document({page,text,id,korean=true,placement,onConflict}:{
  page:Page,text:string,id:string,korean?:boolean,placement?:Placement|null,onConflict?:()=>void
}) {
  const cover=isScannedCover(page,text)
  const items=useMemo(()=>cover?undefined:positionedRows(page,text),[page,text,cover])
  if(cover)return <img className="scan" data-cover="true" alt="원본 표지" draggable={false} src={page.image}/>
  // The PDF exporter renders Document directly, without the reader toolbar.
  if(needsCleanText(page))return <ScanText page={page} text={text}/>
  if(!page.lines?.length && text.trim())return <ScanPage key={id+'/'+page.number+'/'+text} page={page} text={text} id={id} placement={placement}/>
  const normal=<Translation page={page} text={text} onConflict={onConflict}/>
  if(!items) return normal
  return <Rows page={page} items={items} sample={korean && (id==='demo'||id===__EXAMPLE_HASH__)}>{normal}</Rows>
}
