import {referenceState} from './readSections'
import {readRanges, type Passage} from './readRanges'
import {readingOrder, type PairBlock} from './readOrder'
import {continuedSentence} from './readSpeech'
import {pageAngle,pdfRect} from './rotation'
import type {Mode} from './Pages'

export type SpokenLine=Passage & {side:'original'|'translated',sheet:HTMLElement,continuation?:SpokenLine,waiting?:boolean}
const nonProse='h1,h2,h3,h4,h5,h6,li,table,figcaption,.doc-caption,.doc-item,.doc-keywords,.doc-title'
function unfinished(line:Passage){
  return /[A-Za-z가-힣,;’')\-‐]$/.test(line.text)&&
    !/[.!?。！？…:：]["'”’」』)\]]*$/.test(line.text)&&
    !line.range.endContainer.parentElement?.closest(nonProse)
}
function pairedBlocks(original:Passage[],translation:Passage[]){
  const runs=new Map<number,{start:number,end:number}>()
  original.forEach(({range},i)=>{
    const run=(node:Node)=>node.parentElement?.closest<HTMLElement>('[data-pdf-run]')?.dataset.pdfRun
    const start=Number(run(range.startContainer)),end=Number(run(range.endContainer))
    if(!Number.isInteger(start)||!Number.isInteger(end)||end-start>5000)return
    for(let n=start;n<=end;n++)runs.set(n,{start:runs.get(n)?.start??i,end:i+1})
  })
  const blocks:PairBlock[]=[]
  for(let first=0;first<translation.length;){
    const block=(i:number)=>translation[i].range.startContainer.parentElement?.closest<HTMLElement>('[data-runs]')
    const box=block(first)
    let last=first+1
    while(last<translation.length&&block(last)===box)last++
    if(box?.dataset.runs){
      const spans=box.dataset.runs.split(' ').flatMap(key=>runs.get(Number(key))??[])
      if(spans.length){
        const start=Math.min(...spans.map(s=>s.start)),end=Math.max(...spans.map(s=>s.end))
        const prior=blocks.at(-1)
        if(prior&&prior.last===first&&start>=prior.start&&start<prior.end){
          prior.end=Math.max(prior.end,end);prior.last=last
        }else blocks.push({start,end,first,last})
      }
    }
    first=last
  }
  // Reflowed paragraphs have no PDF run ids. Even if different sentence
  // counts prevent pairing the whole page, keep both open tails together.
  if(!blocks.length&&original.length!==translation.length&&original.length&&translation.length){
    const a=original.at(-1)!,b=translation.at(-1)!
    if(unfinished(a)&&unfinished(b)&&[a,b].every(line=>line.range.endContainer.parentElement?.closest('.doc-body'))){
      blocks.push({start:original.length-1,end:original.length,first:translation.length-1,last:translation.length})
    }
  }
  return blocks
}

export function pageLines(root:HTMLElement,mode:Mode|'text',page:number,linkedPDF?:number,refs=referenceState()){
  const frame='[data-page="'+(linkedPDF??page)+'"]'+(linkedPDF?'[data-current="true"]':'')
  const sheets=Array.from(root.querySelectorAll<HTMLElement>('.pages .pane '+frame+' > .sheet:not([data-preview])'))
  const source=mode==='text'?root.querySelector<HTMLElement>('.ra-text-page'):sheets.find(s=>s.dataset.readSide==='original')
  const target=mode==='text'?null:linkedPDF?root.querySelector<HTMLElement>('.ra-text-page'):sheets.find(s=>s.dataset.readSide==='translated')
  const starts=mode!=='both'?undefined:new Set(Array.from(target?.querySelectorAll<HTMLElement>('[data-runs]')??[],
    el=>el.dataset.runs!.trim().split(' ')[0]))
  const left=referenceState(refs.inside),right=referenceState(refs.inside)
  const publicationRuns=new Set<string>()
  const original=source?readRanges(source,starts,left,publicationRuns).map(p=>({...p,side:'original' as const,sheet:source})):[]
  const translated=target?readRanges(target,undefined,right,publicationRuns).map(p=>({...p,side:'translated' as const,sheet:target})):[]
  // Carry the section over page boundaries, including untranslated
  // bibliography pages. A new appendix starts normal reading again.
  refs.inside=refs.inside?(source?left.inside:true)&&(target?right.inside:true):
    !!((source&&left.inside)||(target&&right.inside))
  // A skipped header alone must not advance past untranslated body text.
  refs.excluded=mode==='translated'?right.excluded||(!original.length&&left.excluded):
    mode==='both'?!original.length&&!translated.length&&(left.excluded||right.excluded):left.excluded
  if(mode!=='both')return mode==='translated'?translated:original
  if(!original.length||!translated.length)return []
  const blocks=pairedBlocks(original,translated)
  return readingOrder(original.length,translated.length,blocks).map(({side,index})=>side==='original'?original[index]:translated[index])
}

// Pair the last and first body sentence separately for each language.
// The next page stays independently addressable for selection and replay.
export function extendPage(root:HTMLElement,lines:SpokenLine[],mode:Mode|'text',page:number){
  const tails=new Map<SpokenLine['side'],SpokenLine>()
  for(const line of lines)tails.set(line.side,line)
  const candidates=[...tails.values()].filter(unfinished)
  if(!candidates.length)return
  const text=mode==='text'
  const preview=text?root.querySelector<HTMLElement>('.ra-ahead'):root
  if(!preview)return
  const waiting=!text&&root.querySelector('.pages .waiting-sheet[data-page="'+(page+1)+'"]')
  if(waiting&&!waiting.querySelector('button')){
    for(const tail of candidates)tail.waiting=true
    return
  }
  const following=pageLines(preview,mode,page+1)
  for(const tail of candidates){
    const head=following.find(l=>l.side===tail.side)
    if(!head||head.range.startContainer.parentElement?.closest(nonProse))continue
    const split=/[\u0002\u00ad]$/.test(tail.range.toString().trimEnd())
    const sentence=continuedSentence(tail.text,head.text,split)
    if(!sentence)continue
    tail.continuation=head
    tail.text=sentence
  }
}

// These markers are temporary. Use sheet coordinates for rotated pages and
// transparent PDF glyphs, without editing the selectable text or saved marks.
export function highlightLine(line:SpokenLine,follow:boolean){
  const {sheet,range}=line
  const markers:HTMLElement[]=[]
  const paint=()=>{
    for(const node of markers)node.remove()
    markers.length=0
    if(!sheet.contains(range.startContainer))return
    const area=sheet.getBoundingClientRect()
    if(!area.width||!area.height)return
    const fragment=document.createDocumentFragment()
    const rects=Array.from(range.getClientRects()).filter(r=>r.width>0&&r.height>0)
    for(const r of rects){
      const box=pdfRect(pageAngle(sheet),area,r)
      const marker=document.createElement('i')
      marker.className='ra-highlight'
      marker.setAttribute('aria-hidden','true')
      Object.assign(marker.style,{left:box.left*100+'%',top:box.top*100+'%',
        width:(box.right-box.left)*100+'%',height:(box.bottom-box.top)*100+'%'})
      markers.push(marker);fragment.append(marker)
    }
    sheet.append(fragment)
    const scroll=sheet.closest<HTMLElement>('.scroll')
    if(!scroll||!follow||!rects.length)return
    const bounds=scroll.getBoundingClientRect()
    const first=rects[0],last=rects[rects.length-1]
    const top=Math.min(first.top,last.top),bottom=Math.max(first.bottom,last.bottom)
    const y=top<bounds.top+10||bottom>bounds.bottom-14?top-bounds.top-bounds.height*.27:0
    const x=first.left<bounds.left||first.right>bounds.right?first.left-bounds.left-22:0
    if(x||y){
      scroll.scrollBy(x,y)
      // Tell continuous scrolling that a long sentence near a page edge
      // is still part of this page, even if the next sheet is also visible.
      scroll.dataset.readTop=String(scroll.scrollTop)
    }
  }
  paint()
  const observer=new ResizeObserver(paint)
  observer.observe(sheet)
  document.fonts.addEventListener('loadingdone',paint)
  return ()=>{
    observer.disconnect()
    document.fonts.removeEventListener('loadingdone',paint)
    for(const node of markers)node.remove()
  }
}
