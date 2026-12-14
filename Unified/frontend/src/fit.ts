import type {Box} from './layout'

// Use the prevailing source size, weighted by line count so a collection
// of short labels cannot outweigh a page of prose.
export function pageBody(blocks:Box[]){
  const prose=blocks.filter(b=>!b.rows[0].tab&&!b.rows[0].bold&&!b.keyword&&!b.centered&&!b.right&&
    b.width>b.size*12 && !/^(?:fig(?:ure)?\.?|table|그림|표)\s*S?\d/i.test(b.text.trim()))
  const sizes=prose.filter(b=>b.rows.length>1).flatMap(b=>b.rows.map(()=>b.size)).sort((a,b)=>a-b)
  const size=sizes[Math.floor(sizes.length/2)]??0
  const body=new Set(prose.filter(b=>Math.abs(b.size-size)<=size*.1 &&
    (b.rows.length>1 || b.text.length>=30)))
  return {size,body}
}

// Publishers may print both a link and the equivalent DOI at identical
// coordinates. Suppress only exact duplicates in the positioned view.
export function uniqueLinks(blocks:Box[]) {
  const doi=(s:string)=>/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi\s*:\s*)?(10\.\d{4,9}\/\S+)$/i.exec(s.trim())?.[1].toLowerCase()
  const labels=new Map<string,Box[]>()
  for(const b of blocks){
    for(const r of b.rows){
      const key=doi(r.text)
      if(!key)continue
      if(!labels.has(key))labels.set(key,[])
      labels.get(key)!.push(b)
    }
  }
  if(!labels.size)return blocks
  return blocks.filter(b=>{
    const key=doi(b.text)
    if(!key || key!==doi(b.translation))return true
    return !labels.get(key)?.some(other=>other!==b &&
      other.translation.toLowerCase().includes(key) &&
      (other.rows.length>1 || blocks.indexOf(other)<blocks.indexOf(b)) &&
      other.rows.some(r=>doi(r.text)===key && Math.abs(b.y-r.y)<Math.max(b.size,r.size)*.6 &&
        Math.min(b.x+b.width,r.x+r.width)-Math.max(b.x,r.x)>Math.min(b.width,r.width)*.45))
  })
}

type Ink={id:number,left:number,right:number,top:number,bottom:number}
export function conflictingLines(lines:Ink[],width:number,height:number){
  lines.sort((a,b)=>a.top-b.top)
  for(const [i,a] of lines.entries()){
    if(a.left< -.5 || a.right>width+.5 || a.top< -.5 || a.bottom>height+.5)return true
    for(let j=i+1;j<lines.length && lines[j].top<a.bottom;j++){
      const b=lines[j]
      if(a.id===b.id)continue
      const em=Math.min(a.bottom-a.top,b.bottom-b.top)
      // A squeezed label beside another column can be much narrower
      // than its line height. Check horizontal intrusion in CSS pixels.
      if(Math.min(a.bottom,b.bottom)-b.top>=em*.5 &&
         Math.min(a.right,b.right)-Math.max(a.left,b.left)>1)return true
    }
  }
  return false
}

// Measure the actual wrapped text after font fitting. Paragraph rectangles
// would flag whitespace beside a short final line as a collision.
export function needsReflow(root:HTMLElement,paragraphs:HTMLElement[],sideways:boolean){
  const bounds=root.getBoundingClientRect()
  if(!bounds.width || !bounds.height)return false
  const range=document.createRange(),lines:Ink[]=[]
  for(const [id,p] of paragraphs.entries()){
    if(p.dataset.bodyOverflow==='true')return true
    // A long sentence squeezed into a short heading box may not collide
    // with any neighbour, but its letters are still unreadable.
    if(p.dataset.count==='1' && (p.textContent?.length??0)>=12 &&
       p.clientWidth>0 && p.scrollWidth>p.clientWidth/.72)return true
    const walker=document.createTreeWalker(p,NodeFilter.SHOW_TEXT)
    for(let node;node=walker.nextNode();){
      if(!node.textContent?.trim())continue
      range.selectNodeContents(node)
      for(const r of Array.from(range.getClientRects())){
        if(r.width>0 && r.height>0)lines.push(sideways?
          {id,left:r.top-bounds.top,right:r.bottom-bounds.top,top:r.left-bounds.left,bottom:r.right-bounds.left}:
          {id,left:r.left-bounds.left,right:r.right-bounds.left,top:r.top-bounds.top,bottom:r.bottom-bounds.top})
      }
    }
  }
  return conflictingLines(lines,sideways?bounds.height:bounds.width,sideways?bounds.width:bounds.height)
}
