import type {Page} from './bridge'

// Ignore isolated axis labels, margin notices and upright pages with a
// rotated header. PDFium has already applied the PDF's own /Rotate flag.
export function readingTurn(page:Page) {
  if(page.scanned || !page.lines?.length)return 0
  let up=0,down=0,flat=0,rows=0
  for(const l of page.lines){
    if(l.clipped)continue
    const weight=Math.min(60,l.text.replace(/\s/g,'').length)
    if(!l.vertical){flat+=weight;continue}
    if(l.downward)down+=weight
    else up+=weight
    if(weight>=3 && l.height>l.width*1.5)rows++
  }
  const main=Math.max(up,down)
  if(rows<4 || main<36 || main<2*(flat+Math.min(up,down)))return 0
  return up>down?90:270
}

export function uprightGeometry(page:Page,turn:number):Page{
  if(!turn)return page
  return {...page,sidewaysTable:true,width:page.height,height:page.width,lines:page.lines.map(l=>({
    ...l,vertical:!l.vertical,downward:false,width:l.height,height:l.width,
    x:turn===90?page.height-l.y-l.height:l.y,
    y:turn===90?l.x:page.width-l.x-l.width
  }))}
}

async function uprightImage(src:string,turn:number){
  if(!src)return src
  const img=new Image()
  img.src=src
  await img.decode()
  const canvas=document.createElement('canvas')
  canvas.width=img.naturalHeight
  canvas.height=img.naturalWidth
  const ctx=canvas.getContext('2d')!
  ctx.translate(turn===90?canvas.width:0,turn===90?0:canvas.height)
  ctx.rotate(turn===90?Math.PI/2:-Math.PI/2)
  ctx.drawImage(img,0,0)
  return canvas.toDataURL()
}

export async function uprightPage(page:Page,turn:number){
  if(!turn)return page
  const [image,background]=await Promise.all([uprightImage(page.image,turn),uprightImage(page.background,turn)])
  return {...uprightGeometry(page,turn),image,background}
}
