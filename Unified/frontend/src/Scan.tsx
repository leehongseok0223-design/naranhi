import {useLayoutEffect,useEffect,useRef,useState} from 'react'
import {reader} from './bridge'
import type {Page} from './bridge'
import {visibleText} from './layout'

export interface Placement{
  boxes:[number,number,number,number][]
  text:string
  preserve:boolean[]
}
declare module './bridge'{
  interface Reader{
    ScanLayout(id:string,number:number,text:string):Promise<Placement|null>
  }
}

export async function scanLayout(id:string,number:number,text:string){
  try{return await reader.ScanLayout(id,number,text)}
  catch{return null}
}

// Hidden OCR can sit on several image tiles or on a scan with wide margins.
// In both cases PDFium may extract lines without finding a full-page image.
// Only a verified text-free background can safely receive those lines. Image-
// only scans have no PDF lines and use their separately checked OCR boxes.
export function needsCleanText(page:Page){
  return !!page.scanned || (!page.background && !!page.lines?.length)
}

// When line order or protection of the underlying pixels is uncertain, show
// the entire translation in a separate text view. Preserve this view on export.
export function ScanText({page,text}:{page:Page,text:string}){
  // Match the reader before replacing tabs, which identify clipped cells.
  const body=visibleText(page,text).replace(/\t+/g,' ')
  const paragraph=useRef<HTMLParagraphElement>(null)
  useLayoutEffect(()=>{
    const el=paragraph.current!
    const box=el.parentElement!
    if(!box.closest('[data-export]'))return
    let size=2.1
    for(let i=0;i<12 && el.scrollHeight>box.clientHeight*.86;i++){
      size*=Math.min(.92,Math.sqrt(box.clientHeight*.84/el.scrollHeight))
      el.style.fontSize=size+'cqw'
    }
    if(el.scrollHeight>box.clientHeight*.86)el.style.transform='scaleY('+box.clientHeight*.86/el.scrollHeight+')'
  },[body])
  return <article className="tr-page scan-text" style={{padding:'4%',overflow:'auto'}}>
    <h2 className="tr-block" style={{position:'static',font:'600 1.85cqw var(--ui)',color:'var(--pine)',marginBottom:'1.8cqw'}}>
      스캔 번역 · 위치를 확인하기 어려워 텍스트로 표시합니다.
    </h2>
    <p className="tr-block" ref={paragraph} style={{position:'static',fontSize:'2.1cqw',lineHeight:1.6,whiteSpace:'pre-wrap',
      wordBreak:/[가-힣]/.test(body)?'keep-all':undefined}}>{body}</p>
  </article>
}

function aligned(page:Page,text:string,layout:Placement){
  const target=text.trim().split(/\r?\n/), source=layout.text.split('\n')
  if(!target.length || source.length!==target.length || target.length!==layout.boxes.length)return null
  const rows:Array<{x:number,y:number,w:number,h:number,size:number,preserve:boolean,original:string,translated:string}>=[]
  for(const [i,[x,y,w,h]] of layout.boxes.entries()){
    if(x<0||y<0||w<=0||h<=0||x+w>10001||y+h>10001||!target[i].trim())return null
    if(rows.some(a=>x<a.x+a.w&&a.x<x+w&&y<a.y+a.h&&a.y<y+h))return null
    const preserve=layout.preserve[i]||source[i]===target[i]
    const content=preserve?source[i]:target[i]
    const count=Array.from(content).reduce((sum,ch)=>sum+(/[가-힣一-龥ぁ-ヿ]/.test(ch)?1:ch===' '?.36:.68),0)
    const natural=h*page.height/page.width
    const size=Math.min(natural*.78,w*.95/count)
    if(!content.trim() || size<natural*.48)return null
    rows.push({x,y,w,h,size,preserve,original:source[i],translated:target[i]})
  }
  return rows
}

export function ScanPage({page,id,text,placement}:{page:Page,id:string,text:string,placement?:Placement|null}){
  const [loaded,setLoaded]=useState<Placement|null>()
  const root=useRef<HTMLElement>(null)
  const [overflow,setOverflow]=useState(false)
  useEffect(()=>{
    const retry=()=>setOverflow(false)
    window.addEventListener('naranhi-typography',retry)
    return ()=>window.removeEventListener('naranhi-typography',retry)
  },[])
  useEffect(()=>{
    if(placement!==undefined)return
    let stale=false
    scanLayout(id,page.number,text).then(value=>{if(!stale)setLoaded(value)})
    return ()=>{stale=true}
  },[id,page.number,text,placement])
  const layout=placement===undefined?loaded:placement
  const rows=layout&&aligned(page,text,layout)
  useLayoutEffect(()=>{
    const el=root.current
    if(!el)return
    const fit=()=>{
      for(const box of el.querySelectorAll<HTMLElement>('.scan-cell')){
        // CJK faces can extend past the CSS line box even at line-height:1.
        // Refit from the original size after every face or width change.
        const size=Number(box.dataset.size)
        box.style.fontSize=size+'cqw'
        if(!box.clientWidth || !box.clientHeight)continue
        const fits=()=>box.scrollWidth<=box.clientWidth+1 && box.scrollHeight<=box.clientHeight+1
        if(fits())continue
        const factor=Math.min(box.clientWidth/box.scrollWidth,box.clientHeight/box.scrollHeight)
        box.style.fontSize=size*Math.max(.82,factor*.94)+'cqw'
        if(!fits()){setOverflow(true);return}
      }
    }
    fit()
    const resize=new ResizeObserver(fit)
    resize.observe(el)
    document.fonts.addEventListener('loadingdone',fit)
    window.addEventListener('naranhi-typography',fit)
    return ()=>{
      resize.disconnect()
      document.fonts.removeEventListener('loadingdone',fit)
      window.removeEventListener('naranhi-typography',fit)
    }
  },[rows])
  // A scan has no separate background. Even a valid line rectangle can miss
  // an ascender, a descender or an entire word. Rebuild on a clean sheet.
  if(!rows||overflow)return <ScanText page={page} text={text}/>
  return <article className="tr-page scan-layout" ref={root} style={{background:'#fff'}}>
    {rows.map(({x,y,w,h,size,preserve,original,translated},i)=>{
      const frame={left:x/100+'%',top:y/100+'%',width:w/100+'%',height:h/100+'%'}
      return <p key={i} className="tr-block scan-cell" data-size={size/100}
        style={{...frame,fontSize:size/100+'cqw',lineHeight:1,display:'grid',alignItems:'center',whiteSpace:'nowrap'}}>
        {preserve?original:translated}
      </p>
    })}
  </article>
}
