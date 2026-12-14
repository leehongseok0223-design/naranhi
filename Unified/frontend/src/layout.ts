import type { Page, Line } from './bridge'
import {stripDownloadNotice} from './publisherNotice.ts'

type Row = Line & {tab:boolean; runs: Line[]; preserve:boolean; cells:number}
type Block = { rows:Row[]; text:string; x:number; y:number; width:number; height:number; size:number; keyword?:boolean }
export type Box = Block & { translation:string; indent:number; leading:number; right:boolean; centered?:boolean }

const compact=(s:string)=>s.replace(/\s/g,'')
const numbers=(s:string):string[]=>s.match(/\d+(?:\.\d+)?/g) ?? []
const end=(l:Line)=>l.x+l.width
const numericLabel=/^[\d\s.,+−-]+$/
export const sectionHeading=/^(?:\d+(?:\.\d+)*\.?\s+)?(?:abstract|introduction|background|methods?|materials and methods|results?|discussion|conclusions?|references|acknowledg[e]?ments|limitations|implications|literature review|초록|요약|서론|연구 배경|연구 방법|연구 결과|논의|결론|참고문헌|연구의 한계|시사점|선행 연구)$/i
const sectionNumber=/^(\d{1,2}(?:\.\d{1,2})*)\.?\s+(?=\p{L})/u
export function headingTag(text:string){
  const depth=sectionNumber.exec(text.trim())?.[1].split('.').length??1
  return depth===1?'h2':depth===2?'h3':'h4'
}
const capitalTitle=/^(?:\d+(?:\.\d+)*\.?\s+)?[A-Z][A-Z &’'–-]{4,85}$/
function sectionRow(r:Row){
  if(r.tab || r.preserve || r.clipped || r.vertical)return false
  const s=r.text.trim()
  return sectionHeading.test(s) || capitalTitle.test(s) ||
    (sectionNumber.test(s) && s.length<90 && !/[.!?]$/.test(s) &&
      (r.bold || /^\d+\.\d+(?:\.\d+)*\s+\p{Lu}/u.test(s)))
}
const heading=(s:string)=>/^(?:[A-Z\s-]{5,}|[\d.]+[ ]+[A-Z].{1,50}|(?:[A-Z][A-Za-z-]* ?){1,6})$/.test(s.trim())

// A rotated axis cannot be reflowed horizontally inside a narrow strip.
// Scatter plots also contain runs of short codes in arbitrary drawing order.
// Check for collisions or tiny codes moving repeatedly against reading order.
function preservePlotLabels(rows:Row[]) {
  const vertical=(r:Row)=>r.runs.every(l=>l.vertical) ||
    (r.width<r.size*1.5 && r.height>Math.max(r.width*1.6,r.size*1.55))
  const code=(r:Row)=>!r.clipped && !vertical(r) && r.size<=9 && r.width<=r.size*5 &&
    /^[a-zA-Z]{2,10}$/.test(compact(r.text))
  // Plot markers, matrix delimiters and overprinted numeric ticks need
  // the original spacing. A highlighted value can be printed twice.
  const numeric=(r:Row)=>r.size<=9 && numericLabel.test(r.text)
  for(const [i,r] of rows.entries()) {
    if(r.clipped)continue
    // A subscripted diagram symbol is a variable, even when its two
    // letters spell a word or abbreviation in the target language.
    const [base,index]=r.runs
    const indexed=index && /^[A-Za-z]$/.test(base.text) && index.size<base.size*.85 &&
      index.y>base.y+base.size*.25 && /^[A-Za-z](?:[A-Za-z0-9]{1,3}|\[[A-Z]+\])['’]?$/.test(compact(r.text))
    // A signature rule on a dissertation approval page is drawn with
    // underscore glyphs. A full-height text line would cover the name.
    const rule=r.height<r.size*.18 && r.width>r.size*5 && /^_{8,}$/.test(compact(r.text))
    if(rule || indexed || vertical(r) || /^[●○◆■▪]+$/.test(compact(r.text)) ||
      (r.size<=9 && /[×⎡⎤⎣⎦]/.test(r.text) && !/\p{L}/u.test(r.text)))r.preserve=true
    if(!numeric(r))continue
    for(let k=i-1;k>=Math.max(0,i-48);k--){
      const q=rows[k]
      if(!q.clipped && numeric(q) && Math.abs(q.y-r.y)<.35*r.size &&
        Math.min(end(q),end(r))-Math.max(q.x,r.x)>.2*r.size){
        q.preserve=r.preserve=true
      }
    }
  }
  for(let i=0;i<rows.length;) {
    const first=rows[i]
    if(!code(first)){i++;continue}
    let j=i+1,overlaps=0,rises=0
    for(;j<rows.length && code(rows[j]) && Math.abs(rows[j].size-first.size)<.25;j++) {
      const r=rows[j]
      if(r.y<rows[j-1].y-r.size)rises++
      for(let k=j-1;k>=Math.max(i,j-24);k--) {
        const q=rows[k]
        if(r.x<end(q) && q.x<end(r) && r.y<q.y+q.height && q.y<r.y+r.height){
          overlaps++
          break
        }
      }
    }
    const scattered=first.size<=5 && rises>=3 && rows.slice(i,j).every(r=>/^[a-z]{2,3}$/.test(r.text))
    if(j-i>=8 && (overlaps>=3 || scattered))
      for(let k=i;k<j;k++)rows[k].preserve=true
    i=j
  }
}

// Match runs to PDFium's own line and cell delimiters before combining styles.
// An italic term, link or superscript should not create a new paragraph.
function physicalRows(page:Page) {
  const rows:Row[]=[]
  let cursor=0
  const clean=page.text.replace(/\r/g,'')
  for(const [index,row] of clean.split('\n').entries()){
    const preserve=page.originalRows?.[index]??false
    const cells=row.split('\t')
    for(const cell of cells){
      const runs:Line[]=[]
      let count=0
      const wanted=compact(cell).length
      while(cursor<page.lines.length && count<wanted) {
        const l=page.lines[cursor++]
        count+=compact(l.text).length
        runs.push(l)
      }
      if(!runs.length)continue
      const prev=rows.at(-1)
      const clipped=runs.every(l=>l.clipped)
      if(prev && !clipped && !prev.clipped && prev.preserve===preserve && cells.length===1 && !prev.tab &&
        Math.abs(runs[0].y-prev.y)<Math.max(prev.size,runs[0].size)*.55 &&
        Math.abs(runs[0].x-end(prev))<Math.max(prev.size,runs[0].size)*.65){
        runs.unshift(...prev.runs)
        rows.pop()
      }
      const primary=runs.reduce((a,b)=>a.width>=b.width?a:b)
      const x=Math.min(...runs.map(l=>l.x)), y=Math.min(...runs.map(l=>l.y))
      const merged=prev && runs[0]===prev.runs[0]
      rows.push({...primary,preserve,clipped,text:merged ? prev.text+cell : cell,x,y,tab:cells.length>1,runs,
        cells:merged ? prev.cells+1 : 1,
        width:Math.max(...runs.map(end))-x,height:Math.max(...runs.map(l=>l.y+l.height))-y})
    }
  }
  const joined=rejoinInline(rows)
  preservePlotLabels(joined)
  // A link or a font change can split regular prose on both sides of a
  // bold term. Decide the line weight from all its baseline words before
  // grouping paragraphs. Keep the original runs for literal emphasis.
  for(const row of joined){
    if(row.preserve || row.tab || row.clipped || row.runs.length<2)continue
    // A drop capital can span three baselines. Keep the initial in the
    // translated sentence, but anchor it on the ordinary first line.
    const [initial,...rest]=row.runs
    if(initial.height>row.size*1.65 && /^\p{L}$/u.test(initial.text.trim()) &&
       !initial.vertical && rest.some(r=>r.width>row.size*4 && r.x>=initial.x &&
         Math.abs(r.y-initial.y)<row.size*.7 && /\p{L}{3}/u.test(r.text))){
      row.y=Math.min(...rest.map(r=>r.y))
      row.height=Math.max(...rest.map(r=>r.y+r.height))-row.y
    }
    if(!/\p{L}{2}\s+\p{L}{2}|[\p{Script=Han}\p{Script=Hangul}]{4}/u.test(row.text))continue
    let bold=0,regular=0
    for(const run of row.runs){
      if(run.clipped || run.vertical || run.size<row.size*.85 || !/\p{L}/u.test(run.text))continue
      if(run.bold)bold+=run.width
      else regular+=run.width
    }
    if(bold+regular>0)row.bold=bold>regular
  }
  return joined
}

// Typeset accents can be painted after the whole name. A lowered denominator
// can also interrupt a line. Neither fragment nor the words after it may stay
// at a fixed page position while the surrounding paragraph is reflowed.
function rejoinInline(rows:Row[]) {
  const result:Row[]=[]
  const prose=(r:Row,em:number)=>r.runs.some(l=>l.size>em*.85 && /\p{L}{5}|\p{L}{2}\s+\p{L}{2}/u.test(l.text))
  const stacked=(a:Row,b:Row,em:number)=>{
    const upper=a.runs.at(-1)!,lower=b.runs[0]
    return (!b.tab || (a.tab && b.x<end(a))) && !b.clipped && a.preserve===b.preserve && Math.abs(a.y-b.y)<em*.65 &&
      Math.abs(b.x-end(a))<em*1.5 && upper.size<em*.85 && lower.size<em*.85 &&
      Math.abs(upper.x-lower.x)<em*.85 && lower.y>=upper.y+upper.height-em*.1
  }
  for(let i=0;i<rows.length;i++){
    const part=rows[i],base=result.at(-1)
    if(!base || base.clipped || part.clipped || base.preserve!==part.preserve ||
      (base.tab && !(part.tab && stacked(base,part,base.size)))){
      result.push(part)
      continue
    }
    const em=base.size,dy=part.y-base.y,dx=part.x-end(base)
    const accent=part.width<em*.65 && part.height<em*.4 && Math.abs(dy)<em*.35 &&
      part.x>=base.x && end(part)<=end(base) && /^[´¨ˆˇ˚˘˙˝˜¯`\p{M}]$/u.test(part.text.trim())
    const tail=rows[i+1]
    const sameLine=tail && !tail.clipped && tail.preserve===base.preserve &&
      Math.abs(tail.x-Math.max(end(base),end(part)))<em*.65 && Math.abs(tail.y-base.y)<em*.65
    const lowered=!part.tab && part.size<em*.85 && dy>em*.45 && dy<em
    const denominator=lowered && base.height>em*1.1 && part.width<em*1.6 &&
      Math.abs(part.x-end(base))<em*.35 && dy+part.height<=base.height+em*.1 && /\p{L}{2}/u.test(base.text)
    // Successive upper/lower index pairs can split a single line many times.
    // Require a normal-sized word in that same chain to exclude display math.
    let last=i-1
    // Displayed equations may split a multi-glyph exponent and the
    // underlying index into separate lines at the very same x coordinate.
    const lower=part.runs[0]
    if(!base.tab && !part.tab && dx<0 && dx>-em*3 && Math.abs(dy)<em*.65 &&
      lower.size<em*.85 && /=/.test(base.text) && !/\p{L}{2}\s+\p{L}{2}/u.test(base.text) &&
      base.runs.slice(-8).some(r=>r.size<em*.85 && Math.abs(r.x-lower.x)<em*.35 &&
        r.y+r.height<lower.y && lower.y-r.y<em)) {
      base.preserve=part.preserve=true
      result.push(part)
      continue
    }
    if(stacked(base,part,em)){
      let j=i
      while(j+1<rows.length && j<i+7 && Math.abs(rows[j+1].y-base.y)<em*.65 &&
        stacked(rows[j],rows[j+1],em))j++
      if(prose(base,em) || rows.slice(i,j+1).some(r=>prose(r,em)))last=j
      else {
        // The same pattern in standalone math is a stacked expression.
        // Keep both glyphs on their original baselines.
        base.preserve=true
        for(let k=i;k<=j;k++)rows[k].preserve=true
      }
    }
    const afterScript=!part.tab && base.runs.at(-1)!.size<em*.85 && dx>=0
    const punctuation=afterScript && dx<em*.55 && dy>em*.4 && dy<em && /^[.,;:]$/.test(part.text) && prose(base,em)
    const prefix=afterScript && dx<em && Math.abs(dy)<em*.3 && base.width<em*3 &&
      /[\p{Sm}\p{Script=Greek}]/u.test(base.text) && prose(part,em)
    // Recover a short fraction between prose on both sides. The denominator
    // must be beneath and horizontally inside the numerator.
    const rest=rows[i+2]
    if(tail && rest && !part.tab && !tail.tab && !rest.tab && !tail.clipped && !rest.clipped &&
       tail.preserve===base.preserve && rest.preserve===base.preserve &&
       dx>0 && dx<em && Math.abs(dy)<em*.45 && part.width<em*3 && part.size<em*.85 && tail.size<em*.85 &&
       tail.x>=part.x && end(tail)<=end(part) && tail.y>=part.y+part.height && tail.y-base.y<em &&
       Math.abs(rest.y-base.y)<em*.35 && rest.x>=end(part) && rest.x-end(part)<em*.55 &&
       prose(base,em) && prose(rest,em))last=i+2
    // A subscript under the last word of a label can leave its closing
    // parenthesis alone in the first cell of the following tab-separated row.
    const subscript=lowered && sameLine && tail.text.trim()===')' && part.x>=base.x &&
      part.x<end(base) && Math.abs(end(part)-end(base))<em*.65 && /\([^()]*$/.test(base.text)
    if(prefix)last=i
    // The gap from the accent to the tail can create a spurious PDF tab.
    if(accent || denominator || subscript || punctuation)
      last=sameLine && (part.tab===tail.tab || subscript)?i+1:i
    if(last<i){
      result.push(part)
      continue
    }
    // Keep the original runs and cell count for cached line-by-line translations.
    for(let j=i;j<=last;j++){
      const row=rows[j]
      base.runs.push(...row.runs)
      base.cells+=row.cells
      base.text+=row.text
      base.width=Math.max(base.width,end(row)-base.x)
      base.height=Math.max(base.height,row.y+row.height-base.y)
    }
    if(subscript)base.tab=tail.tab
    i=last
  }
  return result
}

function join(a:Row,b:Row,previous?:Row) {
  if(sectionRow(b) || sectionRow(a)){
    // Keep a heading separate from prose, even with the same font and
    // leading. Two lines of the same capitalised title can still wrap.
    return sectionRow(a) && sectionRow(b) && capitalTitle.test(a.text.trim()) &&
      capitalTitle.test(b.text.trim()) && !sectionHeading.test(a.text.trim()) &&
      !sectionHeading.test(b.text.trim()) && !sectionNumber.test(b.text.trim()) &&
      Math.abs(a.x-b.x)<a.size*.55 && Math.abs(a.size-b.size)<.4 &&
      b.y-a.y>a.size*.65 && b.y-a.y<a.size*1.5
  }
  if(keywordLine.test(b.text.trim()))return false
  // The draw order in a matrix often switches columns mid-row.
  if(numericLabel.test(a.text) && numericLabel.test(b.text))return false
  if(a.clipped || b.clipped || b.tab || a.preserve!==b.preserve) return false
  if(b.width<b.size*12 && /[∗∑∫≈⊗]/.test(b.text) && !/\p{L}{4}/u.test(b.text))return false
  const em=Math.max(a.size,b.size),dy=b.y-a.y
  if(dy<em*.68||dy>em*1.78 || Math.abs(a.size-b.size)>em*.13 ||
     a.bold!==b.bold || (a.italic!==b.italic && a.width<em*18))return false
  // A tab may introduce a long description. Only its continuation can
  // wrap with it, never a neighbouring field or numeric table row.
  if(a.tab && (a.bold || a.width<18*em || Math.abs(a.x-b.x)>.3*em ||
    Math.abs(end(a)-end(b))>2*em || !/\p{L}{3}.*\p{L}{3}/u.test(a.text) ||
    !/\p{L}{3}/u.test(b.text) || /[.!?。]$/.test(a.text.trim())))return false
  // A full-width caption may share the left edge of the larger body type
  // beneath it. Its width would let the left column run into the right one.
  if(a.size<b.size*.95 && a.width>b.width*1.45)return false
  // A wrapped heading can have a short middle line. Keep the next smaller
  // subheading separate, even if the baselines are very close.
  if(a.bold && Math.abs(a.size-b.size)<.35 && Math.abs(a.x-b.x)<em*.5 &&
      (a.size>=14 || (dy<em*1.32 && (a.size>=11 || a.width>=em*18))))return true
  if(listItem(b.text)){
    // An enumerated sentence can wrap immediately before the next item.
    // Only join consecutive numbers already embedded in running prose.
    const item=/^(\d+)\)\s/.exec(b.text.trim())
    const prior=Array.from(a.text.matchAll(/(?:^|\s)(\d+)\)\s/g)).at(-1)
    return !!item && !!prior && prior.index>0 && +prior[1]+1===+item[1] &&
      /[,;]$/.test(a.text.trim()) && Math.abs(a.x-b.x)<em*.5 && !a.tab
  }
  if(listItem(a.text)&&b.x-a.x>em*.68&&b.x-a.x<=em*2.3&&Math.abs(end(a)-end(b))<em*2)return true
  const indent=a.x>b.x && a.x-b.x<=em*3.5 && !a.tab && !b.tab && a.width>18*em && Math.abs(end(a)-end(b))<1.25*em
  if(!indent && (Math.abs(a.x-b.x)>em*2.3 || b.x-a.x>em*.68 || a.width+em*2.3<b.width)) return false
  // A consistently loose line spacing is not a new paragraph.
  if(previous && !a.bold && dy>Math.max(em*1.32,(a.y-previous.y)*1.18) &&
     /[.!?。]$/.test(a.text.trim()) && a.width>=em*12)return false
  if(heading(a.text)&&a.width<em*21 && !a.text.includes('. '))return false
  return true
}

const listItem=(s:string)=>/^\s*(?:\d+[.)]|[•▪])\s+/.test(s)
const keywordTitle=/^(?:keywords?|indexterms|주제어|핵심어|키워드)[:：]?$/i
const keywordLabel=/(?:key[ \u00a0]*words?|index[ \u00a0]*terms|주제어|핵심어|키워드|핵심[ \u00a0]*단어|주요[ \u00a0]*어)[ \u00a0]*[:：]/i
export const keywordLine=new RegExp('^'+keywordLabel.source,'i')
const joinedKeyword=new RegExp('([.!?。]|\\S[ \\u00a0])[ \\u00a0]*(?='+keywordLabel.source+')','gi')

// Restore only a boundary attested by the PDF. A discussion of keywords
// in an ordinary sentence must not become a new row.
export function keywordBreak(source:string,value:string){
  if(source===value || !source.split(/\r?\n/).some(s=>keywordLine.test(s.trim())) ||
     value.split(/\r?\n/).some(s=>keywordLine.test(s.trim())))return value
  return value.replace(joinedKeyword,(_,end:string)=>end.trimEnd()+'\n')
}

function group(rows:Row[],isolated?:Set<Row>) {
  const blocks:Block[]=[]
  let keywordColumn:Row|undefined
  for(const source of rows) {
    const row=sectionRow(source) && !source.bold?{...source,bold:true}:source
    let b=blocks.at(-1)
    // A vertical list beside the abstract often has the exact same font
    // and line spacing as prose. Preserve each entry's PDF baseline.
    if(keywordColumn&&b){
      const dy=row.y-b.rows.at(-1)!.y
      const em=Math.max(row.size,keywordColumn.size)
      if(dy<em*.55 || dy>em*1.95 || Math.abs(row.x-keywordColumn.x)>em*1.5 ||
        row.tab || row.width>em*32 || /[.!?。]$/.test(row.text.trim()) ||
        /^(?:1[.)]?)?(?:abstract|introduction|summary|초록|요약|서론)[:：]?$/i.test(compact(row.text)))keywordColumn=undefined
    }
    if(!row.tab && keywordTitle.test(compact(row.text)))keywordColumn=row
    if(!b || isolated?.has(row) || isolated?.has(b.rows[0]) || keywordColumn || b.keyword || !join(b.rows.at(-1)!,row,b.rows.at(-2))){
      b={rows:[row],text:row.text,x:row.x,y:row.y,width:row.width,height:row.height,size:row.size,keyword:!!keywordColumn}
      blocks.push(b)
    }else{
      const right=Math.max(b.x+b.width,end(row))
      b.x=Math.min(b.x,row.x)
      b.width=right-b.x
      b.height=row.y+row.height-b.y
      b.text+=(b.text.endsWith('-')?'':' ')+row.text
      b.rows.push(row)
    }
  }
  return blocks
}

function splitAtWeights(text:string,blocks:Block[]) {
  const units=Array.from(text)
  let at=0,remaining=blocks.reduce((sum,b)=>sum+b.text.length,0)
  return blocks.map((b,i)=>{
    if(i===blocks.length-1)return units.slice(at).join('').trim()
    const ideal=at+Math.round((units.length-at)*b.text.length/Math.max(1,remaining))
    const len=Math.min(55,Math.round((ideal-at)*.40))
    let cut=Math.max(at,ideal),score=Infinity
    for(let j=Math.max(at+1,ideal-len);j<=Math.min(units.length-1,ideal+len);j++){
      const context=units.slice(Math.max(at,j-85),j).join('')
      const parenthetical=context.lastIndexOf('(')>context.lastIndexOf(')')
      const boundary=/[을를은는이가며다.]$/.test(context)
      const cost=(parenthetical?75:0)+(boundary?0:9)+Math.abs(j-ideal)+(!/\s/.test(units[j])?20:0)+(/[.!?。]/.test(units[j-1])?0:10)
      if(cost<score){cut=j;score=cost}
    }
    const result=units.slice(at,cut).join('').trim()
    at=cut;remaining-=b.text.length
    return result
  })
}

// Dynamic programming keeps consecutive paragraphs together when translators
// insert/remove newlines. Strong anchors include matching numbers and labels.
function align(blocks:Block[],labels:string[]) {
  const n=blocks.length,m=labels.length
  if(n===m && blocks.every((b,i)=>Math.abs(Math.log((b.text.length+2)/(labels[i].length+2)))<1.5))return labels
  if(n*m>80000 || !n || !m)return splitAtWeights(labels.join(' '),blocks)
  const cost=Array.from({length:n+1},()=>new Float64Array(m+1).fill(Infinity))
  const path=Array.from({length:n+1},()=>new Int16Array(m+1))
  const ratio=compact(labels.join('')).length/Math.max(1,compact(blocks.map(b=>b.text).join('')).length)
  const counts=blocks.map(b=>b.rows.reduce((sum,r)=>sum+r.cells,0))
  const lines=counts.reduce((a,b)=>a+b,0)
  // A provider may drop or insert a line break. In line-oriented output
  // a 26-line column must still be able to consume all 26 translated lines.
  const lineMode=m>n && Math.abs(m-lines)<=Math.max(2,lines*.18)
  cost[0][0]=0
  let start=0
  for(let i=0;i<n;i++){
    const drift=Math.min(16,Math.abs(m-lines)+5)
    const lower=lineMode?Math.max(0,start-drift):0
    const upper=lineMode?Math.min(m,start+drift+1):m
    start+=counts[i]
    for(let j=lower;j<upper;j++){
      if(!Number.isFinite(cost[i][j]))continue
      const last=lineMode?counts[i]+drift:12
      for(let step=-Math.min(12,n-i);step<=Math.min(last,m-j);step++){
        if(step===0||step===-1) continue
        if(lineMode && step>0 && Math.abs(step-counts[i])>drift)continue
        const di=step<0?-step:1,dj=step>0?step:1
        const src=blocks.slice(i,i+di).map(b=>b.text).join(' ')
        const dst=labels.slice(j,j+dj).join(' ')
        const a=numbers(src),b=numbers(dst)
        let score=Math.abs(Math.log((compact(dst).length+4)/(compact(src).length*ratio+4)))
        score+=(a.filter(x=>!b.includes(x)).length+b.filter(x=>!a.includes(x)).length)*.72
        if(src.trim()===dst.trim())score=-1.5
        if(di>1 && blocks[i].rows[0].tab)score+=1
        if(lineMode){
          score+=Math.abs(counts[i]-dj)*.95+(di-1)*1.5
          if(blocks[i].rows[0].bold && di===1 && dj!==counts[i])score+=1.5
          if(/[.!?]$/.test(src)!==/[.!?。]$/.test(dst))score+=.65
        }else score+=(di+dj-2)*.62
        const v=cost[i][j]+score
        if(v<cost[i+di][j+dj]){
          cost[i+di][j+dj]=v
          path[i+di][j+dj]=step
        }
      }
    }
  }
  const result:string[]=[]
  let i=n,j=m
  while(i>0&&j>0){
    const step=path[i][j]
    if(!step)return splitAtWeights(labels.join(' '),blocks)
    if(step<0){
      result.unshift(...splitAtWeights(labels[j-1],blocks.slice(i+step,i)))
      i+=step;j--
    }else{result.unshift(labels.slice(j-step,j).join(' '));j-=step;i--}
  }
  return result
}

// Keep cached text unchanged. Omit only cells we can identify by index,
// including in text view and when copying. Never guess at a missing break.
function withoutClipped(rows:Row[],text:string) {
  const hidden=rows.flatMap(r=>Array<boolean>(r.cells).fill(!!r.clipped))
  let at=0
  const lines=text.split(/\r?\n/).map(line=>
    line.split('\t').filter(cell=>cell.trim() && !hidden[at++]).join('\t'))
  return at===hidden.length ? lines.filter(Boolean).join('\n') : text
}

export function visibleText(page:Page,text:string) {
  const visible=page.lines?.some(l=>l.clipped)?withoutClipped(physicalRows(page),text):text
  return stripDownloadNotice(visible)
}

// A streamed prefix may end in the middle of the first column. Only use
// source paragraph boundaries here. Aligning a prefix against the full page
// would move earlier words to different paragraphs on every update.
export function previewParagraphs(page:Page,text:string) {
  text=stripDownloadNotice(text)
  const starts=new Set<number>()
  let matched=false
  if(!page.scanned && page.lines?.length && page.lines.length<=1500 && !page.text.includes('\t')){
    const rows=physicalRows(page)
    const count=page.text.split(/\r?\n/).filter(s=>s.trim()).length
    if(rows.length && rows.reduce((n,r)=>n+r.cells,0)===count){
      matched=true
      let at=0
      for(const block of group(rows)){
        starts.add(at)
        for(const row of block.rows)at+=row.cells
      }
    }
  }
  const paragraphs:string[]=[]
  let at=0, separate=true
  for(const raw of keywordBreak(page.text,text).split(/\r?\n/)){
    const line=raw.trim()
    if(!line){separate=true;continue}
    const label=keywordLine.test(line)||sectionHeading.test(line)||
      /^\d+(?:\.\d+)+\s+.{1,65}$/.test(line)
    const row=line.includes('\t') || /^\|.*\|$/.test(line)
    if(separate || starts.has(at) || label || row || listItem(line))paragraphs.push(line)
    else {
      const last=paragraphs.length-1
      paragraphs[last]+=(paragraphs[last].endsWith('-')?'':' ')+line
    }
    separate=label || row || (!matched && /[.!?。！？]["’”)]?$/.test(line) && !/\bet al\.$/i.test(line))
    at++
  }
  return paragraphs
}

// A split footnote can shift all subsequent lines by one, even when the
// page totals agree. Match unique section starts before aligning each span.
function sectionKey(s:string){
  const text=s.trim()
  const number=sectionNumber.exec(text)
  if(number)return number[1]
  if(/^(conclusions?|결론)$/i.test(text))return 'conclusion'
  if(/^(discussion|논의)$/i.test(text))return 'discussion'
  if(/^(results?|연구 결과)$/i.test(text))return 'results'
  if(/^(methods?|연구 방법)$/i.test(text))return 'methods'
  if(/^(introduction|서론)$/i.test(text))return 'intro'
  if(/^(abstract|초록|요약)$/i.test(text))return 'abstract'
  if(/^(references|참고문헌)$/i.test(text))return 'references'
  if(/^(background|연구 배경)$/i.test(text))return 'background'
  if(/^(limitations|연구의 한계)$/i.test(text))return 'limitations'
  if(/^(implications|시사점)$/i.test(text))return 'implications'
  if(/^(literature review|선행 연구)$/i.test(text))return 'review'
  return ''
}

function sectionTranslations(blocks:Block[],labels:string[]){
  const starts=new Map<string,number>()
  labels.forEach((s,i)=>{
    const k=sectionKey(s)
    if(k)starts.set(k,starts.has(k)?-1:i)
  })
  const output:string[]=[]
  let from=0,at=0
  function append(end:number,stop:number){
    const part=blocks.slice(from,end),values=labels.slice(at,stop)
    const cells=part.reduce((n,b)=>n+b.rows.reduce((m,r)=>m+r.cells,0),0)
    const exact=values.length===cells
    if(exact || values.length===part.reduce((n,b)=>n+b.rows.length,0)){
      let cursor=0
      for(const b of part){
        const count=exact?b.rows.reduce((n,r)=>n+r.cells,0):b.rows.length
        output.push(values.slice(cursor,cursor+count).join(' '))
        cursor+=count
      }
    }else output.push(...align(part,values))
    from=end;at=stop
  }
  for(const [i,b] of blocks.entries()){
    if(!sectionRow(b.rows[0]))continue
    const key=sectionKey(b.text),start=starts.get(key)
    if(start===undefined || start<at || (i===from)!==(start===at))continue
    if(i>from)append(i,start)
    if(!sectionNumber.test(b.text) && b.rows.length===1 && i+1<blocks.length && start+1<labels.length)
      append(i+1,start+1)
  }
  append(blocks.length,labels.length)
  repairParagraphEnds(blocks,output)
  return output
}

// Translated physical lines can drift across paragraph boundaries. Move a
// short fragment only between adjacent prose blocks in the same column.
function repairParagraphEnds(blocks:Block[],values:string[]){
  const prose=(b:Block)=>b.rows.length>=2 && !b.keyword &&
    !b.rows.some(r=>r.tab || r.bold || r.preserve || r.vertical) &&
    !listItem(b.text) && !/^(?:fig(?:ure)?\.?|table|\[\d+\])\s/i.test(b.text)
  const end=/[다요][.!?][”’"')]?|[가-힣][”’"]?\s*\[\d[\d,; –-]*\]\./g
  for(let i=1;i<blocks.length;i++){
    const a=blocks[i-1],b=blocks[i],left=values[i-1],right=values[i]
    if(!left || !right || !prose(a) || !prose(b) || !/[.!?。]$/.test(a.text.trim()) ||
       Math.abs(a.x-b.x)>a.size*2.5 || b.y<=a.y || b.y-a.y-a.height>a.size*2.5 ||
       /[.!?。][”’"')]?$/.test(left) || !/[가-힣]/.test(left) || !/[가-힣]/.test(right))continue
    const text=left+' '+right
    let best=0,distance=Infinity
    for(const match of text.matchAll(end)){
      const cut=match.index+match[0].length
      const delta=Math.abs(cut-left.length)
      if(delta>55 || delta>=distance || text[cut]!==' ' || cut<left.length*.55 ||
         text.length-cut<right.length*.55)continue
      best=cut;distance=delta
    }
    if(best){
      values[i-1]=text.slice(0,best)
      values[i]=text.slice(best+1)
    }
  }
}

export function layout(page:Page,translation:string):Box[] {
  const all=physicalRows(page)
  const rows=all.filter(r=>!r.clipped)
  if(!rows.length)return []
  const text=rows.length===all.length?translation:withoutClipped(all,translation)
  const labels=keywordBreak(page.text,text).split(/[\n\t]+/).map(s=>s.trim()).filter(Boolean)
  // Keep independently centred lines on their own baselines. A shared
  // centre with different left edges distinguishes a subtitle from prose.
  const centers=new Map<Row,number>()
  const middle=(r:Row)=>r.x+r.width/2
  const candidate=(r:Row)=>!r.tab && !r.vertical && !r.preserve &&
    r.width<page.width*.74 && r.width>r.size*3 &&
    Math.abs(middle(r)-page.width/2)<Math.max(r.size,page.width*.025) &&
    /\p{L}/u.test(r.text)
  if(!page.sidewaysTable)rows.forEach((r,i)=>{
    if(!candidate(r))return
    const peer=[rows[i-1],rows[i+1]].find(q=>q && candidate(q) &&
      Math.abs(q.y-r.y)<r.size*2.2 && Math.abs(q.y-r.y)>r.size*.65 &&
      Math.abs(middle(q)-middle(r))<r.size*.55 && Math.abs(q.x-r.x)>r.size*.3)
    if(peer)centers.set(r,(middle(peer)+middle(r))/2)
    else if(r.bold || r.italic || /^(?:study|experiment|chapter|section|연구|실험)\s*\d+/i.test(r.text.trim()) || (page.number===1 && r.y<page.height*.4))
      centers.set(r,middle(r))
  })
  const isolated=new Set(centers.keys())
  if(page.sidewaysTable)for(const row of rows)isolated.add(row)
  const blocks=group(rows,isolated)
  // Adjacent PDF runs (superscripts, links) sometimes occupy two source
  // entries but render on one baseline. Keep both translated entries there.
  const translated=sectionTranslations(blocks,labels)
  const margin=Math.min(page.width*.09,...rows.map(l=>l.x))
  // Infer the column edge from several full lines. A hanging indent or
  // empty row across the gutter is not extra room for a long translation.
  const leftEdges=rows.filter(r=>r.width>=page.width*.27 && r.x<page.width*.23 &&
    end(r)>=page.width*.43 && end(r)<=page.width*.502).map(end).sort((a,b)=>a-b)
  const twoColumns=leftEdges.length>=4 &&
    rows.filter(r=>r.width>=page.width*.27 && r.x>=page.width*.498 && r.x<page.width*.59).length>=4
  const edge=leftEdges[Math.floor((leftEdges.length-1)*.9)]
  // A dense table may be painted by column, with hundreds of rows
  // separating neighbours. Index horizontal strips by page coordinates.
  const strips=new Map<number,Row[]>()
  const strip=(y:number)=>Math.max(0,Math.min(63,Math.floor(y*64/page.height)))
  const dense=rows.length>800 && page.height>0
  if(dense)for(const row of rows){
    for(let n=strip(row.y);n<=strip(row.y+row.height);n++){
      if(!strips.has(n))strips.set(n,[])
      strips.get(n)!.push(row)
    }
  }
  return blocks.map((b,i)=>{
    const first=b.rows[0],last=b.rows.at(-1)!
    const leading=b.rows.length>1 ? (last.y-first.y)/(b.rows.length-1) : b.size*1.15
    let limit=twoColumns && b.x<page.width*.23 && b.x+b.width<=page.width*.502 &&
      b.width>=page.width*.27 ? edge : page.width-margin
    for(let n=dense?strip(b.y-.5):0;n<=(dense?strip(b.y+b.height+.5):0);n++){
      for(const line of dense?strips.get(n)??[]:rows){
        if(line.x>=b.x+b.width-.2 && line.y+line.height>b.y-.5 && line.y<b.y+b.height+.5)
          limit=Math.min(limit,line.x-b.size*.45)
      }
    }
    const right=!page.sidewaysTable && b.x>page.width*.5 && end(first)>page.width-margin-b.size && b.rows.length===1 &&
      b.width<page.width*.25 && !listItem(first.text)
    // Headings can use the unoccupied end of their column. Never widen
    // through a table cell or into the neighbouring column.
    // A wide table cell is often the first line of wrapped content.
    // Preserve its gutter even if its next column was extracted much later.
    // A short last line in a sideways cell may translate to several words.
    // Use the vacant space before the next cell rather than squeezing the line.
    const expanded = page.sidewaysTable && b.rows.length===1 && !right && !first.preserve
      ? b.width+Math.max(b.size*14,b.width*.38)
      : b.rows.length===1 && first.tab && b.width>=b.size*12 ? b.width+b.size*.4
      : b.rows.length===1 && first.bold && !first.tab && !right && b.width<12*b.size
        ? b.width+Math.max(b.size*2,b.width*.75)
      : b.rows.length===1 ? b.width+Math.max(b.size*2,b.width*.38)
      : b.width+b.size*(first.bold ? 2 : .15)
    const hanging=listItem(first.text)&&b.rows.length>1?Math.max(0,b.rows[1].x-b.x):0
    const center=centers.get(first)
    const width=center===undefined?Math.max(b.width,Math.min(limit-b.x,expanded))-hanging:
      Math.max(b.width,Math.min(2*(limit-center),2*(center-margin)))
    const translation=(translated[i]||'').replace(/[\u0000-\u0008\u000b-\u001f]/g,'').trim()
    const bullet=page.sidewaysTable && (/^\s*[\u0001•▪]/.test(first.text) || /^\s*\u0001/.test(translated[i]??'')) && !/^[•▪]/.test(translation)
    return {...b,translation:bullet?'• '+translation:translation,width,centered:center!==undefined,
      x:center===undefined?b.x+hanging:center-width/2,
      indent:first.x-b.x-hanging,leading,right}
  })
}

// Small italic or superscript clusters on the same baseline form one
// equation. Its original pixels preserve glyphs for which the PDF has no
// Unicode mapping, including mathematical alphabets and stacked fractions.
export function equations(boxes:Box[]){
  const seen=new Set<number>(),fragments=new Set<number>()
  const rects:{x:number,y:number,width:number,height:number}[]=[]
  const selected=boxes.flatMap((b,i)=>{
    if(b.rows[0].preserve || b.rows.length!==1)return []
    const row=b.rows[0]
    // A translation service may turn a variable into a word. Identify a
    // displayed fraction by its source notation, independent of the reply.
    const fraction=/^√[\p{L}\d_]+$/u.test(compact(b.text)) ||
      (row.height>1.25*b.size && row.width<30*b.size &&
       /^[\p{L}\d_]+\([^()]{1,42}\)=[\p{L}_]+\(/u.test(compact(b.text)))
    const short=b.text.length<35 && row.width<14*b.size &&
      !/[가-힣]/.test(b.translation) && !/[A-Za-z]{5,}/.test(b.text)
    return fraction || short ? [i] : []
  })
  if(selected.length<2 || selected.length>300)return {seen,rects,fragments}
  for(const index of selected){
    if(seen.has(index))continue
    const batch=[index]
    for(const i of batch){
      const a=boxes[i].rows[0]
      for(const j of selected){
        if(seen.has(j)||batch.includes(j))continue
        const b=boxes[j].rows[0],em=Math.max(a.size,b.size)
        if(Math.abs(a.y-b.y)<1.65*em && Math.max(a.x-b.x-b.width,b.x-a.x-a.width)<1.8*em)batch.push(j)
      }
    }
    if(batch.length<2 || !batch.some(i=>/[=±√∑∫≠⊗∗∼∈∏∇θΛβσ∥\uF8EB-\uF8FE\u{1D400}-\u{1D7FF}]|\|\|/u.test(boxes[i].text)))continue
    const rows=batch.map(i=>boxes[i].rows[0])
    const x=Math.min(...rows.map(r=>r.x))-1,y=Math.min(...rows.map(r=>r.y))-1
    const width=Math.max(...rows.map(end))-x+1,height=Math.max(...rows.map(r=>r.y+r.height))-y+1
    if(batch.length>60)continue
    // A bounding rectangle around several expressions can also enclose a
    // caption or another column. Never replace those pixels with a crop.
    const separate=height>Math.max(60,8*boxes[index].size) ||
      boxes.some((b,i)=>!batch.includes(i) && !b.rows[0].preserve &&
      b.rows.some(r=>r.x<x+width-1 && end(r)>x+1 && r.y<y+height-1 && r.y+r.height>y+1))
    batch.forEach(i=>seen.add(i))
    if(separate)batch.forEach(i=>fragments.add(i))
    else rects.push({x,y,width,height})
  }
  return {seen,rects,fragments}
}
