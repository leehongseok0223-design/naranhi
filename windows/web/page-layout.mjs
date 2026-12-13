// All geometry is in upright, cropped PDF points. The app uses the same
// layout for the translation request, the reading pane and the saved PDF.
export const imageNotice='텍스트를 추출할 수 없는 이미지 페이지입니다.'
const fontFamily='"Malgun Gothic","Apple SD Gothic Neo","Yu Gothic","Microsoft YaHei",sans-serif'
const font=(size,bold)=>(bold?'600 ':'400 ')+size+'px '+fontFamily
const clamp=(v,min,max)=>Math.max(min,Math.min(max,v))
const clean=s=>s.replace(/\s+/gu,' ').trim()
const letters=/\p{L}{2}/u
const references=/^(references|bibliography|참고\s*문헌)\s*$/im

function glyph(item,viewport,styles){
 if(!item.str?.trim()||!item.transform)return
 const [a,b,c,d,x,y]=item.transform
 const [left,base]=viewport.convertToViewportPoint(x,y)
 const [dx,dy]=viewport.convertToViewportPoint(x+a,y+b)
 const size=Math.hypot(c,d)*viewport.scale
 const width=Math.abs(item.width)*viewport.scale
 if(![left,base,size,width,dx,dy].every(Number.isFinite)||!size||!width)return
 const style=styles?.[item.fontName]
 const ascent=clamp(style?.ascent||.8,.68,1.02)
 return {x:left,y:base-size*ascent,width,height:size,base,text:clean(item.str),
  angled:dx<=left||Math.abs(dy-base)>size*.08||style?.vertical||item.dir==='rtl',
  bold:/bold|black|heavy/i.test(item.fontName+' '+style?.fontFamily)}
}
const right=r=>r.x+r.width
const bottom=r=>r.y+r.height

// A PDF may emit all labels first, then all values. Inspect a position-sorted
// copy for cell boundaries and keep the original reading order for translation.
function markCells(parts){
 const bands=[]
 for(const part of parts.filter(p=>!p.angled).sort((a,b)=>a.base-b.base)){
  const band=bands.at(-1)
  if(band&&part.base-band[0].base<.22*Math.max(part.height,band[0].height))band.push(part)
  else bands.push([part])
 }
 const numeric=p=>/\p{N}/u.test(p.text)&&!letters.test(p.text)
 function separate(a,b){
  a.cell=b.cell=true
  b.startsCell=true
 }
 let previous=[]
 for(const band of bands){
  band.sort((a,b)=>a.x-b.x)
  const gaps=[]
  for(let i=1;i<band.length;i++){
   const a=band[i-1],b=band[i],em=Math.max(a.height,b.height)
   const gap=b.x-right(a)
   if(gap<.5*em)continue
   if(numeric(a)||numeric(b))separate(a,b)
   // Repeated narrow gutters also distinguish adjacent text cells. Leave
   // ordinary word spacing and wide, independent prose columns alone.
   if(gap>1.5*em)continue
   const above=previous.find(([l,r])=>b.base-r.base<2*em&&
    Math.abs(a.x-l.x)<.3*em&&Math.abs(b.x-r.x)<.3*em)
   if(above){separate(...above);separate(a,b)}
   gaps.push([a,b])
  }
  previous=gaps
 }
}
function mergeLine(a,b){
 const gap=b.x-right(a)
 a.text+=(gap>Math.min(a.height,b.height)*.1?' ':'')+b.text
 a.width=Math.max(right(a),right(b))-a.x
 const end=Math.max(bottom(a),bottom(b))
 a.y=Math.min(a.y,b.y)
 a.height=end-a.y
 a.bold||=b.bold
 if(b.cell)a.cell=true
}
function collectRows(parts){
 markCells(parts)
 const rows=[]
 for(const part of parts){
  const prev=rows.at(-1)
  const em=prev?Math.max(prev.height,part.height):0
  if(prev&&!prev.angled&&!part.angled&&!part.startsCell&&Math.abs(prev.base-part.base)<.22*em&&
     part.x-right(prev)>-.18*em&&part.x-right(prev)<1.15*em)mergeLine(prev,part)
  else rows.push({...part})
 }
 return rows
}
function protectedRow(row,page){
 const {text,x,y,height:h}=row
 return row.angled||h<5||x<0||y<0||right(row)>page.width+.5||bottom(row)>page.height+.5||
  !letters.test(text)||/^(?:https?:|www\.|doi\s*:|10\.\d{4,9}\/|©)/i.test(text)||
  (/[∫∑√∏≈≤≥]|\s[=±]\s/.test(text)&&text.replace(/[^\p{L}]/gu,'').length<12)||
  (text.length<55&&/\d/.test(text)&&text.replace(/[^\d]/g,'').length>text.length*.24)
}
function canJoin(a,b){
 if(a.cell||b.cell)return false
 const em=Math.max(a.height,b.height)
 return b.base-a.base>em*.76&&b.base-a.base<em*1.73&&
  Math.abs(b.height-a.height)<em*.13&&Math.abs(a.x-b.x)<em*1.8&&
  !(b.x-a.x>em*.7&&/[.!?。]$/.test(a.text))&&
  a.width>em*6&&(!/[.!?。:]$/.test(a.text)||b.width<a.width*1.18)
}

export function pageLayout(content,view){
 const {width,height}=view
 const rows=collectRows(content.items.map(item=>glyph(item,view,content.styles)).filter(Boolean))
 const source=content.items.filter(i=>i.str!=null).map(i=>i.str+(i.hasEOL?'\n':' ')).join('').trim()
 const keep=references.test(source.slice(0,150))
 const groups=[]
 // A shared baseline may contain cells from a table or two independent columns.
 // Only merge adjacent lines with compatible type and left margins.
 for(const row of rows){
  if(protectedRow(row,view))continue
  let group
  for(let i=groups.length-1;i>=Math.max(0,groups.length-6);i--){
   if(canJoin(groups[i].at(-1),row)){group=groups[i];break}
  }
  if(group)group.push(row)
  else groups.push([row])
 }
 const blocks=groups.map(group=>{
  const x=Math.min(...group.map(r=>r.x)),y=group[0].y
  const size=group[0].height
  const text=group.map(r=>r.text).join('\n').replace(/(\p{L})-\n(?=\p{Ll})/gu,'$1').replaceAll('\n',' ')
  return {x,y,width:Math.max(...group.map(right))-x,height:bottom(group.at(-1))-y,
   size,bold:group[0].bold||size>=15,text,rows:group}
 })
 const paragraphs=blocks.map(b=>b.text)
 return {width,height,rows,blocks,source,keep,paragraphs:paragraphs.length?paragraphs:[source]}
}

export async function readLayout(page){
 const viewport=page.getViewport({scale:1})
 const content=await page.getTextContent()
 return pageLayout(content,viewport)
}

// Batch whole text boxes when possible and never split a UTF-16 surrogate pair.
export function translationChunks(paragraphs,limit=6000){
 const chunks=[]
 let batch='',length=0
 function flush(){if(batch)chunks.push(batch);batch='';length=0}
 for(const text of paragraphs){
  const chars=Array.from(text)
  if(length+2+chars.length>limit)flush()
  if(chars.length>limit){
   for(let i=0;i<chars.length;i+=limit)chunks.push(chars.slice(i,i+limit).join(''))
  }else{
   if(batch){batch+='\n\n';length+=2}
   batch+=text;length+=chars.length
  }
 }
 flush()
 return chunks
}

function fragments(text,count){
 if(count===1)return [clean(text)]
 const groups=text.trim().split(/\r?\n\s*\r?\n/).map(clean).filter(Boolean)
 if(groups.length===count)return groups
 const rows=text.split(/\r?\n/).map(clean).filter(Boolean)
 return rows.length===count?rows:null
}

function wrap(context,text,width,maxLines){
 const out=[]
 let current=''
 function line(){
  if(current)out.push(current)
  current=''
  return out.length<=maxLines
 }
 const measure=s=>context.measureText(s).width
 for(const word of text.split(/\s+/u)){
  const combined=current?current+' '+word:word
  if(measure(combined)<=width){current=combined;continue}
  if(!line())return
  if(measure(word)<=width){current=word;continue}
  for(const ch of word){
   if(measure(current+ch)>width&&!line())return
   current+=ch
  }
 }
 return line()?out:null
}

function fit(context,box,text){
 const minimum=Math.max(5.5,box.size*.63)
 for(let size=box.size;size>=minimum;size-=.35){
  const leading=size*1.14
  context.font=font(size,box.bold)
  const maxLines=1+Math.floor((box.height-size+.01)/leading)
  const strings=wrap(context,text,box.width,maxLines)
  if(!strings?.length)continue
  const top=box.y+(box.height-size-(strings.length-1)*leading)/2
  const lines=strings.map((str,i)=>({text:str,x:box.x,y:top+i*leading,
   width:context.measureText(str).width,height:size,bold:box.bold}))
  if(lines.every(l=>l.width<=box.width+.01))return lines
 }
}

// Render the background without text operators. Copy only the bounds of
// translated lines from this second rendering so table shading, rules,
// illustrations and the untouched text outside those lines remain intact.
async function background(page,canvas,scale,signal){
 const {OPS}=await import('./pdf.min.mjs')
 const omit=new Set([OPS.showText,OPS.showSpacedText,OPS.nextLineShowText,OPS.nextLineSetSpacingShowText])
 const list=await page.getOperatorList()
 signal?.throwIfAborted()
 const art=document.createElement('canvas')
 art.width=canvas.width;art.height=canvas.height
 await paintPage(page,art.getContext('2d',{alpha:false,willReadFrequently:true}),scale,signal,
   index=>!omit.has(list.fnArray[index]))
 return art
}

async function paintPage(page,canvasContext,scale,signal,operationsFilter=null){
 signal?.throwIfAborted()
 const render=page.render({canvasContext,viewport:page.getViewport({scale}),operationsFilter})
 const cancel=()=>render.cancel()
 signal?.addEventListener('abort',cancel,{once:true})
 try{await render.promise}finally{signal?.removeEventListener('abort',cancel)}
 signal?.throwIfAborted()
}

function pixels(box,scale,margin=0){
 const x=Math.floor((box.x-margin)*scale),y=Math.floor((box.y-margin)*scale)
 return {x,y,width:Math.ceil((right(box)+margin)*scale)-x,
  height:Math.ceil((bottom(box)+margin)*scale)-y}
}

// Check every pixel for thin rules as well as printed glyphs in a scan.
// Compare with the local background so a uniform light cell fill is safe.
function clearArea(ctx,box,scale){
 const {x,y,width:w,height:h}=pixels(box,scale)
 if(w<=0||h<=0)return false
 const {data}=ctx.getImageData(x,y,w,h)
 let light=0,dark=0
 for(let i=0;i<data.length;i+=4)light=Math.max(light,data[i]+data[i+1]+data[i+2])
 const columns=new Uint16Array(w)
 for(let row=0,i=0;row<h;row++){
  let across=0
  for(let col=0;col<w;col++,i+=4){
   const tone=data[i]+data[i+1]+data[i+2]
   if(tone<590)dark++
   if(dark>w*h*.012)return false
   if(tone>light-45)continue
   across++
   columns[col]++
   if(across>=w*.75||columns[col]>=h*.75)return false
  }
 }
 return true
}
function localPlan(ctx,layout,text,scale){
 const translations=fragments(text,layout.blocks.length)
 if(!translations||layout.blocks.length>600)return
 const lines=[],erase=[],used=new Set()
 for(const [i,block] of layout.blocks.entries()){
  if(translations[i]===block.text)continue
  const fitted=fit(ctx,block,translations[i])
  if(!fitted)return
  for(const row of block.rows){
   used.add(row)
   erase.push(pixels(row,scale,Math.max(1,row.height*.09)))
  }
  lines.push(...fitted)
 }
 if(!lines.length||lines.length>1500)return
 for(let i=0;i<lines.length;i++){
  const a=lines[i]
  for(let j=0;j<i;j++){
   const b=lines[j]
   if(Math.min(right(a),right(b))-Math.max(a.x,b.x)>1&&
      Math.min(bottom(a),bottom(b))-Math.max(a.y,b.y)>1)return
  }
 }
 const retained=layout.rows.filter(row=>!used.has(row))
 // A short translation can leave a footnote untouched while erasing it in
 // the much wider original row. Check the exact, rounded copy rectangles too.
 const touched=erase.concat(lines.map(line=>pixels(line,scale)))
 for(const row of retained){
  const keep=pixels(row,scale)
  for(const area of touched){
   if(area.x<right(keep)&&right(area)>keep.x&&area.y<bottom(keep)&&bottom(area)>keep.y)return
  }
 }
 return {lines,retained,erase}
}

function drawText(ctx,line){
 ctx.fillStyle=line.color||'#182629'
 ctx.font=font(line.height,line.bold)
 ctx.textBaseline='alphabetic'
 ctx.fillText(line.text,line.x,line.y+line.height*.83,line.width)
}

// Older page-only translations have no reliable paragraph mapping. Keep a
// full-size, untouched original below a reflowed translation on the same page.
function combinedPlan(ctx,layout,text,n){
 const margin=layout.width*.075,width=layout.width-2*margin
 const lines=[]
 const size=clamp(layout.width/51,7,14)
 const add=(text,y,height,bold=false,color)=>{
  ctx.font=font(height,bold)
  lines.push({text,x:margin,y,height,width:Math.min(width,ctx.measureText(text).width),bold,color})
 }
 let y=margin*.8
 add('번역문   /   '+n+'쪽',y,size*1.08,true,'#11685c')
 y+=size*2.3
 ctx.font=font(size,false)
 for(const para of text.split(/\r?\n+/u)){
  if(!para.trim())continue
  const rows=wrap(ctx,clean(para),width,5000)
  if(!rows)throw Error('한 쪽의 번역이 너무 길어 PDF로 만들 수 없습니다.')
  for(const row of rows){add(row,y,size);y+=size*1.5}
  y+=size*.48
 }
 return {lines,offset:y+margin*.68}
}
function canvasFor(width,height,scale){
 const canvas=document.createElement('canvas')
 canvas.width=Math.ceil(width*scale);canvas.height=Math.ceil(height*scale)
 if(canvas.width>10000||canvas.height>14000||canvas.width*canvas.height>18000000)
  throw Error('페이지가 너무 커서 번역 PDF를 만들 수 없습니다.')
 return canvas
}

export async function renderTranslation(page,layout,text,signal){
 const {width,height,source,keep,rows}=layout
 if(width<=0||height<=0||!Number.isFinite(width+height))throw Error('PDF 쪽 크기가 올바르지 않습니다.')
 const scale=Math.min(2.4,2600/Math.max(width,height))
 const canvas=canvasFor(width,height,scale)
 const ctx=canvas.getContext('2d',{alpha:false,willReadFrequently:true})
 await paintPage(page,ctx,scale,signal)
 if(!text||text===imageNotice||text===source||(keep&&clean(text)===clean(source)))
  return {canvas,width,height,lines:rows,kind:'source'}
 const plan=localPlan(ctx,layout,text,scale)
 let art
 if(plan){
  // Some unusual operator lists cannot be replayed without text. Use the
  // intact source with a separate translation in that case.
  try{art=await background(page,canvas,scale,signal)}
  catch{signal?.throwIfAborted()}
 }
 if(art){
  const noText=art.getContext('2d')
  const clear=plan.lines.every(line=>clearArea(noText,line,scale))
  if(clear){
   for(const {x,y,width:w,height:h} of plan.erase){
    ctx.drawImage(art,x,y,w,h,x,y,w,h)
   }
   ctx.save();ctx.scale(scale,scale)
   for(const line of plan.lines)drawText(ctx,line)
   ctx.restore()
  }
  art.width=art.height=0
  if(clear)return {canvas,width,height,lines:plan.lines.concat(plan.retained),kind:'layout'}
 }
 const {lines,offset}=combinedPlan(ctx,layout,text,page.pageNumber)
 const total=offset+height
 const ratio=Math.min(scale,12000/total,Math.sqrt(16000000/(width*total)))
 if(ratio<.5||total>14400)throw Error('이 쪽의 번역이 너무 깁니다. 텍스트로 저장해 주세요.')
 const output=canvasFor(width,total,ratio)
 const paint=output.getContext('2d',{alpha:false})
 paint.scale(ratio,ratio)
 paint.fillStyle='white';paint.fillRect(0,0,width+1,total+1)
 for(const line of lines)drawText(paint,line)
 paint.drawImage(canvas,0,offset,width,height)
 paint.fillStyle='#b9cfca';paint.fillRect(0,offset-1,width,1)
 canvas.width=canvas.height=0
 return {canvas:output,width,height:total,lines:lines.concat(rows.map(r=>({...r,y:r.y+offset}))),kind:'combined'}
}
