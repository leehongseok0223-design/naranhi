import {frontLabel,openingBoxes} from './opening'
import { useLayoutEffect, useMemo, useRef, useId } from 'react'
import { layout, equations, headingTag } from './layout'
import { uniqueLinks, needsReflow, pageBody } from './fit'
import { pageAngle } from './rotation'
import type { Box } from './layout'
import type { Page } from './bridge'
import './Translation.css'

// Adjust only ordinary dark body ink. PDF headings, colored annotations and
// literal emphasis keep their own color, including in exported documents.
export function translatedInk(color:string, bold:boolean) {
  if(bold)return {color,fontWeight:700}
  const rgb=/^#[\da-f]{6}$/i.test(color)?[1,3,5].map(i=>parseInt(color.slice(i,i+2),16)):[]
  const body=!color || (rgb.length>0 && Math.max(...rgb)<=65 && Math.max(...rgb)-Math.min(...rgb)<=40)
  return {color:body?'var(--reader-ink, #252a2e)':color,fontWeight:'var(--reader-weight, 400)'}
}

// Keep non-text elements in their original coordinates. Text that cannot
// reliably fit never turns the rest of the page into a continuous article.
function Paragraph({b,page,body,indices}:{b:Box,page:Page,body:boolean,indices:Map<Page["lines"][number],number>}) {
  const width=page.width
  const unit=(n:number)=>100*n/width+'cqw'
  const first=b.rows[0],multi=b.rows.length>1
  const labelSize=first.size
  const original=b.rows.flatMap(l=>l.runs)
  const Tag=first.bold && !first.tab ? headingTag(b.text) : 'p'
  // Preserve an inline style when the corresponding phrase remains literal.
  // Omission of a match never removes surrounding translated text.
  const colors=new Map<string,number>()
  for(const l of original)colors.set(l.color,(colors.get(l.color)??0)+l.width)
  const ink=Array.from(colors).sort((a,b)=>b[1]-a[1])[0]?.[0]
  const strong=original.filter(l=>l.text.includes("�") || l.bold!==first.bold || l.italic!==first.italic)
  const children=[]
  const opening=page.number===1?frontLabel.exec(b.translation)?.[0]:undefined
  const contact=page.number===1&&multi&&/\n(?:이메일|e-?mail)/i.test(b.translation)
  if(opening)children.push(<span className="front-label" key="label" style={{fontWeight:700,color:'#214f48',fontStyle:'normal',paddingRight:'.32em'}}>{opening}</span>)
  let offset=opening?.length??0
  for (const r of strong){
    const v=r.text.trim()
    if(/^�+$/.test(v)){
      const m=/�+/.exec(b.translation.slice(offset))
      if(!m)continue
      const at=offset+m.index
      const h=first.size
      const w=Math.max(r.width,h*.45)
      children.push(b.translation.slice(offset,at),<span className="inline-symbol" key={at}
        data-crop={[r.x,r.y,w,r.height].join(',')}
        style={{display:'inline-block',verticalAlign:'baseline',width:w/h+'em',height:r.height/h+'em',
          background:'url('+page.image+') '+(-r.x/h)+'em '+(-r.y/h)+'em / '+(page.width/h)+'em auto no-repeat'}}/>)
      offset=at+m[0].length
      continue
    }
    const i=v.length>1 ? b.translation.indexOf(v,offset) : -1
    if(i<0)continue
    children.push(b.translation.slice(offset,i),<span key={i} style={{
      ...translatedInk(r.color,r.bold),fontStyle:r.italic?'italic':'normal'
    }}>{v}</span>)
    offset=i+v.length
  }
  children.push(b.translation.slice(offset))
  return <Tag data-runs={original.flatMap(run=>indices.get(run)??[]).join(' ')||undefined} className="tr-block" data-body={body||undefined} data-count={b.rows.length} data-font={labelSize}
    style={{top:unit(b.y-(b.leading-first.height)/2),left:unit(b.x),
      width:unit(b.width),fontSize:unit(labelSize),lineHeight:unit(b.leading),
      textIndent:unit(opening||contact?0:b.indent),textAlign:contact?'left':b.centered?'center':b.right?'right':
        body && multi && Tag==='p' && /[가-힣]/.test(b.translation)?'justify':'left',
      ...translatedInk(ink || '#17262d',first.bold),fontStyle:first.italic?'italic':'normal',
      wordBreak:!body && multi && b.width<=20*b.size && !first.tab && /[가-힣]/.test(b.translation)?'keep-all':undefined,
      whiteSpace:contact?'pre-line':multi?'normal':'nowrap'}}
    title={b.translation}>{children}</Tag>
}

export default function Translation({page,text,onConflict}:{page:Page,text:string,onConflict?:()=>void}) {
  const clip=useId().replace(/[^a-zA-Z0-9]/g,'')
  const {blocks,rects,kept}=useMemo(()=>{
    const all=openingBoxes(layout(page,text),page.number)
    const {rects,seen,fragments}=equations(all)
    const kept=all.flatMap((b,i)=>b.rows.filter(row=>row.preserve||fragments.has(i))
      .map(row=>({...row,label:b.translation!==b.text?b.translation:undefined})))
    return {blocks:uniqueLinks(all.filter((b,i)=>!seen.has(i)&&!b.rows[0].preserve)),rects,kept}
  },[page,text])
  const indices=useMemo(()=>new Map(page.lines.map((line,i)=>[line,i])),[page])
  const group=useMemo(()=>pageBody(blocks),[blocks])
  const root=useRef<HTMLElement>(null)
  useLayoutEffect(()=>{
    const el=root.current
    if(!el || !blocks.length)return
    const paragraphs=Array.from(el.querySelectorAll<HTMLElement>('.tr-block'))
    const check=()=>{
      // Fit the text in each cell with a shared baseline and no clipping.
      // Measure all boxes before changing any of them to avoid layout thrash.
      const sideways=(pageAngle(el)%180!==0)!==!!el.closest('[data-sideways]')
      const scale=el.getBoundingClientRect()[sideways?'height':'width']/page.width
      const height=(p:HTMLElement)=>p.getBoundingClientRect()[sideways?'width':'height']
      if(!scale)return
      const unit=(value:number)=>value*100/page.width+'cqw'
      const body=blocks.map(b=>group.body.has(b))
      for(const [i,p] of paragraphs.entries()){
        const b=blocks[i]
        delete p.dataset.bodyOverflow
        p.style.transform=''
        p.style.fontSize=unit(b.size)
        p.style.lineHeight=unit(b.leading)
        p.style.top=unit(b.y-(b.leading-b.rows[0].height)/2)
        p.style.width=unit(b.width)
      }
      // Keep a common type size for body paragraphs on both sides of a
      // column break. Measure real wrapped lines after the local face loads.
      // Fixed line height makes a height-ratio font reduction inaccurate,
      // especially when only the last word spills onto a new line.
      const available=blocks.map(b=>b.rows.length*b.leading*scale)
      const factors=blocks.map(()=>1),low=blocks.map(()=>0)
      const high=blocks.map(()=>1)
      const font=(i:number,f:number)=>unit(blocks[i].size*f)
      for(let pass=0;pass<6;pass++){
        const heights=paragraphs.map(height)
        let changed=false
        for(const [i,p] of paragraphs.entries()){
          const b=blocks[i]
          if(body[i]||b.rows.length===1||high[i]-low[i]<.003)continue
          const fits=heights[i]<=available[i]+1
          if(fits)low[i]=factors[i]
          else high[i]=factors[i]
          if(high[i]-low[i]<.003)continue
          factors[i]=low[i]?(low[i]+high[i])/2:factors[i]*.88
          p.style.fontSize=font(i,factors[i])
          changed=true
        }
        if(!changed)break
      }
      // Search once for the largest readable size that fits every body box.
      // Short translations can add space between lines, never enlarge alone.
      const indices=blocks.flatMap((b,i)=>body[i]&&b.rows.length>1?[i]:[])
      let min=group.size*.8,max=group.size*1.05
      for(let pass=0;indices.length&&pass<7;pass++){
        const size=(min+max)/2
        for(const i of indices)paragraphs[i].style.fontSize=unit(size)
        const fits=indices.every(i=>{
          const b=blocks[i]
          const lines=Math.round(height(paragraphs[i])/(b.leading*scale))
          return lines*size*1.1*scale<=available[i]+.5
        })
        if(fits)min=size
        else max=size
      }
      for(const [i,p] of paragraphs.entries()){
        if(body[i])p.style.fontSize=unit(min)
        else if(blocks[i].rows.length>1)p.style.fontSize=font(i,low[i]||factors[i])
      }
      const sizes=paragraphs.map(p=>[height(p),p.scrollWidth])
      paragraphs.forEach((p,i)=>{
        const b=blocks[i],[h,w]=sizes[i]
        // Distribute spare height between baselines. Keep the first line
        // anchored, and leave headings, equations, and table cells alone.
        const lines=Math.max(1,Math.round(h/(b.leading*scale)))
        if(body[i]&&b.rows.length>1){
          const leading=Math.max(min*1.1,Math.min(b.leading*b.rows.length/lines,b.leading*1.16,min*1.42))
          if(leading*lines*scale>available[i]+1)p.dataset.bodyOverflow='true'
          p.style.lineHeight=unit(leading)
          p.style.top=unit(b.y-(leading-b.rows[0].height)/2)
          return
        }
        if(b.rows.length===1&&w>b.width*scale+1)p.style.transform='scaleX('+b.width*scale/w+')'
        if(b.rows.length>1&&h>available[i]+1)p.style.transform='scaleY('+available[i]/h+')'
      })
      if(onConflict && needsReflow(el,paragraphs,sideways))onConflict()
    }
    check()
    const observer=new ResizeObserver(check)
    observer.observe(el)
    document.fonts.addEventListener('loadingdone',check)
    window.addEventListener('naranhi-typography',check)
    return ()=>{
      observer.disconnect()
      document.fonts.removeEventListener('loadingdone',check)
      window.removeEventListener('naranhi-typography',check)
    }
  },[blocks,page,onConflict])
  return <article className="tr-page" ref={root}>
    {page.background && <img className="scan" src={page.background} alt="" draggable={false}/>}
    {kept.length>0&&<>
      <svg width="0" height="0" aria-hidden="true"><defs>
        <clipPath id={clip} clipPathUnits="objectBoundingBox">
          {kept.map((r,i)=><rect key={i} x={(r.x-.7)/page.width} y={(r.y-.5)/page.height}
            width={(r.width+1.4)/page.width} height={(r.height+1)/page.height}/>)}
        </clipPath>
      </defs></svg>
      <img className="scan" alt="" src={page.image} draggable={false} style={{clipPath:'url(#'+clip+')'}}/>
      <div className="text-layer original-fragments">
       {kept.map((r,i)=><span key={i} title={r.label} data-crop={[r.x-.7,r.y-.5,r.width+1.4,r.height+1].join(',')}
        style={{left:100*r.x/page.width+'%',top:100*r.y/page.height+'%',fontSize:100*r.height/page.width+'cqw',
          width:100*r.width/page.width+'%',height:100*r.height/page.height+'%'}}>{r.text}</span>)}
      </div>
    </>}
    {rects.map(({x,y,width,height},i)=><img className="scan math-crop" alt="원문 수식" key={'m'+i} src={page.image}
      data-crop={[x,y,width,height].join(',')}
      style={{clipPath:'inset('+[y/page.height,1-(x+width)/page.width,1-(y+height)/page.height,x/page.width].map(n=>n*100+'%').join(' ')+')'}}/>)}
    {blocks.map((b,i)=><Paragraph key={i} indices={indices} b={b} body={group.body.has(b)} page={page}/>)}
  </article>
}
