import type { Page } from './bridge'

const label=/^\s*(?:fig(?:ure)?\.?|그림)\s*(\d+[a-z]?)(?=\s*[.:：]|$)/i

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
