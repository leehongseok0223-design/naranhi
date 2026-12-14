import type {Page} from './bridge'

// Count long lines sharing the same vertical band. Never reorder cached
// translations based on this estimate. It only controls responsive reflow.
export function paperColumns(page:Page){
  if(!page.width||!page.height||page.sidewaysTable)return 1
  const lines=page.lines?.filter(l=>!l.vertical&&!l.clipped&&l.width>page.width*.16&&
    l.y>page.height*.08&&l.y<page.height*.94&&/\p{L}{2}/u.test(l.text))??[]
  for(const n of [3,2]){
    const bands=Array.from({length:n},()=>new Set<number>())
    let matching=0
    for(const line of lines){
      const x=line.x/page.width,w=line.width/page.width
      const col=Math.floor((x+w/2)*n)
      if(!bands[col]||w<.48/n||x<col/n-.015||x+w>(col+1)/n+.015)continue
      bands[col].add(Math.floor(line.y/page.height*20))
      matching++
    }
    if(matching>=lines.length*.65&&matching>=n*6&&
      [...bands[0]].filter(y=>bands.every(b=>b.has(y))).length>=5)return n
  }
  return 1
}

// Image-only scans have no line boxes. Look for a continuous light gutter
// flanked by dense ink on both sides, ignoring headers and margins.
export function scanColumns(image:HTMLImageElement){
  const canvas=document.createElement('canvas')
  const w=canvas.width=300,h=canvas.height=400
  const ctx=canvas.getContext('2d')
  if(!ctx)return 1
  ctx.drawImage(image,0,0,w,h)
  const pixels=ctx.getImageData(0,0,w,h).data
  for(const n of [3,2]){
    let matched=0
    for(let y=100;y<360;y+=20){
      const counts=new Uint16Array(w)
      for(let i=y*w;i<(y+20)*w;i++){
        if(pixels[i*4+3]>128&&pixels[i*4]<175)counts[i%w]++
      }
      const dense=(x:number)=>counts.slice(x-20,x+20).filter(v=>v>0).length>=24
      const gutter=(x:number)=>counts.slice(x-8,x+8).filter(v=>v===0).length>=6
      if(Array.from({length:n},(_,j)=>j).every(j=>
        dense((j+.5)*w/n)&&(j===0||gutter(j*w/n))))matched++
    }
    if(matched>=10)return n
  }
  return 1
}
