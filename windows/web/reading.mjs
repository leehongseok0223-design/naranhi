export const figureTitle=/^(?:그림|도표|fig(?:ure)?\.?|chart|그래프)\s*\d+/i
const tableTitle=/^(?:표|table)\s*\d+/i
const heading=/^\d+(?:\s*\.\s*\d+)*\s*\.?\s+[가-힣A-Za-z]/

// Use PDF image placement matrices, including nested form XObjects.
export async function images(page,ops){
 const {fnArray,argsArray}=await page.getOperatorList()
 const view=page.getViewport({scale:1}),stack=[],regions=[]
 let m=new DOMMatrix(view.transform)
 fnArray.forEach((fn,i)=>{
  const a=argsArray[i]
  if(fn===ops.save||fn===ops.paintFormXObjectBegin){
   stack.push(m)
   if(fn===ops.paintFormXObjectBegin&&a[0])m=m.multiply(new DOMMatrix(a[0]))
  }else if(fn===ops.restore||fn===ops.paintFormXObjectEnd)m=stack.pop()||m
  else if(fn===ops.transform)m=m.multiply(new DOMMatrix(a))
  else if(fn===ops.paintImageXObject||fn===ops.paintInlineImageXObject){
   const pts=[[0,0],[0,1],[1,0],[1,1]].map(([x,y])=>m.transformPoint({x,y}))
   const xs=pts.map(p=>p.x/view.width),ys=pts.map(p=>p.y/view.height)
   const x=Math.max(0,Math.min(...xs)),y=Math.max(0,Math.min(...ys))
   const w=Math.min(1,Math.max(...xs))-x,h=Math.min(1,Math.max(...ys))-y
   if(w>.18&&h>.06&&w*h<.85)regions.push({x,y,w,h})
  }
 })
 return regions
}
export function crop(source,r){
 const c=document.createElement('canvas')
 c.width=Math.round(source.width*r.w);c.height=Math.round(source.height*r.h)
 c.getContext('2d').drawImage(source,-Math.round(source.width*r.x),-Math.round(source.height*r.y))
 return c
}
export function tableRows(boxes,start){
 const rows=[]
 for(const b of boxes.slice(start+1)){
  const row=rows.at(-1),first=row?.[0]
  if(b.diagram||b.w>.69||tableTitle.test(b.text)||figureTitle.test(b.text))break
  if(!first||Math.abs(b.y-first.y)>Math.max(b.font,first.font)*.75){
   if(first&&(row.length<2||b.y-Math.max(...row.map(t=>t.y+t.h))>.025||Math.abs(b.x-rows[0][0].x)>.035))break
   rows.push([b])
  }else row.push(b)
 }
 if(rows.at(-1)?.length<2)rows.pop()
 return rows.length>=2?rows:[]
}
export function tableCells(boxes){
 return boxes.flatMap((b,i)=>tableTitle.test(b.text)?tableRows(boxes,i).flat():[])
}
export function restoreStyles(boxes,raw){
 // OCR sometimes joins adjacent diagram headings through a connecting arrow.
 for(let i=boxes.length-1;i>=0;i--){
  const b=boxes[i]
  if(!b.diagram)continue
  const parts=b.text.split(/\s+[>→➜]\s+/)
  if(parts.length!==2)continue
  const below=boxes.filter(a=>a.diagram&&a.y>b.y&&a.y-b.y<b.h*1.45&&a.x>=b.x-.005&&a.x+a.w<=b.x+b.w+.008).sort((a,c)=>a.x-c.x)
  if(below.length!==2)continue
  const mid=(below[0].x+below[0].w/2+below[1].x+below[1].w/2)/2
  if(mid<=b.x+b.h||mid>=b.x+b.w-b.h)continue
  boxes.splice(i,1,...parts.map((text,j)=>{
   const x=j?mid+b.h:b.x,w=(j?b.x+b.w:mid-b.h)-x
   return {...b,x,w,text,masks:[[x,b.y,w,b.h]]}
  }))
 }
 // Close gaps left by a split OCR word and align stacked labels within one node.
 for(const b of boxes.filter(b=>b.diagram)){
  const last=b.masks?.at(-1)
  if(!last)continue
  const tail=boxes.find(t=>t!==b&&t.diagram&&t.text.length===1&&Math.abs(t.y-last[1])<last[3]*.4&&
   t.x>=last[0]+last[2]&&t.x-last[0]-last[2]<last[3]*3)
  if(tail){
   last[2]=tail.x+tail.w-last[0]
   const top=Math.min(last[1],tail.y),bottom=Math.max(last[1]+last[3],tail.y+tail.h)
   last[1]=top;last[3]=bottom-top
   b.w=Math.max(b.w,tail.x+tail.w-b.x)
   b.text+=tail.text
   boxes.splice(boxes.indexOf(tail),1)
  }
  if(b.masks.length>1&&last[2]<b.w*.5&&last[0]>b.x+b.w*.22&&last[0]+last[2]<b.x+b.w){
   // The last word can be split into two OCR fragments, one with low confidence.
   // Stay inside the preceding line, leaving the diagram border intact.
   last[0]=b.x+b.w*.07;last[2]=b.w*.86
  }
  const next=boxes.find(t=>t!==b&&t.diagram&&t.y>b.y&&t.y-b.y-b.h<b.font*.48&&
   Math.abs(t.x+t.w/2-b.x-b.w/2)<b.font*2)
  if(next&&b.rows===1){
   b.h=Math.min(b.h,next.y-b.y)
   b.font=Math.min(b.font,b.h)
  }
 }
 for(const b of boxes){
  if(b.keep||b.diagram)continue
  const matches=raw.filter(a=>a.x>=b.x-.003&&a.x<b.x+b.w&&a.y>=b.y-.003&&a.y<b.y+b.h-.001)
  const main=matches.sort((a,c)=>c.w-a.w)[0]
  if(main&&b.runs?.length<=1){
   const style=main.runs[0].style
   if(style&&main.runs.length===1)b.runs=[{start:0,style}]
  }
  if(b.rows===1&&heading.test(b.text)&&b.w<.45)b.runs=[{start:0,style:1}]
  if(main&&main.runs.some(r=>r.style&2)&&b.y<.31&&b.font<.01&&b.w>.18){
   b.runs=[{start:0,style:2}]
   if(b.rows===2)b.text=b.text.replace(/\s+([b-z])\s+(?=[가-힣])/g,'\n\n$1 ')
  }
  if(/^(주제어|키워드|핵심어)\s*[:：]/.test(b.text)){
   const end=b.text.search(/[:：]/)+1
   if(b.rows>2&&b.w<.18){
    const adjacent=boxes.find(a=>a.x>b.x+b.w&&a.y<b.y+b.h&&a.y+a.h>b.y)
    if(adjacent)b.w=Math.max(b.w,Math.min(.21,adjacent.x-b.x-.025))
    b.text=b.text.slice(0,end)+'\n\n'+b.text.slice(end).trim()
   }
   if(end<b.text.length)b.runs=[{start:0,style:2},{start:end,style:0}]
  }
 }
 // Restore the first-line indent without forcing each cached PDF line to end a paragraph.
 for(let i=1;i<boxes.length;i++){
  const a=boxes[i-1],b=boxes[i]
  if(a.keep||b.keep||a.reference||b.reference||a.diagram||b.diagram||a.separate||b.separate)continue
  const gap=b.y-a.y-a.h
  if(a.w<.32||b.w<.32||a.rows!==1||gap<-.001||gap>b.font*.55||Math.abs(a.x+a.w-b.x-b.w)>.012||
    a.x-b.x<.008||a.x-b.x>.03||a.runs?.length!==1||b.runs?.length!==1||a.runs[0].style!==b.runs[0].style)continue
  a.indent=a.x-b.x;a.x=b.x;a.w=b.w;a.h=b.y+b.h-a.y;a.rows+=b.rows
  a.text+=' '+b.text
  boxes.splice(i,1)
 }
 for(const [i,b] of boxes.entries())if(tableTitle.test(b.text)){
  const rows=tableRows(boxes,i)
  for(const cell of rows[0]||[])cell.runs=[{start:0,style:1}]
  for(const row of rows)for(const [j,cell] of row.entries()){
   const edge=row[j+1]?.x??Math.max(...rows.flat().map(t=>t.x+t.w))+.008
   cell.w=Math.max(cell.w,edge-cell.x-.008)
  }
 }
}

function styled(node,b){
 const runs=b.runs||[{start:0,style:0}]
 runs.forEach(({start,style},i)=>{
  const span=document.createElement('span')
  span.textContent=b.text.slice(start,runs[i+1]?.start).replace(/\s*\n(?!\n)\s*/g,' ')
  if(style&1)span.style.fontWeight='700'
  if(style&2)span.style.fontStyle='italic'
  node.append(span)
 })
}
export function readingView(host,boxes,canvas,regions){
 const content=document.createDocumentFragment()
 const add=tag=>content.appendChild(document.createElement(tag))
 let previous,paragraph
 const used=new Set()
 for(let i=0;i<boxes.length;i++){
  const b=boxes[i]
  if(b.diagram||b.y<.058&&b.keep||b.y>.94&&/^\d+$/.test(b.text))continue
  if(tableTitle.test(b.text)){
   const rows=tableRows(boxes,i)
   if(rows.length){
    const wrapper=add('div');wrapper.className='tableScroll'
    const table=wrapper.appendChild(document.createElement('table'))
    styled(table.createCaption(),b)
    for(const [index,row] of rows.entries()){
     const tr=table.insertRow()
     for(const cell of row)styled(tr.appendChild(document.createElement(index?'td':'th')),cell)
     i+=row.length
    }
    previous=null;continue
   }
  }
  if(figureTitle.test(b.text)){
   const fig=add('figure')
   const region=regions.filter(r=>!used.has(r)&&Math.abs(r.y+r.h-b.y)<.09).sort((a,c)=>Math.abs(a.y+a.h-b.y)-Math.abs(c.y+c.h-b.y))[0]
   if(region){fig.append(crop(canvas,region));used.add(region)}
   styled(fig.appendChild(document.createElement('figcaption')),b)
   previous=null;continue
  }
  const title=b.rows<=2&&(heading.test(b.text)||b.font>.015||/^(초\s*록|논\s*문\s*정\s*보|Abstract|References)$/i.test(b.text))
  if(title){styled(add('h3'),b);previous=null;continue}
  const gap=previous?b.y-previous.y-previous.h:1
  if(previous&&gap>=-.002&&gap<b.font*.62&&Math.abs(previous.x-b.x)<.026&&previous.w>.27&&b.w>.27&&!b.reference){
   paragraph.append(' ')
  }else paragraph=add('p')
  styled(paragraph,b)
  previous=b
 }
 if(content.childNodes.length)host.replaceChildren(content)
}
