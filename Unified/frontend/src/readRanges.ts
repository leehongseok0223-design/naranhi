import {maskCitations} from './readCitations'
import {maskPublication} from './readPublication'
import {printedNotes,reflowNotes,type PrintedRun} from './readFootnotes'
import {speechText} from './readSpeech'
import {skipReferences,referenceState,readingHeading} from './readSections'
import {pageAngle,pdfRect} from './rotation'
// Offsets stay in the original text nodes (UTF-16, as required by Range).
// The spoken copy may join words and collapse whitespace without moving the
// highlight or changing the user's selection.
export type Passage={text:string,range:Range}
type Run={node:Text,start:number}

const content='.ra-text-page,.reading,.text-layer,.tr-page,.located,.in-place-preview'
const skip='[hidden],[inert],details:not([open]),script,style,svg,canvas,img,.marks-layer,[data-mark],.region-layer,.region-figure-labels,.table-review,.scan-text>h2'
const controls='summary,button,input,select,textarea,[role="button"],[role="alert"]'
const block='p,h1,h2,h3,h4,h5,h6,blockquote,figcaption,li,th,td,pre,div,section,article,aside,footer,.tr-block,.figure-labels>b,.doc-contents>span'
const metadata='.doc-info,.doc-footer,.doc-journal,.doc-category,.doc-author,.doc-byline,.doc-affiliation,.doc-affiliations'

function passages(raw:string,runs:Run[],out:Passage[]){
  raw=maskCitations(raw)
  let current=0
  // The only gaps between runs are synthetic spaces and line breaks, never
  // endpoints. Traverse each run once even for very long TXT paragraphs.
  function at(offset:number){
    while(current+1<runs.length && runs[current+1].start<=offset)current++
    return runs[current]
  }
  function emit(start:number,end:number){
    while(start<end && /\s/.test(raw[start]))start++
    while(end>start && /\s/.test(raw[end-1]))end--
    if(start===end)return
    const text=speechText(raw.slice(start,end))
    if(!/[\p{L}\p{N}]/u.test(text))return
    const a=at(start),b=at(end-1)
    const range=a.node.ownerDocument.createRange()
    range.setStart(a.node,start-a.start)
    range.setEnd(b.node,end-b.start)
    out.push({text,range})
  }

  let start=0
  for(const match of raw.matchAll(/\n\s*\n|\n|[.!?。！？…]+["'”’」』)\]]*/g)){
    const i=match.index!,end=i+match[0].length
    if(match[0]==='\n'&&!readingHeading(raw.slice(start,i)))continue
    if(match[0]==='.'){
      // Preserve decimals, initials, citations, and common abbreviations.
      if(end<raw.length && !/[\s가-힣ぁ-ヿ一-鿿]/.test(raw[end]))continue
      const before=raw.slice(Math.max(start,i-10),i)
      if(/\b(?:Dr|Prof|Mr|Mrs|Ms|Fig|Eq|No|vs|et al|(?:[A-Z]\.)+[A-Z])$/i.test(before))continue
      if(/\b[A-Z]$/.test(before) && /^\s+[A-Z][a-z]/.test(raw.slice(end,end+10)))continue
      if(i-start<=10 && /^\s*(?:RQ\s*)?\d+$/i.test(before) && /^[ \t]+\p{L}/u.test(raw.slice(end,end+10)))continue
    }
    emit(start,end)
    start=end
  }
  emit(start,raw.length)
}

type Line={left:number,top:number,width:number,height:number}
function separator(prev:Line,line:Line){
  // Coordinates before sheet rotation. A PDF run can be a style change
  // inside a word, a neighboring column, or a continuation on the next row.
  const em=Math.max(prev.height,line.height,1)
  const dy=line.top-prev.top
  if(Math.abs(dy)<.5*em){
    const gap=line.left-prev.left-prev.width
    if(gap>1.5*em || gap< -em)return '\n\n'
    return gap<.1*em?'':' '
  }
  if(dy<0 || dy>2.25*em || Math.abs(line.height-prev.height)>.3*em)return '\n\n'
  return '\n'
}

// Page ornaments may be the first text in a PDF's drawing order. Use
// the printed position, not the order, so table cells and counts survive.
function pageFurniture(sheet:HTMLElement){
  const omit=new Set<Element>()
  const frame=sheet.getBoundingClientRect()
  const angle=pageAngle(sheet)
  const height=angle%180?frame.width:frame.height
  const rows:PrintedRun[]=[]
  const header:{el:HTMLElement,top:number,folio:boolean}[]=[]
  for(const el of sheet.querySelectorAll<HTMLElement>('.text-layer>span,.tr-block:not(.scan-cell)')){
    const r=pdfRect(angle,frame,el.getBoundingClientRect())
    if(r.bottom<=r.top)continue
    const text=el.textContent?.trim()??''
    if(text)rows.push({el,text,...r,size:parseFloat(getComputedStyle(el).fontSize)/height})
    if(r.bottom-r.top>.035)continue
    const edge=r.left<.2||r.right>.8
    const folio=edge&&/^\d(?:\s?\d){0,3}$/.test(text)
    if(r.top>.925&&folio)omit.add(el)
    if(r.top>.83&&/^[*✉]\s*\p{Lu}[\p{L}\p{M} .’'-]{2,76}$/u.test(text))omit.add(el)
    if(r.top<.077&&text.length<=120)header.push({el,top:r.top,folio})
  }
  // Alternate pages often repeat a short title or an author opposite the folio.
  for(const row of header){
    if(row.folio||header.some(other=>other.folio&&Math.abs(other.top-row.top)<.009))omit.add(row.el)
  }
  printedNotes(rows,omit,height/(angle%180?frame.height:frame.width))
  // The reflowed paper view can move a publisher glyph into the title
  // area. Require the surrounding journal structure and a standalone row.
  if(sheet.querySelector('.doc-reading .doc-info,.doc-reading .doc-author')){
    for(const el of sheet.querySelectorAll('.doc-reading > :is(.doc-body,h2,h3)')){
      if(/^1\s+3$/.test(el.textContent?.trim()??''))omit.add(el)
    }
  }
  return omit
}

export function readRanges(sheet:HTMLElement,starts?:Set<string>,refs=referenceState(),publicationRuns?:Set<string>):Passage[]{
  const out:Passage[]=[]
  if(!sheet.getClientRects().length)return out
  const furniture=pageFurniture(sheet)
  const maskCallouts=reflowNotes(sheet,furniture)
  const width=Number(sheet.dataset.angle)%180?'height':'width'
  const chunks:{text:string,runs:Run[]}[]=[]
  let raw='',runs:Run[]=[],previous:Line|undefined
  function flush(){
    if(runs.length)chunks.push({text:skipReferences(raw,refs),runs})
    raw=''
    runs=[]
    previous=undefined
  }
  function visit(el:HTMLElement,active:boolean){
    if(el.matches(skip))return
    // A translated paragraph may merge the journal or contact details
    // into one line. Only skip it when every mapped source run was omitted.
    const mapped=el.dataset.runs?.trim()
    if(furniture.has(el)||el.matches('.doc-reference,.doc-ref,.doc-footnotes,[data-read-note="true"],[role="doc-footnote"]')||el.matches(metadata)||
       (mapped&&publicationRuns?.size&&mapped.split(/\s+/).every(id=>publicationRuns.has(id)))){
      if(el.dataset.pdfRun)publicationRuns?.add(el.dataset.pdfRun)
      refs.excluded=true
      return
    }
    // Don't accidentally highlight a button embedded between two sentences.
    if(el.matches(controls)){flush();return}
    if(el.getAttribute('aria-hidden')==='true')return
    const style=getComputedStyle(el)
    if(style.display==='none' || style.visibility!=='visible' || style.opacity==='0')return
    if(el.tagName==='BR'){raw+='\n';return}
    active=active || el.matches(content)
    const row=el.matches('.text-layer>span,.scan-cell')
    const boundary=!row && el.matches(block)
    if(boundary)flush()
    if(row){
      // A PDF heading may have nearly the same leading as the body.
      // Translation blocks can also begin halfway through an English
      // sentence or a hyphenated word. Keep those continuations together.
      if(el.dataset.pdfRun && starts?.has(el.dataset.pdfRun)&&
         !/[-‐\u0002\u00ad]\s*$/.test(raw)&&!/^\s*\p{Ll}/u.test(el.textContent??''))flush()
      const line={left:el.offsetLeft,top:el.offsetTop,height:el.offsetHeight,width:el.getBoundingClientRect()[width]}
      if(previous){
        const gap=style.position==='absolute'?separator(previous,line):'\n'
        if(gap==='\n\n')flush()
        else raw+=gap
      }
      previous=line
    }
    for(const child of el.childNodes){
      if(child.nodeType===Node.ELEMENT_NODE)visit(child as HTMLElement,active)
      else if(active && child.nodeType===Node.TEXT_NODE){
        const node=child as Text
        if(!node.length || (el.matches('.text-layer,.scan-layout') && !node.data.trim())
          || (el.matches('.doc-reading') && node.data==='추출할 수 있는 텍스트가 없습니다.'))continue
        runs.push({node,start:raw.length})
        raw+=node.data
      }
    }
    if(boundary)flush()
  }
  visit(sheet,false)
  flush()
  const masked=maskPublication(chunks.map(chunk=>chunk.text))
  chunks.forEach(({text,runs},i)=>{
    const section=masked[i]
    if(section!==text){
      refs.excluded=true
      if(publicationRuns)for(const {node,start} of runs){
        const id=node.parentElement?.dataset.pdfRun
        if(id&&node.data.trim()&&!section.slice(start,start+node.length).trim())publicationRuns.add(id)
      }
    }
    const before=out.length
    passages(maskCallouts(section),runs,out)
    if(out.length===before&&/\p{N}/u.test(section))refs.excluded=true
  })
  return out
}

// The caret APIs snap to nearby text even when clicking a margin. Confirm
// the hit against the individual lines, never the enclosing paragraph box.
export function passageAt(passages:Passage[],x:number,y:number):number{
  if(!passages.length)return -1
  function hit(i:number){
    for(const r of passages[i].range.getClientRects()){
      if(x>=r.left && x<r.right && y>=r.top && y<r.bottom)return true
    }
    return false
  }
  const doc=passages[0].range.startContainer.ownerDocument
  if(!doc)return -1
  const cursor=doc.caretPositionFromPoint?.(x,y)
  const caret=cursor?null:doc.caretRangeFromPoint?.(x,y)
  const node=cursor?.offsetNode??caret?.startContainer
  const offset=cursor?.offset??caret?.startOffset
  if(node && offset!==undefined){
    let lo=0,hi=passages.length
    while(lo<hi){
      const i=(lo+hi)>>>1
      if(passages[i].range.comparePoint(node,offset)>0)lo=i+1
      else hi=i
    }
    if(lo<passages.length && hit(lo))return lo
    if(lo+1<passages.length && hit(lo+1))return lo+1
  }
  // Transformed PDF spans and transparent overlays can return a caret in
  // an unrelated node, especially in WebKit.
  return passages.findIndex((_,i)=>hit(i))
}
