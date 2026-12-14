import type { Line, Page } from './bridge'
import {paperContent} from './publisherNotice.ts'
import type { Box } from './layout'
import { headingTag, keywordBreak, keywordLine, sectionHeading as heading } from './layout.ts'

type Section = {kind:'heading'|'body'|'caption'|'keywords'|'reference'|'continuation'|'referenceTitle',text:string} | {kind:'table',rows:string[][]} |
  {kind:'contents',text:string,number:string}
type DocumentText = {title:string,author:string,info:string[],blocks:Section[],journal?:string,affiliations?:string[],
  running?:{author:string,journal:string,page:string}}
const compact=(s:string)=>s.replace(/[\s\u0000-\u001f]/g,'')
const caption=/^(?:fig(?:ure)?\.?|table|표|그림)\s*S?\d+[a-z]?(?=$|[\s.:：()])/i
const tableLabel=/^(?:table|표)\s*\d+/i

export function cells(row:string) {
  if (row.includes('\t')) return row.split('\t')
  if (/^\s*\|.*\|\s*$/.test(row)) return row.trim().slice(1,-1).split('|').map(x=>x.trim())
  return row.trim().split(/ {3,}/)
}

// Justified prose can have a tab at every word. Check for actual column
// alignment in the PDF, including cells split into several styled runs.
function columnPositions(page:Page,rows:string[][],source=page.text.split(/\r?\n/)) {
  if(!page.lines?.length || page.lines.length>1500)return []
  if(source.length!==rows.length)return []
  let cursor=0
  return source.map((line,i)=>{
    const cols=cells(line)
    const positions=cols.map(cell=>{
      const start=cursor, value=compact(cell)
      let length=0
      while(cursor<page.lines.length && length<value.length)length+=compact(page.lines[cursor++].text).length
      const runs=page.lines.slice(start,cursor)
      if(!runs.length || compact(runs.map(r=>r.text).join(''))!==value)return
      const {y,size}=runs.reduce((a,b)=>a.width>b.width?a:b)
      return {x:Math.min(...runs.map(r=>r.x)),y,size,end:Math.max(...runs.map(r=>r.x+r.width)),runs}
    })
    if(cols.length!==rows[i].length)return
    const first=positions[0]
    if(first && positions.every((c,j):c is NonNullable<typeof c>=>!!c && Math.abs(c.y-first.y)<first.size*.7 &&
      (!j || c.x>positions[j-1]!.end)))return positions
  })
}

type ReadingRow={source:string,value:string,runs:Line[],preserve:boolean}
type ColumnLine=ReadingRow & {x:number,end:number,y:number,size:number}

// PDFium may emit L1, R1, L2, R2 as separate lines or a pair of
// tab-separated cells. Move whole source/translation/run sets together.
// A missing provider break or an ambiguous cell leaves the page alone.
function orderedColumns(page:Page,lines:string[]) {
  if(page.scanned || !page.lines?.length || page.lines.length>1500 || !page.width)return
  const source=page.text.split(/\r?\n/)
  const target=lines.map(cells)
  const positions=columnPositions(page,target,source)
  if(!positions.length)return
  const result:ReadingRow[]=[]
  const left:ColumnLine[]=[],right:ColumnLine[]=[]
  const w=page.width
  let start=0,changed=false,interleaved=false,references=false,inTable=false
  const column=(rows:ColumnLine[])=>rows.filter(r=>r.end-r.x>=w*.27 &&
    /\p{L}{2}.*\s+\p{L}{2}|[\p{Script=Han}\p{Script=Hangul}]{6}/u.test(r.source)).length>=2 &&
    rows.every((r,i)=>!i || (r.y-rows[i-1].y>r.size*.55 && r.y-rows[i-1].y<r.size*3))
  const flush=()=>{
    if(interleaved && column(left) && column(right) && left.at(-1)!.y>right[0].y && right.at(-1)!.y>left[0].y &&
       Math.min(...right.map(r=>r.x))-Math.max(...left.map(r=>r.end))>left[0].size*.5){
      result.splice(start,result.length-start,...left,...right)
      changed=true
    }
    left.length=right.length=0
    interleaved=false
    start=result.length
  }
  for(const [i,line] of source.entries()){
    const measured=positions[i],parts=cells(line),preserve=!!page.originalRows?.[i]
    if(!measured && (line.trim() || lines[i].trim()))return
    if(measured && target[i].some(c=>!c.trim()))return
    const row={source:line,value:lines[i],preserve,runs:measured?.flatMap(c=>c.runs)??[]}
    // The reader marks the exact reference rows, even across several
    // chapters. Keep the heading heuristic for pages without row metadata.
    if(page.originalRows?.length!==source.length && parts.some(s=>/^(?:\d+\.?\s+)?(?:references|bibliography|참고\s*문헌)$/i.test(s.trim())))references=true
    const previous=positions[i-1]
    if(previous && measured && measured[0].y-previous[0].y>=measured[0].size*3){
      flush()
      if(previous.length>1)inTable=false
    }
    if(parts.length===1)inTable=tableLabel.test(line.trim())
    const pair=measured?.map((c,j)=>({...c,source:parts[j],value:target[i][j],preserve}))
    const eligible=pair && !references && !inTable && !preserve && pair.length<=2 &&
      !/^\s*\|/.test(line) && !/^\s*\|/.test(lines[i]) &&
      pair.every(c=>/\p{L}/u.test(c.source) && !caption.test(c.source.trim()) &&
        c.runs.every(r=>!r.vertical && !r.clipped && Math.abs(r.y-c.y)<c.size*.7) &&
        (c.x<w*.24 && c.end<=w*.51 || c.x>=w*.49 && c.x<w*.65 && c.end<=w)) &&
      (pair.length===1 || pair[0].x<w*.24 && pair[1].x>=w*.49)
    if(!eligible){
      flush()
      result.push(row)
      start=result.length
      continue
    }
    result.push(row)
    for(const c of pair){
      if(c.x<w*.24){
        if(right.length)interleaved=true
        left.push(c)
      }else right.push(c)
    }
  }
  flush()
  if(changed && result.reduce((sum,r)=>sum+r.runs.length,0)===page.lines.length)return result
}

function findTables(page:Page,lines:string[]) {
  const rows=lines.map(cells)
  const tables=new Map<number,string[][]>()
  const pair=(i:number)=>rows[i].length>1 && rows[i].length<=16 && rows[i+1]?.length===rows[i].length
  if(!rows.some((_,i)=>pair(i)))return tables
  const positions=page.scanned?[]:columnPositions(page,rows)
  const aligned=(i:number)=>{
    const row=positions[i],next=positions[i+1]
    if(!row || !next)return false
    // Both halves of a two-column article can share the same baseline.
    if(row.length===2 && [...row,...next].every(c=>c && c.end-c.x>page.width*.27))return false
    return row.every((a,j)=>{
      const b=next[j]
      if(!a || !b || b.y<=a.y)return false
      const em=Math.max(a.size,b.size)
      return Math.min(Math.abs(a.x-b.x),Math.abs(a.end-b.end),Math.abs(a.x+a.end-b.x-b.end)/2)<em*.75
    })
  }
  const pipe=(i:number)=>/^\s*\|.*\|\s*$/.test(lines[i])
  const number=(s:string)=>/^[<>≤≥≈]?\s*[+−-]?[\d.,]*\d%?\*{0,3}$/.test(s.trim())
  const data=(i:number)=>{
    const row=rows[i],count=row.filter(number).length
    if(page.scanned)return count>0 && row.slice(1).every(number) && !row.some(c=>/[,;]$/.test(c))
    if(!count || count>1 || row.length<=3)return count>0
    const j=row.findIndex(number)
    return number(rows[i-1][j]) || (pair(i) && number(rows[i+1][j]))
  }
  for(let i=0;i<rows.length;i++){
    const start=i
    // A translated or scanned page may lack matching geometry. Accept
    // explicit tables and data rows, never just two equal word counts.
    const labelled=start>0 && tableLabel.test(lines[start-1].trim())
    while(pair(i) && (aligned(i) || pipe(i)&&pipe(i+1) || data(i+1) || labelled))i++
    if(i>start)tables.set(start,rows.slice(start,i+1))
  }
  return tables
}

const words=(s:string)=>s.replace(/[ \t]*\t[ \t]*| {3,}/g,' ')

function prose(blocks:Section[],text:string,bold=false) {
  const s=text.trim()
  if(!s)return
  if(keywordLine.test(s))blocks.push({kind:'keywords',text:s})
  else if(caption.test(s))blocks.push({kind:'caption',text:s})
  else if(heading.test(s)||/^(?:(?:table of )?contents|list of (?:figures|tables)|acknowledg[e]?ments|bibliography|chapter\s+(?:\d+|[ivxlcdm]+)|목차|차례|그림 목차|표 목차|제\s*\d+\s*장)$/i.test(s)||(bold && s.length<=145))blocks.push({kind:'heading',text:s})
  else {
    // Some PDFs encode an entire column as one paragraph. Only wrap
    // at complete sentences, never inside a decimal or an inline citation.
    const limit=/[가-힣]/.test(s)?340:600
    let start=0
    if(s.length>limit*1.6){
      for(const m of s.matchAll(/(?:다\.|[!?。]|[a-z]{3,}\.)[”’"]?\s+(?=[A-Z가-힣“‘])/gu)){
        const end=m.index!+m[0].length
        if(end-start>limit && s.length-end>limit*.43){
          blocks.push({kind:'body',text:s.slice(start,end).trimEnd()})
          start=end
        }
      }
    }
    blocks.push({kind:'body',text:s.slice(start)})
  }
}

// Keep line-delimited cells and provider paragraphs when a page has no
// trustworthy correspondence to the original PDF's physical line breaks.
function flow(lines:string[],doc:DocumentText,tables=new Map<number,string[][]>()) {
  let paragraph=''
  const flush=()=>{prose(doc.blocks,paragraph);paragraph=''}
  for(let i=0;i<lines.length;){
    const line=words(lines[i]).trim()
    const table=tables.get(i)
    if(table){
      flush()
      const rows=table.filter(row=>!row.every(c=>/^:?-{2,}:?$/.test(c.trim())))
      i+=table.length
      if(rows.length)doc.blocks.push({kind:'table',rows})
      continue
    }
    i++
    if(/^(?:key\s*words?|index\s*terms|주제어|핵심어|키워드)\s*[:：]?$/i.test(line)){
      flush()
      const terms=[line]
      while(i<lines.length){
        const term=words(lines[i]).trim()
        if(!term || term.length>75 || heading.test(term) || tables.has(i) ||
          /[.!?。]$/.test(term) || /^(?:[•▪]|\d+[.)]\s|(?:fig(?:ure)?\.?|table|표|그림)\s*\d+)/i.test(term))break
        terms.push(term)
        i++
      }
      doc.blocks.push({kind:'keywords',text:terms.join('\n')})
      continue
    }
    if(!line || heading.test(line) || caption.test(line) || keywordLine.test(line)){
      flush()
      prose(doc.blocks,line)
      continue
    }
    if(/^[•▪]|^\d+[.)]\s/.test(line))flush()
    paragraph+=paragraph && !paragraph.endsWith('-')?' '+line:line
    if(/[.!?。]["’”)]?$/.test(line))flush()
  }
  flush()
  return doc
}

type Position=(p:Page,t:string)=>Box[]
const asPage=(page:Page,rows:ReadingRow[]):Page=>({...page,text:rows.map(r=>r.source).join('\n'),
  lines:rows.flatMap(r=>r.runs),originalRows:rows.map(r=>r.preserve)})

// Recover wrapped cells only for numbered tables with aligned header and body.
function wrappedTables(page:Page,lines:string[],source:string[]){
  const found=new Map<number,{start:number,end:number,rows:string[][]}>()
  if(page.scanned || !source.some(s=>tableLabel.test(s.trim())))return found
  const positions=columnPositions(page,lines.map(cells),source)
  const at=(i:number)=>positions[i]?.map((p,j)=>({...p,value:cells(lines[i])[j].trim()}))
  for(let i=0;i<positions.length;i++){
    if(!/^ *(?:table|표)\s*\d+[.:]?(?:\s|$)/i.test(source[i]))continue
    for(const start of [i+1,i+2]){
      const header=at(start)
      if(!header?.length)continue
      const em=header[0].size
      let end=start+1
      while(at(end)?.length && Math.abs(at(end)![0].y-header[0].y)<em*.6)header.push(...at(end++)!)
      header.sort((a,b)=>a.x-b.x)
      if(header.length<3 || header.some((h,k)=>k && h.x-header[k-1].x<4*em))continue
      const first=at(end)?.[0]
      if(!first || first.y<header[0].y+em*.6 || first.y>header[0].y+4*em)continue
      const body:typeof header=[]
      let bottom=first.y
      while(end<lines.length){
        const group=at(end)
        if(!group?.length || caption.test(source[end].trim()) || /^(?:note[s]?\.|주[:.])/i.test(source[end]) ||
          group.some(p=>p.y<first.y-em*.65 || p.y>bottom+5*em || p.runs.some(r=>r.vertical) ||
            (p.x<header[1].x-2*em && p.end>header[1].x+em)))break
        body.push(...group)
        bottom=Math.max(bottom,group[0].y)
        end++
      }
      const anchors=body.filter(p=>Math.abs(p.y-first.y)<em*.65).sort((a,b)=>a.x-b.x)
      if(anchors.length===header.length-1 && anchors.every((a,k)=>Math.abs(a.x-header[k].x)<em*3)){
        const last=body.find(p=>p.x>anchors.at(-1)!.x+4*em && p.x>=header.at(-1)!.x-2*em)
        if(last)anchors.push(last)
      }
      if(anchors.length!==header.length || anchors.some((p,k)=>k && p.x-anchors[k-1].x<4*em))continue
      const rows=[header.map(p=>p.value)]
      let valid=true
      for(const p of body.sort((a,b)=>Math.abs(a.y-b.y)<em*.5?a.x-b.x:a.y-b.y)){
        const col=anchors.reduce((n,a,k)=>a.x<=p.x+em*1.25?k:n,-1)
        if(col<0 || (col+1<anchors.length && p.end>anchors[col+1].x+em)){valid=false;break}
        if(!col && Math.abs(p.x-first.x)<em*.75 && (rows.length===1 || rows.at(-1)!.slice(1).every(Boolean)))
          rows.push(header.map(()=> ''))
        if(rows.length===1)rows.push(header.map(()=> ''))
        const row=rows.at(-1)!
        const value=p.value.replace(/^\u0001\s*/,'• ')
        row[col]+=(row[col]?(/^[•▪]/.test(value)?'\n':' '):'')+value
      }
      if(!valid || rows.length<3 || rows.slice(1).some(r=>r.some(c=>!c)))continue
      found.set(i,{start,end,rows})
      i=end-1
      break
    }
  }
  return found
}

const refTitle=/^(?:\d+\.?\s+)?(?:references|참고\s*문헌|bibliography)\s*[:：]?$/i
const refStart=/^(?:[\p{Lu}][\p{L}’' -]{0,60},\s*\p{Lu}\.|[가-힣]{2,8}(?:\s*[,·ㆍ&]\s*[가-힣]{2,8})*\s*\.?\s*\((?:19|20)\d{2}|[\p{Lu}][\p{L} &-]{2,70}\.\s*\((?:19|20)\d{2})/u
const afterRefs=/^(?:appendi[xc]|supplementary (?:data|material)|author biographies|부록|저자 소개|보충자료)/i
export function joinReference(left:string,right:string){
  const splitURL=/(?:doi\.org\/|10\.\d{4,9}\/)\S*[-/._(]$|https?:\/\/(?:dx\.)?doi\.org\/?$/i.test(left)
  return left+(splitURL?'':' ')+right
}

// Match only journal citations with a recognizable volume and page/locator.
// Do not guess publication fields from an arbitrary sentence or book chapter.
export function journalParts(text:string){
  const m=/[.?!]\s+([^.!?]{2,125}?,\s*\d+)(?=(?:\s*\(\s*[\d–-]+\s*\))?,\s*(?:Article\s+)?[eE]?\d)/i.exec(text)
    ?? /[.?!]\s+([^.!?,]{2,125})(?=,\s*\d+[-–]\d+\.\s+https?:\/\/doi\.org\/)/i.exec(text)
  if(!m)return [text]
  const at=m.index+m[0].length-m[1].length
  return [text.slice(0,at),m[1],text.slice(at+m[1].length)]
}

function references(doc:DocumentText,page:Page,text:string){
  const rows=text.split(/\r?\n/).map(s=>s.trim()).filter(Boolean)
  const title=rows.findIndex(s=>refTitle.test(s))
  const first=doc.blocks.findIndex(b=> 'text' in b&&refTitle.test(b.text))
  if(title>=0&&first<0)return
  const entries=rows.slice(title+1)
  const starts=entries.filter(s=>refStart.test(s)).length
  if(!starts||title<0&&(page.number===1||starts<2&&!entries.some(s=>/doi\.org\//i.test(s))))return
  if(title<0&&!entries.some(s=>/\((?:19|20)\d{2}[a-z]?\)/.test(s)))return
  if(title<0&&entries.findIndex(s=>refStart.test(s))>5)return
  if(title<0&&doc.blocks.some(b=>b.kind==='table'||b.kind==='caption'))return
  const margins=new Set(page.lines?.filter(l=>l.y<page.height*.065||l.y>page.height*.94).map(l=>compact(l.text)))
  const out:Section[]=title<0?[]:[...doc.blocks.slice(0,first),{kind:'referenceTitle',text:rows[title]}]
  let prior:Section|undefined
  for(const [i,row] of entries.entries()){
    if(afterRefs.test(row)){
      flow(entries.slice(i),{title:'',author:'',info:[],blocks:out})
      break
    }
    if(i===0&&title<0&&/^\p{Lu}\.\s+.+\s+(?:and|&)\s+\p{Lu}\.\s+/u.test(row)&&
      (margins.has(compact(row))||/^[a-z]/.test(entries[i+1]||'')))continue
    if(margins.has(compact(row))&&
      (/^\d{1,4}$/.test(row)||/^\D{3,120}\s+\d+\s*\(\d{4}\)\s+\d+/.test(row)))continue
    if(!prior||refStart.test(row)){
      prior={kind:title<0&&!prior&&!refStart.test(row)?'continuation':'reference',text:row}
      out.push(prior)
    }else if('text' in prior)prior.text=joinReference(prior.text,row)
  }
  doc.blocks=out
}

export function readingDocument(page:Page,text:string,position:Position):DocumentText {
  const cleaned=paperContent(page,text)
  page=cleaned.page
  text=cleaned.text
  const doc=readBlocks(page,text,position)
  references(doc,page,text)
  if(page.number!==1){
    const edge=new Set(page.lines?.filter(l=>l.y<page.height*.075||l.y>page.height*.925).map(l=>compact(l.text)))
    const candidates=[...doc.info,...doc.blocks.flatMap(b=>b.kind==='body'&&edge.has(compact(b.text))?[b.text]:[])]
    const author=candidates.find(s=>/^\p{Lu}\.\s+[^()]{2,110}$/u.test(s.trim()))
    const journal=candidates.find(s=>/^.{3,160}?\s+\d+\s*\((?:19|20)\d{2}\)\s+\d+(?:[–-]\d+)?\s*$/.test(s.trim()))
    if(author&&journal){
      const number=candidates.find(s=>/^\d{1,4}$/.test(s.trim()))||''
      const matched=new Set([author,journal,number])
      const rest=doc.blocks.filter(b=>b.kind!=='body'||!matched.has(b.text))
      if(rest.length){
        doc.blocks=rest
        doc.info=doc.info.filter(s=>!matched.has(s))
        doc.running={author:author.replace(/(\p{L})\s*´/gu,'$1\u0301').replace(/(\p{L})\s+([\u0300-\u036f])/gu,'$1$2').normalize('NFC'),journal,page:number}
      }
    }
    return doc
  }
  // Some publishers set the journal name larger than the actual article title.
  // Recover the opening only when the publisher and article sections agree.
  const front=doc.blocks.slice(0,16).map(b=>'text' in b?b.text.trim():'')
  const home=front.findIndex(t=>/^(?:journal\s*homepage|학술지\s*홈페이지)\s*[:：]/i.test(t))
  const start=front.findIndex(t=>/^(?:contents lists available at|.*ScienceDirect에서)/i.test(t))
  const end=front.findIndex(t=>/^(?:논문\s*정보|article\s*info|키워드|주제어|keywords?|초록|abstract)\s*[:：]?$/i.test(t))
  if(!doc.title&&home>=1&&end>=home+3&&end<=home+9&&front.slice(0,end).every(Boolean)){
    const title=front[home+1],author=front[home+2]
    if(title.length>=6&&author.length<350&&!/https?:|www\./i.test(title+author)){
      if(home-1!==start)doc.journal=front[home-1]
      doc.info.push(...front.slice(0,home+1).filter((_,i)=>!doc.journal||i!==home-1))
      doc.title=title
      doc.author=author
      doc.affiliations=front.slice(home+3,end).flatMap(s=>/^a\s+/.test(s)?s.split(/\s+(?=[b-z]\s+[A-Z가-힣])/):[s])
      doc.blocks.splice(0,end)
      const last=doc.affiliations.at(-1)
      const attached=last?.match(/\s+(논문\s*정보|article\s*info)$/i)
      if(last&&attached){
        doc.affiliations[doc.affiliations.length-1]=last.slice(0,attached.index)
        doc.blocks.unshift({kind:'heading',text:attached[1]})
      }
    }
  }
  // Short keywords can be extracted as individual body boxes. Stop at the
  // first full sentence, heading, table or figure rather than swallowing prose.
  const index=doc.blocks.findIndex(b=>b.kind==='keywords')
  const keywords=doc.blocks[index]
  const label=doc.blocks[index-1]
  if(keywords?.kind==='keywords'&&label&&(label.kind==='heading'||label.kind==='body')&&
     /^(?:논문\s*정보|article\s*info)\s*[:：]?$/i.test(label.text.trim())){
    doc.blocks[index-1]={kind:'heading',text:/[가-힣]/.test(label.text+keywords.text)?'주제어':'Keywords'}
  }
  if(keywords?.kind==='keywords'&&/^(?:키워드|주제어|핵심어|key\s*words?|index terms)\s*[:：]?\s*$/i.test(keywords.text)){
    while(doc.blocks[index+1]?.kind==='body'){
      const term=doc.blocks[index+1]
      if(term.kind!=='body'||term.text.length>60||/[.!?。]$/.test(term.text)||abstractHeading.test(term.text)||introHeading.test(term.text))break
      keywords.text+='\n'+term.text
      doc.blocks.splice(index+1,1)
    }
  }
  return doc
}

function readBlocks(page:Page,text:string,position:Position):DocumentText {
  // OCR can flatten the title, byline and abstract into a single paragraph.
  // Only split when all three boundaries are explicit in the translated text.
  if(page.scanned && page.number===1){
    const label=/\s+(초록|국문초록|요약|abstract)[ \t]*(?:[:：]|\r?\n)\s*/i.exec(text.slice(0,600))
    if(label){
      const rows=text.slice(0,label.index).trim().split(/\r?\n/).map(s=>s.trim()).filter(Boolean)
      const front=rows.join(' ').replace(/\s+/g,' ')
      const byline=/^(.{6,250}?) ((?:[A-Z][A-Z.’'-]* ){1,5}[A-Z][A-Z’-]+) ((?:[A-Z][a-zA-Z’-]+ ){1,6}(?:University|College|Institute))$/u.exec(front)
      const separate=rows.length===3 && rows[0].length>=5 && rows[0].length<=250 &&
        /^(?:[가-힣]{2,5}(?:\s*[,·]\s*[가-힣]{2,5})*|[A-Z][\p{L}.’'-]+(?:\s+[\p{L}.’'-]+){1,5})$/u.test(rows[1]) &&
        /대학|연구원|연구소|\b(?:University|College|Institute)\b/i.test(rows[2])
      const body=text.slice(label.index+label[0].length)
      const fields=separate?rows:byline?.slice(1)
      if(fields && body.trim()){
        const doc=readBody(page,body,position)
        doc.title=fields[0]
        doc.author=fields[1]
        doc.affiliations=[fields[2]]
        doc.blocks.unshift({kind:'heading',text:label[1]})
        return doc
      }
    }
  }
  return readBody(page,text,position)
}

function readBody(page:Page,text:string,position:Position):DocumentText {
  // PDF extraction may append the running head and publisher strip after
  // the last caption. Remove aligned source/target pairs before table flow.
  const original=page.text.split(/\r?\n/),translated=text.split(/\r?\n/)
  const notice=/^\s*(?:\d{7}[\dx],\s*[\d, ]+)?downloaded from\s+https?:\/\/onlinelibrary\.wiley\.com\/.*(?:terms and conditions|Wiley Online Library)/i
  if(!page.scanned && original.length===translated.length && original.some(l=>notice.test(l)||l.includes('\t'))){
    const coords=columnPositions(page,original.map(cells),original)
    const omit=new Set<number>(),removed=new Set<Line>()
    original.forEach((line,i)=>{
      const pair=cells(line),p=coords[i]
      const head=pair.length===2 && pair.some(v=>/^\d{1,5}$/.test(v.trim())) &&
        pair.some(v=>/^[A-Z][A-Z .,:&’'–-]{5,}$/.test(v.trim()))
      const edge=p?.length===2 && (p[0].y<page.height*.1 || p[0].y>page.height*.91) &&
        p[1].end-p[0].x>page.width*.55
      if(!notice.test(line) && !(head && (edge || (i>0 && notice.test(original[i+1]??'')))))return
      omit.add(i)
      p?.forEach(c=>c.runs.forEach(r=>removed.add(r)))
    })
    if(omit.size && omit.size<original.length){
      const keep=(_:unknown,i:number)=>!omit.has(i)
      page={...page,text:original.filter(keep).join('\n'),lines:page.lines?.filter(l=>!removed.has(l))??[],
        originalRows:page.originalRows?.filter(keep)}
      text=translated.filter(keep).join('\n')
    }
  }
  text=keywordBreak(page.text,text)
  const lines=text.split(/\r?\n/)
  // Dissertation contents and lists of figures often use tabs or a long
  // series of individual dot glyphs. Keep the page number with its entry.
  const entry=/^(.+?)\s*(?:[.…·]\s*){4,}(\d{1,5}|[ivxlcdm]{1,10})\s*$/i
  const source=page.text.split(/\r?\n/)
  const entries=lines.map((line,i)=>{
    const m=entry.exec(line)
    if(m)return {text:words(m[1]).trim(),number:m[2]}
    const origin=source.length===lines.length && entry.exec(source[i])
    const target=origin && /^(.+?)\s+(\d{1,5}|[ivxlcdm]{1,10})\s*$/i.exec(line)
    if(target && target[2]===origin[2])return {text:words(target[1]).trim(),number:target[2]}
  })
  const count=entries.filter(Boolean).length
  if(count>=2 && count*3>=lines.length){
    const doc:DocumentText={title:'',author:'',info:[],blocks:[]}
    for(const [i,match] of entries.entries()){
      if(match)doc.blocks.push({kind:'contents',...match})
      else prose(doc.blocks,words(lines[i]))
    }
    return doc
  }
  const wrapped=wrappedTables(page,lines,source)
  if(wrapped.size){
    const doc:DocumentText={title:'',author:'',info:[],blocks:[]}
    let cursor=0
    for(const [i,table] of wrapped){
      flow(lines.slice(cursor,i),doc)
      doc.blocks.push({kind:'caption',text:words(lines.slice(i,table.start).join(' '))})
      doc.blocks.push({kind:'table',rows:table.rows})
      cursor=table.end
    }
    return flow(lines.slice(cursor),doc)
  }
  const rows=orderedColumns(page,lines)
  const ordered=rows?asPage(page,rows):page
  const values=rows?rows.map(r=>r.value):lines
  const tables=findTables(ordered,values)
  if(!tables.size && !page.scanned && page.lines?.length && page.lines.length<=1500)
    return positioned(ordered,rows?values.join('\n'):text,position)
  const doc:DocumentText={title:'',author:'',info:[],blocks:[]}
  if(!rows)return flow(lines,doc,tables)
  // A table separates column bands. Keep the surrounding hierarchy
  // without feeding its rows into paragraph alignment.
  let start=0
  const append=(end:number)=>{
    if(end<=start)return
    const part=asPage(page,rows.slice(start,end))
    const section=positioned(part,values.slice(start,end).join('\n'),position,start===0)
    if(!start){doc.title=section.title;doc.author=section.author}
    doc.info.push(...section.info)
    doc.blocks.push(...section.blocks)
  }
  for(const [i,table] of tables){
    append(i)
    doc.blocks.push({kind:'table',rows:table})
    start=i+table.length
  }
  append(rows.length)
  return doc
}

function positioned(page:Page,text:string,position:Position,firstPart=true):DocumentText {
  const doc:DocumentText={title:'',author:'',info:[],blocks:[]}
  const lines=text.split(/\r?\n/)
  // Without normalization, layout would turn each tab-delimited word into a
  // separate paragraph. Leave the PDF layout and cached text untouched.
  const boxes=position({...page,text:words(page.text)},words(text))
  const entries=boxes.map(b=>({b,value:(text===page.text?b.text:b.translation).trim()})).filter(e=>e.value)
  // Never silently lose a symbol, citation or unaligned provider paragraph.
  if(!entries.length || compact(entries.map(e=>e.value).join(''))!==compact(text))return flow(lines,doc)

  const body=entries.filter(e=>e.b.rows.length>1&&!e.b.rows[0].preserve&&!e.b.rows[0].bold)
    .sort((a,b)=>b.b.rows.length-a.b.rows.length)[0]?.b.size
    ?? entries.map(e=>e.b.size).sort((a,b)=>a-b)[Math.floor(entries.length/2)]
  const title=firstPart && page.number===1?entries.findIndex(({b})=>
    !b.rows[0].preserve && b.y<page.height*.55 && b.size>=body*1.4 && b.size>=14):-1
  // A publisher can draw the introduction, masthead and boxed abstract
  // in that order. Use the *source* headings and their vertical position,
  // carrying the matched translation with each box.
  const intro=entries.findIndex(({b})=>introHeading.test(b.text.trim()))
  const abstract=entries.findIndex(({b})=>abstractHeading.test(b.text.trim()))
  const titleEntry=entries[title]
  const masthead=new Set<typeof entries[number]>()
  if(intro>=0){
    const top=entries[intro].b.y
    const boxed=abstract>intro && entries[abstract].b.y+entries[abstract].b.height<top
    if(boxed){
      for(const e of entries.slice(intro+1,abstract)){
        if(e!==titleEntry && e.b.y+e.b.height<Math.min(page.height*.14,entries[abstract].b.y))masthead.add(e)
      }
    }
    const prefix=entries.filter(({b},i)=>i>intro && b.y+b.height<top &&
      (boxed?i>=abstract && b.y>=entries[abstract].b.y-b.size*.5:b.y>page.height*.06))
    if(boxed || prefix.some(({b})=>/^key ?words?\s*:/i.test(b.text))){
      const rest=entries.slice(intro).filter(e=>!prefix.includes(e))
      entries.splice(intro,entries.length-intro,...prefix,...rest)
    }
  }
  let byline=false
  const explicitBreaks=/\n\s*\n/.test(text)
  for(const [i,{b,value}] of entries.entries()){
    const first=b.rows[0]
    if(entries[i]===titleEntry){doc.title=value;byline=true;continue}
    if(masthead.has(entries[i])){doc.info.push(value);continue}
    if(titleEntry && byline && b.size>=titleEntry.b.size*.9 &&
       Math.abs(b.x-titleEntry.b.x)<b.size && b.y>titleEntry.b.y &&
       b.y<=titleEntry.b.y+titleEntry.b.height+b.size*1.4){
      doc.title+=' '+value
      continue
    }
    const marginal=(b.y<page.height*.065 || b.y>page.height*.93) && b.size<body*.93
    if(marginal || (i<title && (first.preserve || b.size<body*.85))){
      doc.info.push(value)
      continue
    }
    if(byline && first.preserve){
      if(!doc.author && b.size>=body*.8)doc.author=value
      else doc.info.push(value)
      continue
    }
    byline=false
    if(b.keyword || keywordLine.test(b.text.trim()) || /^(?:key ?words?|index\s*terms|주제어|핵심어|키워드)\s+/i.test(b.text.trim())){
      const previous=doc.blocks.at(-1)
      if(previous?.kind==='keywords')previous.text+='\n'+value
      else doc.blocks.push({kind:'keywords',text:value})
      continue
    }
    const section=first.bold && !first.tab && b.size>=body*.96 && b.rows.length<=3
    const previous=doc.blocks.at(-1)
    const prior=entries[i-1]?.b
    const index=doc.blocks.length
    prose(doc.blocks,value,section)
    const current=doc.blocks[index]
    // A change of PDF column can split a single Korean sentence.
    // Join only body runs, keeping their original coordinates for PDF view.
    if(previous?.kind==='body' && current?.kind==='body' && prior &&
      !first.preserve && !prior.rows[0].preserve && !first.tab && !prior.rows[0].tab &&
      Math.abs(prior.size-b.size)<body*.12 && previous.text.length>=12 &&
      /[가-힣]/.test(current.text) && /[가-힣][가-힣,]$/.test(previous.text) &&
      !/^(?:[•▪●◆*#-]|\[?\d+[.)\]]\s|\([가-힣\d]+\)|[가-힣][.)]\s)/.test(value) &&
      !explicitBreaks){
      previous.text+=' '+current.text
      doc.blocks.splice(index,1)
    }
  }
  // If a page only has marginalia, keep it directly readable.
  if(!doc.title && !doc.blocks.length)return flow(lines,{...doc,info:[]})
  return doc
}

export function appendContinuation(previous:DocumentText,current:DocumentText){
  const last=previous.blocks.at(-1),first=current.blocks[0]
  if(last?.kind==='reference'&&first?.kind==='continuation'){
    last.text=joinReference(last.text,first.text)
    current.blocks.shift()
  }
}

export function numericColumns(rows:string[][]){
  const width=Math.max(0,...rows.map(row=>row.length))
  return Array.from({length:width},(_,i)=>{
    const values=rows.slice(1).map(row=>row[i]?.trim()).filter(v=>v&&!/^(?:[-–—]|N\/A)$/i.test(v))
    return values.length>0 && values.every(v=>/^[<>≤≥≈]?\s*[+−-]?(?:\d[\d,]*\.?\d*|\.\d+)%?\*{0,3}$/.test(v))
  })
}

export function markdownPage(n:number,content:string){
  return content.trimEnd()+'\n\n*— '+n+'쪽 —*'
}

export function exportReading(doc:DocumentText,markdown:boolean,figures?:Map<number,string>){
  const literal=(s:string)=>s.replace(/[\\*]/g,'\\$&')
  const author=markdown&&doc.author?'**'+literal(doc.author)+'**':doc.author
  const affiliations=(doc.affiliations||[]).map(s=>markdown?'*'+literal(s)+'*':s)
  const parts=[doc.title && (markdown?'# ':'')+doc.title,author,...affiliations,doc.journal,...doc.info]
  for(const [index,block] of doc.blocks.entries()){
    const ref=markdown&&figures?.get(index)
    if(ref && block.kind==='caption'){
      const alt=block.text.replace(/[\\[\]]/g,'\\$&').replace(/\s+/g,' ')
      parts.push('!['+alt+']['+ref+']',block.text.replace(/^((?:fig(?:ure)?\.?|그림)\s*S?\d+[a-z]?[.:：]?)/i,'**$1**'))
      continue
    }
    if(block.kind==='table'){
      const rows=block.rows.map(row=>row.join('\t')).join('\n')
      if(!markdown){parts.push(rows);continue}
      const numeric=numericColumns(block.rows)
      const width=numeric.length
      const render=(row:string[])=>'| '+Array.from({length:width},(_,i)=>
        (row[i]??'').replace(/[\\|]/g,'\\$&').replace(/\r?\n/g,'<br>')).join(' | ')+' |'
      parts.push([render(block.rows[0]),render(numeric.map(right=>right?'---:':'---')),...block.rows.slice(1).map(render)].join('\n'))
    }else if(markdown&&block.kind==='caption'&&tableLabel.test(block.text)){
      parts.push('**'+block.text+'**')
    }else if(markdown&&(block.kind==='reference'||block.kind==='continuation')){
      const [before,journal,after]=journalParts(block.text)
      parts.push(journal?before+'*'+journal+'*'+after:before)
    }else if(markdown&&block.kind==='referenceTitle')parts.push('## '+block.text)
    else if(block.kind==='keywords'&&parts.at(-1)?.match(/^(?:#{2,4} )?(?:주제어|Keywords)$/)){
      const terms=block.text.replace(/^(?:키워드|핵심어|주제어|key\s*words?|index\s*terms)\s*[:：]?\s*/i,'')
      parts.push(markdown?terms.split('\n').join(' · '):terms)
    }else if(markdown&&block.kind==='keywords'&&block.text.includes('\n')){
      const [label,...terms]=block.text.split('\n')
      parts.push('**'+label+'** '+terms.join(' · '))
    }else if(block.kind==='contents')parts.push(block.text+'\t'+block.number)
    else parts.push((markdown && block.kind==='heading'?'#'.repeat(Number(headingTag(block.text)[1]))+' ':'')+block.text)
  }
  return parts.filter(Boolean).join('\n\n')
}

const introHeading=/^(?:1[.)]?\s*)?(?:introduction|서론|들어가며)\s*[:：]?$/i
const abstractHeading=/^(?:abstract|초록|국문초록|요약|résumé|resumen|resumo)(?:\s*[:：.]?\s*$|\s*[:：]\s+)/i
