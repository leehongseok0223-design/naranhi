import type { Page } from './bridge'

const label=/^\s*(?:fig(?:ure)?\.?|그림)\s*(S?\d+[a-z]?)(?=\s*[.:：](?!\d)|$)/i

// Use the original raster only in a clear gap above a matching caption.
export function figureArea(page:Page,caption:string){
  const number=label.exec(caption)?.[1]?.toLowerCase()
  if(!number || !page.image || page.sidewaysTable)return
  const matches=page.lines?.filter(l=>!l.vertical && label.exec(l.text)?.[1]?.toLowerCase()===number)
  if(matches?.length!==1)return
  const line=matches[0],em=line.size
  const mid=page.width/2
  const column=page.lines.filter(l=>!l.vertical && l.y<line.y && l.width>page.width*.25 &&
    (line.x+line.width<mid && l.x>=mid || line.x>=mid && l.x+l.width<=mid)).length>=3
  const x=column && line.x>=mid?mid:page.width*.04
  const end=column && line.x<mid?mid:page.width*.96
  let y=0
  for(const l of page.lines){
    if(l.vertical || l.y>=line.y-em*.5 || l.x>=end || l.x+l.width<=x)continue
    y=Math.max(y,l.y+l.height+em*.4)
  }
  const height=line.y-em*.35-y
  if(height>=em*6 && height>page.height*.065)return {x,y,width:end-x,height}
}

// Resolve a caption once per page, before rendering either reading pane.
// Ambiguous captions must never result in a repeated or misplaced image.
export function figureSlots(page:Page,text:string,blocks:{kind:string,text?:string}[]){
  const slots=new Set<number>()
  const candidates=new Map<string,number[]>()
  blocks.forEach((block,i)=>{
    const id=block.kind==='caption' && label.exec(block.text??'')?.[1]?.toLowerCase()
    if(id)candidates.set(id,[...candidates.get(id)??[],i])
  })
  const source=page.text.split(/\r?\n/),target=text.split(/\r?\n/)
  const compact=(s:string)=>s.replace(/\s/g,'')
  const used:NonNullable<ReturnType<typeof figureArea>>[]=[]
  for(const [id,indices] of candidates){
    const matches=source.flatMap((s,i)=>label.exec(s)?.[1]?.toLowerCase()===id?[i]:[])
    if(matches.length>1)continue
    let selected=indices
    if(matches.length===1 && source.length===target.length){
      const expected=compact(target[matches[0]])
      if(!expected)continue
      selected=indices.filter(i=>compact(blocks[i].text!).startsWith(expected))
    }
    if(selected.length!==1)continue
    const area=figureArea(page,blocks[selected[0]].text!)
    if(!area || used.some(r=>Math.min(r.x+r.width,area.x+area.width)>Math.max(r.x,area.x) &&
      Math.min(r.y+r.height,area.y+area.height)>Math.max(r.y,area.y)))continue
    used.push(area)
    slots.add(selected[0])
  }
  return slots
}

export function drawFigure(page:Page,caption:string,image:HTMLImageElement,canvas:HTMLCanvasElement){
  const area=figureArea(page,caption)
  if(!area)return false
  const ctx=canvas.getContext('2d')
  if(!ctx)return
  const sx=image.naturalWidth/page.width,sy=image.naturalHeight/page.height
  const scale=Math.min(sx,1600/area.width,1800/area.height)
  const w=canvas.width=Math.ceil(area.width*scale),h=canvas.height=Math.ceil(area.height*scale)
  ctx.drawImage(image,area.x*sx,area.y*sy,area.width*sx,area.height*sy,0,0,w,h)
  // Ignore blank gaps and trim the surrounding paper.
  const pixels=ctx.getImageData(0,0,w,h)
  let left=w,right=0,top=h,bottom=0,count=0
  for(let i=0;i<w*h;i++){
    const j=i*4,d=pixels.data
    if(d[j+3]<100 || Math.min(d[j],d[j+1],d[j+2])>208)continue
    const x=i%w,y=Math.floor(i/w)
    left=Math.min(left,x);right=Math.max(right,x)
    top=Math.min(top,y);bottom=Math.max(bottom,y);count++
  }
  if(count<w*h*.002 || bottom-top<h*.16 || right-left<w*.15)return
  canvas.width=right-left+9
  canvas.height=bottom-top+9
  ctx.putImageData(pixels,4-left,4-top)
  return true
}

export async function collectFigures(page:Page,text:string,blocks:{kind:string,text?:string}[],images:string[]){
  const refs=new Map<number,string>()
  const slots=figureSlots(page,text,blocks)
  if(!slots.size)return refs
  const image=new Image()
  image.src=page.image
  try{await image.decode()}catch{return refs}
  const canvas=document.createElement('canvas')
  for(const i of slots){
    if(!drawFigure(page,blocks[i].text!,image,canvas))continue
    images.push(canvas.toDataURL('image/png'))
    refs.set(i,'naranhi-figure-'+images.length)
  }
  return refs
}
