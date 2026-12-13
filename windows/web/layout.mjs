import {section} from './sections.mjs'
// Styles use bit 0 for bold and bit 1 for italic. Offsets refer to plain text.
function joinText(a,b,separator){
 const offset=a.text.length+separator.length
 for(const run of b.runs){
  if(a.runs.at(-1).style!==run.style)a.runs.push({...run,start:offset+run.start})
 }
 a.text+=separator+b.text
}

// Detect aligned gaps in visual row order even when PDF operators run down columns.
function markCells(pieces,width){
 const sorted=[...pieces].sort((a,b)=>a.y-b.y)
 const gaps=[]
 for(let i=0;i<sorted.length;){
  const first=sorted[i++],row=[first]
  while(i<sorted.length&&sorted[i].y-first.y<first.h*.35)row.push(sorted[i++])
  row.sort((a,b)=>a.x-b.x)
  for(let j=1;j<row.length;j++){
   const a=row[j-1],b=row[j]
   if(b.x-a.x-a.w<.38*b.h||Math.max(a.w,b.w)>width*.28)continue
   for(const other of gaps.slice(-32)){
    const dy=Math.abs(other.b.y-b.y)
    const aligned=Math.min(Math.abs(other.b.x-b.x),Math.abs(other.b.x+other.b.w-b.x-b.w))
    if(dy<.7*b.h||dy>3*b.h||aligned>.45*b.h)continue
    a.cell=b.cell=other.a.cell=other.b.cell=true
   }
   gaps.push({a,b})
  }
 }
}
export function pdfLines(page,items){
 const view=page.getViewport({scale:1}),pieces=[]
 for(const item of items){
  if(!item.str?.trim())continue
  const [x,y]=view.convertToViewportPoint(item.transform[4],item.transform[5])
  const h=Math.abs(item.height*view.scale),w=Math.abs(item.width*view.scale)
  if(!w||!h)continue
  const f=page.commonObjs?.has(item.fontName)?page.commonObjs.get(item.fontName):null
  const name=f?.name||''
  const style=(f?.bold||f?.black||/bold|black|heavy|[-,]Bd(?:It)?$/i.test(name)?1:0)|
   (f?.italic||/italic|oblique|slanted|[-,]It$|BdIt$/i.test(name)?2:0)
  pieces.push({text:item.str.trim(),x,y,w,h,leading:/^\s/.test(item.str),trailing:/\s$/.test(item.str),runs:[{start:0,style}]})
 }
 const lines=[]
 markCells(pieces,view.width)
 for(const piece of pieces){
  const prev=lines.at(-1),gap=prev?piece.x-prev.x-prev.w:0
  if(prev&&Math.abs(piece.y-prev.y)<piece.h*.35&&piece.x>=prev.x&&gap<piece.h*((prev.cell||piece.cell) ? .38 : 1.25)){
   joinText(prev,piece,gap<.1*piece.h&&!prev.trailing&&!piece.leading?'':' ')
   prev.trailing=piece.trailing
   prev.cell||=piece.cell
   prev.w=Math.max(prev.w,piece.x+piece.w-prev.x)
   prev.h=Math.max(piece.h,prev.h)
  }else lines.push(piece)
 }
 return blocks(lines.map(l=>({...l,y:l.y-.86*l.h})),view.width,view.height)
}

const caption=/^(?:(?:fig(?:ure)?|table|scheme|chart|graph|plate)\.?|그림|표|도표)\s*(?:[A-Z]?\d|[IVX]+\b)/i
export function blocks(lines,width,height){
 const result=[]
 if(lines.some(l=>l.scan))markCells(lines,width)
 for(const l of lines){
  if(!l.text?.trim()||!(l.w>0&&l.h>0))continue
  const p=result.at(-1),gap=p?l.y-p.y-p.h:0
  const line={...l,runs:l.runs||[{start:0,style:0}]}
  const heading=p&&p.runs.length===1&&p.runs[0].style!==line.runs[0].style&&p.w<l.w*.8
  const listItem=p&&p.w<width*.21&&l.w<width*.21&&Math.abs(p.x-l.x)<l.h*.3&&gap>0
  if(p&&!listItem&&!p.cell&&!l.cell&&!heading&&!section(p.text)&&!section(l.text)&&!caption.test(l.text)&&Math.abs(p.x-l.x)<l.h*1.3&&gap>=-l.h*.2&&gap<l.h*.75&&Math.abs(l.h-p.font)<l.h*.22){
   const hyphen=p.text.endsWith('-')
   if(hyphen){
    p.text=p.text.slice(0,-1)
    if(p.runs.length>1&&p.runs.at(-1).start===p.text.length)p.runs.pop()
   }
   joinText(p,line,hyphen?'':' ')
   p.w=Math.max(p.x+p.w,l.x+l.w)-Math.min(p.x,l.x)
   p.x=Math.min(p.x,l.x)
   p.h=l.y+l.h-p.y
   p.rows++
   if(l.scan)p.masks.push([l.x/width,l.y/height,l.w/width,l.h/height])
  }else result.push({...line,font:l.h,rows:1,...(l.scan?{masks:[[l.x/width,l.y/height,l.w/width,l.h/height]]}:{})})
 }
 return result.map(b=>({text:b.text,x:b.x/width,y:b.y/height,w:b.w/width,h:b.h/height,font:b.font/height,scan:!!b.scan,rows:b.rows,runs:b.runs,
  ...(b.cell||section(b.text)||caption.test(b.text)?{separate:true}:{}),...(b.scan?{masks:b.masks}:{})}))
}

function marked(b){
 if(!b.runs||b.runs.length<2||/\[\[nh[0-3]\]\]/.test(b.text))return b.text
 return b.runs.map(({style,start},i)=>'[[nh'+style+']]'+b.text.slice(start,b.runs[i+1]?.start)).join('')
}
function translatedBlock(b,value){
 if(marked(b)===b.text){
  const text=/\[\[nh[0-3]\]\]/.test(b.text)?value.trim():value.replace(/\[\[nh[0-3]\]\]/g,'').trim()
  if(!text)throw Error('번역문이 비어 있습니다.')
  return {...b,text}
 }
 const parts=value.trim().split(/\[\[nh([0-3])\]\]/)
 let text=parts[0]
 const runs=[]
 for(let i=1;i<parts.length;i+=2){
  runs.push({start:text.length,style:Number(parts[i])})
  text+=parts[i+1]
 }
 if(!text.trim())throw Error('번역문이 비어 있습니다.')
 if(runs.length!==b.runs.length||!validFormatting({text,runs}))return {...b,text:text.trim(),runs:[{start:0,style:0}]}
 return {...b,text,runs}
}
export async function translateBlocks(source,send){
 const out=[]
 for(let i=0;i<source.length;){
  let size=0
  const batch=[]
  while(i<source.length&&batch.length<80){
   const length=marked(source[i]).length
   if(size+length>5500)break
   batch.push(source[i++]);size+=length
  }
  if(!batch.length){
   const b=source[i++],chars=Array.from(b.text),parts=[]
   for(let j=0;j<chars.length;j+=5500)parts.push(await send(chars.slice(j,j+5500).join('')))
   out.push({...b,text:parts.join(' '),runs:b.runs?.length>1?[{start:0,style:0}]:b.runs})
   continue
  }
  const raw=await send('NARANHI_BLOCKS\n'+JSON.stringify(batch.map(marked)))
  let values
  try{values=JSON.parse(raw.trim().replace(/^\x60{3}json\s*/i,'').replace(/^\x60{3}\s*|\s*\x60{3}$/g,''))}catch{}
  if(!Array.isArray(values)||values.length!==batch.length||values.some(t=>typeof t!=='string'||!t.trim())){
   throw Error('번역문과 원문 단락 수가 맞지 않습니다. 계속을 눌러 다시 시도하세요.')
  }
  batch.forEach((b,j)=>out.push(translatedBlock(b,values[j])))
 }
 return out
}

function validFormatting(b){
 if(b.runs!==undefined&&(!Array.isArray(b.runs)||!b.runs.length||!b.runs.every((r,i)=>
  Number.isInteger(r.start)&&(i?r.start>b.runs[i-1].start:r.start===0)&&r.start<b.text.length&&
  Number.isInteger(r.style)&&r.style>=0&&r.style<=3)))return false
 return b.masks===undefined||Array.isArray(b.masks)&&b.masks.every(m=>Array.isArray(m)&&m.length===4&&m.every(n=>Number.isFinite(n)&&n>=0&&n<=2))
}

export function decodeLayout(value,text){
 try{
  const a=JSON.parse(value)
  if(!a.length&&Array.isArray(a)&&text==='인식된 글자가 없습니다.')return a
  if(a.length<=10000&&a.every(b=>typeof b.text==='string'&&[b.x,b.y,b.w,b.h,b.font].every(n=>Number.isFinite(n)&&Math.abs(n)<=2)&&b.w>0&&b.h>0&&b.font>0&&validFormatting(b))&&a.map(b=>b.text).join('\n\n')===text)return a
 }catch{}
 return null
}

const defaultFont='"휴먼명조","HumanMyeongjo","HUMyeongjo","HYMyeongJo-Extra","바탕","Batang",serif'

function face(style,size,font){
 return (style&2?'italic ':'')+(style&1?'bold ':'')+size+'px '+font
}

// Break Korean prose at syllable boundaries while keeping a Latin name,
// a decimal number and closing punctuation together.
function flowTokens(value){
 return value.match(/\s+|[([{‘“「『〈《]*(?:[가-힣一-龥ぁ-ヿ]|[^\s가-힣一-龥ぁ-ヿ]+)[.,!?;:…%’”。，、！？)\]}」』〉》]*/gu)||[]
}
function wrap(ctx,b,width,size,font){
 const runs=b.runs||[{start:0,style:0}]
 const lines=[]
 let line=[],used=b.indent?width*b.indent/b.w:0,space=''
 function flush(){
  if(line.length)lines.push(line)
  line=[];used=0;space=''
 }
 for(const [i,{style,start}] of runs.entries()){
  ctx.font=face(style,size,font)
  function append(text){
   const last=line.at(-1)
   const same=last?.style===style
   const value=same?last.text+text:text
   const w=ctx.measureText(value).width
   const x=same?last.x:used
   if(x+w>width&&(line.length||text.length>1))return false
   const part={style,text:value,x,w}
   if(same)line[line.length-1]=part
   else line.push(part)
   used=x+w
   return true
  }
  const value=b.text.slice(start,runs[i+1]?.start)
  for(const token of flowTokens(value)){
   if(!token.trim()){
    if(/\n[ \t\r]*\n/.test(token))flush()
    else space=line.length?' ':''
    continue
   }
   if(!append(space+token)){
    flush()
    if(!append(token))for(const c of token){
     if(!append(c)){flush();append(c)}
    }
   }
   space=''
  }
 }
 flush()
 return lines
}

export function fitText(ctx,b,w,h,original,font=defaultFont){
 // A short single line may grow only if its painted glyphs still fit the box.
 let low=0,high=Math.min(original*1.18,h*1.1),best
 for(let step=0;step<10;step++){
  const size=step===0?Math.min(original,high):(low+high)/2
  const lines=wrap(ctx,b,w,size,font)
  let fits=(lines.length*1.12-.12)*size<=h
  if(lines.length===1&&size>h){
   fits=lines[0].every(p=>{
    ctx.font=face(p.style,size,font)
    const m=ctx.measureText(p.text)
    return Math.max(m.actualBoundingBoxAscent,m.actualBoundingBoxDescent)<=h/2
   })
  }
  if(fits&&lines.every(l=>l.at(-1).x+l.at(-1).w<=w)){
   best={size,lines}
   low=size
   const last=lines.at(-1)?.at(-1)
   if(!step&&last&&lines.length>=(b.rows||1)&&last.x+last.w>w*.85)break
  }else high=size
  if(high-low<.02)break
 }
 return best||{size:high,lines:wrap(ctx,b,w,high,font)}
}

// Use identical measurements for selectable text and PDF output.
export function compose(canvas,boxes,host,font=defaultFont,positions){
 const {width:W,height:H}=canvas,ctx=canvas.getContext('2d')
 ctx.fillStyle='white'
 for(const b of boxes)if(b.scan&&!b.keep){
  for(const [x,y,w,h] of b.masks||[[b.x,b.y,b.w,b.h]]){
   if(b.diagram){
    // Median edge colour avoids sampling a dark letter or a connector.
    const pixels=[]
    for(const edge of [x*W-2,(x+w)*W+2])for(const f of [.1,.5,.9]){
     pixels.push(ctx.getImageData(Math.max(0,Math.min(W-1,edge)),H*(y+h*f),1,1).data)
    }
    const rgb=[0,1,2].map(k=>pixels.map(p=>p[k]).sort((a,b)=>a-b)[3])
    ctx.fillStyle='rgb('+rgb.join(',')+')'
   }else ctx.fillStyle='white'
   const pad=b.diagram?2:1
   ctx.fillRect(x*W-pad,y*H-pad,w*W+2*pad,h*H+2*pad)
  }
 }
 ctx.fillStyle='#182421';ctx.textBaseline='middle'
 for(const b of boxes){
  const w=b.w*W,h=b.h*H
  const {size,lines}=fitText(ctx,b,w,h,b.font*H,font)
  const step=lines.length>1?Math.min(size*1.22,(h-size)/(lines.length-1)):0
  lines.forEach((line,i)=>{
   const y=b.y*H+(lines.length===1&&h<=b.font*H*1.1?h/2:size*.5+i*step)
   for(const part of line){
    const x=b.x*W+part.x+(b.diagram?(w-line.at(-1).x-line.at(-1).w)/2:0)
    positions?.push({text:part.text,x:x/W,y:(y-size/2)/H,width:part.w/W,height:size/H})
    ctx.font=face(part.style,size,font)
    if(!host&&!b.keep)ctx.fillText(part.text,x,y,w-part.x)
    if(!host)continue
    const span=document.createElement('span')
    span.textContent=part.text
    span.dataset.lineWidth=String(Math.min(part.w,w-part.x)/W)
    if(b.keep)span.className="originalGlyphs"
    Object.assign(span.style,{left:x/W*100+'%',top:(y-size*.5)/H*100+'%',fontSize:size/W*400+'cqw',fontFamily:font,fontWeight:part.style&1?'bold':'normal',fontStyle:part.style&2?'italic':'normal'})
    host.append(span)
   }
  })
 }
}
