import {useEffect, useLayoutEffect, useRef, useState} from 'react'
import type {RefObject, UIEvent} from 'react'
import {reader} from './bridge'
import {PageSizes, pageGap} from './pageSizes'
import type {Page, ServiceID, View} from './bridge'
import type {TranslationOptions} from './Settings'

export interface Flow {
  service:ServiceID
  options:TranslationOptions
  revision:number
  savedReady:boolean
}

type SavedSheet = {page:Page, saved:{body:string,service:string}}
declare module './bridge' {
  interface Reader {
    ReadingPreview(id:string,number:number,service:ServiceID,opts:TranslationOptions):Promise<SavedSheet>
    FocusReading(id:string,number:number):Promise<void>
  }
}

type Row = {number:number, page?:Page, body:string, failed?:boolean}
type Cached = Row & {revision:number}

// Keep only the visible page and its neighbours. Neither changing the
// translation options nor a late IPC response may mix two reading sessions.
export function useReadingWindow(flow:Flow|undefined, view:View, body:string, radius:number, forwardOnly=false) {
  const {paper:{id,pages},page}=view
  const n=page.number
  const {service,options,revision=0,savedReady=true}=flow??{}
  const scope=flow?JSON.stringify([id,service,options]):''
  const cache=useRef({scope,rows:new Map<number,Cached>()})
  const [,redraw]=useState(0)
  const rows=cache.current.scope===scope?cache.current.rows:undefined
  const numbers=[n]
  if(scope)for(let i=1;i<=radius;i++){
    if(!forwardOnly && n-i>0)numbers.unshift(n-i)
    if(n+i<=pages)numbers.push(n+i)
  }
  const saved=rows?.get(n)
  const active:Cached={number:n,page,body:savedReady?body:saved?.body??body,
    revision:savedReady?revision:saved?.revision??-1}
  useLayoutEffect(()=>{
    if(cache.current.scope!==scope)cache.current={scope,rows:new Map()}
    const store=cache.current.rows
    for(const key of store.keys())if(!numbers.includes(key))store.delete(key)
    if(scope)store.set(n,active)
  })
  useEffect(()=>{
    if(!scope || !service || !options)return
    let cancelled=false
    const {rows}=cache.current
    const prefetch=async(number:number)=>{
      if(number<1 || number>pages || cancelled || rows.get(number)?.revision===revision)return
      try {
        const result=await reader.ReadingPreview(id,number,service,options)
        if(cancelled || result.page.number!==number)return
        const prev=rows.get(number)
        rows.set(number,{number,page:prev?.page??result.page,body:result.saved.body,revision})
      } catch {
        if(cancelled)return
        if(!rows.get(number)?.page)rows.set(number,{number,body:'',failed:true,revision})
      }
      redraw(v=>v+1)
    }
    // PDFium serializes renders. Give the next page priority, and let a
    // pending document change cancel the second request before it starts.
    async function fill(){
      for(let i=1;i<=radius && !cancelled;i++){
        await prefetch(n+i)
        if(!forwardOnly)await prefetch(n-i)
      }
    }
    void fill()
    return ()=>{cancelled=true}
  },[scope,id,n,pages,revision,service,options,radius,forwardOnly])
  return numbers.map((number):Row=>number===n?active:rows?.get(number)??{number,body:''})
}

type Pane=RefObject<HTMLDivElement|null>
type Position={number:number, offset:number, span:number, x:number}
type SavedPosition=Position & {top:number, left:number, start:number, width:number}
type Track={sizes:PageSizes, frameWidth:number, pos?:SavedPosition}

function measure(el:HTMLElement, pages:number, old?:Track):Track {
  const rows=Array.from(el.firstElementChild!.children) as HTMLElement[]
  const first=Number(rows[0].dataset.page)
  const center=rows.find(row=>row.dataset.current==='true')!
  const width=center.offsetWidth
  const sizes=old && old.frameWidth===width?old.sizes:new PageSizes(pages,Math.max(1,center.offsetHeight))
  for(const row of rows){
    const n=Number(row.dataset.page)
    if(row.dataset.current!==undefined)sizes.measure(n,row.getBoundingClientRect().height)
    else row.style.height=(sizes.span(n)-(n<pages?pageGap:0))+'px'
  }
  // Keeping the space of evicted pages in the native scroll area avoids
  // resetting WebKit's momentum when it delivers the next wheel event.
  el.style.setProperty('--flow-gap',pageGap+'px')
  el.style.setProperty('--flow-before',sizes.start(first)+'px')
  el.style.setProperty('--flow-length',sizes.start(pages+1)+'px')
  return {sizes,frameWidth:width,pos:old?.pos}
}

function position(el:HTMLElement,sizes:PageSizes):SavedPosition {
  const number=sizes.pageAt(el.scrollTop)
  const width=el.scrollWidth-el.clientWidth
  const start=sizes.start(number)
  return {number,offset:el.scrollTop-start,span:sizes.span(number),start,width,
    x:el.scrollLeft/Math.max(1,width),top:el.scrollTop,left:el.scrollLeft}
}

// Map a position on one sheet, never a fraction of the entire document.
function restore(el:HTMLElement,pos:Position,track:Track) {
  const {sizes}=track
  const top=sizes.start(pos.number)+pos.offset*sizes.span(pos.number)/Math.max(1,pos.span)
  const left=pos.x*(el.scrollWidth-el.clientWidth)
  if(Math.abs(el.scrollTop-top)>.5 || Math.abs(el.scrollLeft-left)>.5)el.scrollTo(left,top)
  track.pos=position(el,sizes)
}

function visiblePage(el:HTMLElement,sizes:PageSizes) {
  if(el.scrollTop<=0)return 1
  if(el.scrollTop>=el.scrollHeight-el.clientHeight-1)return sizes.count
  return sizes.pageAt(el.scrollTop+el.clientHeight/2)
}

export function useContinuousScroll(enabled:boolean,view:View, left:Pane,right:Pane,sync:boolean,loading:boolean,setRadius:(r:number)=>void,
  turn:(step:number)=>Promise<boolean>|void) {
  const {paper:{id,pages},page:{number}}=view
  const tracks=useRef(new WeakMap<HTMLElement,Track>())
  const previous=useRef({id:'',number:0,sync})
  const source=useRef<HTMLElement|null>(null)
  const pending=useRef(0)
  const [wanted,want]=useState(0)

  useLayoutEffect(()=>{
    const last=previous.current
    const panes=[left.current,right.current].filter((el):el is HTMLDivElement=>!!el)
    if(!enabled){
      previous.current={id:'',number:0,sync}
      pending.current=0
      source.current=null
      want(0)
      return
    }
    const changed=id!==last.id || last.number!==number
    const scrolling=changed && id===last.id && pending.current===number
    if(changed){
      pending.current=0
      if(!scrolling){
        source.current=null
        tracks.current=new WeakMap()
        want(0)
      }else if(wanted===number)want(0)
    }
    // Coalesce inputs while the bookmark is being saved. A reversal can
    // already be pending when the previous read completes in this commit.
    if((!changed || scrolling) && wanted && wanted!==number && !pending.current && !loading){
      pending.current=wanted
      void Promise.resolve(turn(wanted-number)).then(ok=>{
        if(ok===false && pending.current===wanted){
          pending.current=0
          want(0)
        }
      })
    }
    previous.current={id,number,sync}
    const stored=tracks.current
    let initial=true
    const refresh=()=>{
      const lead=stored.get(source.current??panes[0])?.pos
      let radius=1
      for(const el of panes){
        const track=measure(el,pages,stored.get(el))
        stored.set(el,track)
        const {pos:old,sizes}=track
        const pos=sync && lead?lead:old
        if(el.clientHeight && track.frameWidth){
          radius=Math.max(radius,Math.ceil(el.clientHeight/sizes.span(number)-.5))
        }
        if(!pos || (initial && scrolling && !sync && source.current!==el)){
          restore(el,{number,offset:0,span:1,x:0},track)
        }else if(!old || old.start!==sizes.start(old.number) || old.span!==sizes.span(old.number) ||
          old.width!==el.scrollWidth-el.clientWidth || (sync && !last.sync)){
          restore(el,pos,track)
        }
      }
      initial=false
      // Zoomed-out pages can be shorter than half the viewport. Keep enough
      // real pages on screen, while bounding memory even for tiny thumbnails.
      setRadius(Math.min(5,radius))
    }
    refresh()
    const resize=new ResizeObserver(refresh)
    for(const el of panes){
      resize.observe(el)
      for(const row of el.firstElementChild!.children)resize.observe(row)
    }
    return ()=>resize.disconnect()
  })

  function onScroll(e:UIEvent<HTMLDivElement>){
    const el=e.currentTarget
    const track=tracks.current.get(el)
    if(!track)return
    const prev=track.pos
    if(prev?.top===el.scrollTop && prev.left===el.scrollLeft)return
    const pos=position(el,track.sizes)
    track.pos=pos
    source.current=el
    const other=el===left.current?right.current:left.current
    const follower=other && tracks.current.get(other)
    if(sync && other && follower)restore(other,pos,follower)
    const followingSpeech=el.dataset.readTop===String(el.scrollTop)
    delete el.dataset.readTop
    if(prev?.top!==el.scrollTop&&!followingSpeech){
      const page=visiblePage(el,track.sizes)
      want(page===number && !pending.current?0:page)
    }
  }
  return {onScroll,activate:want}
}
