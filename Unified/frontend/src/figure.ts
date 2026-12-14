import type { Page } from './bridge'

const label=/^\s*(?:fig(?:ure)?\.?|그림)\s*(\d+[a-z]?)(?=\s*[.:：](?!\d)|$)/i

// Use the original raster only in a clear gap above a matching caption.
export function figureArea(page:Page,caption:string){
  const number=label.exec(caption)?.[1]
  if(!number || !page.image || page.sidewaysTable)return
  const matches=page.lines?.filter(l=>!l.vertical && label.exec(l.text)?.[1]===number)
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
