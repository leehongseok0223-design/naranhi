import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { createPDF } from './pdf-writer.mjs'
import { reader } from './bridge'
import type { Page } from './bridge'
import Document from './Document'
import {scanLayout,ScanText} from './Scan'
import {needsReflow} from './fit'
import { isScannedCover } from './cover'
import {readingTurn,uprightPage} from './sideways'

// Print the same page tree used by the reader, without browser chrome,
// remote fonts, hidden fallbacks, marks, or the original text underneath.
async function paint(host:HTMLElement,page:Page){
  const canvas=document.createElement('canvas')
  const scale=Math.min(3,2800/Math.max(page.width,page.height))
  canvas.width=Math.max(1,Math.round(scale*page.width))
  canvas.height=Math.max(1,Math.round(scale*page.height))
  const ctx=canvas.getContext('2d')!
  const origin=host.getBoundingClientRect()
  const unit=page.width/origin.width
  ctx.scale(scale*unit,scale*unit)
  ctx.fillStyle='#fff'
  ctx.fillRect(0,0,origin.width,origin.height)
  const background=Array.from(host.querySelectorAll<HTMLImageElement>('img.scan:not([data-crop])')).find(n=>
    n.getBoundingClientRect().width>0 && !n.style.clipPath)
  if(background){
    await background.decode()
    ctx.drawImage(background,0,0,origin.width,origin.height)
  }
  for(const mask of host.querySelectorAll<HTMLElement>('.tr-mask,.figure-labels b')){
    const r=mask.getBoundingClientRect()
    const pad=mask.closest('.scan-layout')?0:1
    ctx.fillRect(r.left-origin.left-pad,r.top-origin.top-pad,r.width+2*pad,r.height+2*pad)
  }
  // Rows keeps a second layout hidden as a fallback. Its clipped source
  // fragments must not be painted at their original PDF coordinates.
  const crops=Array.from(host.querySelectorAll<HTMLElement>('[data-crop]')).filter(el=>el.getClientRects().length>0)
  if(crops.length){
    const source=new Image()
    source.src=page.image
    await source.decode()
    for(const crop of crops){
      const [x,y,w,h]=crop.dataset.crop!.split(',').map(Number)
      const r=crop.getBoundingClientRect(),sx=source.naturalWidth/page.width,sy=source.naturalHeight/page.height
      const math=crop.classList.contains('math-crop')||!!crop.closest('.original-fragments')
      ctx.drawImage(source,x*sx,y*sy,w*sx,h*sy,
        math?x/unit:r.left-origin.left,math?y/unit:r.top-origin.top,math?w/unit:r.width,math?h/unit:r.height)
    }
  }
  const lines=crops.filter(el=>el.closest('.original-fragments')).map(el=>{
    const [x,y,width,height]=el.dataset.crop!.split(',').map(Number)
    return {x,y,width,height,text:el.textContent??''}
  })
  const range=document.createRange()
  const offset=(v:number)=>v*unit
  for(const node of host.querySelectorAll<HTMLElement>('.tr-block,.located-cell,.figure-labels b')){
    if(!node.getBoundingClientRect().width)continue
    // Range gives transformed baselines, while computed font size does not
    // include the vertical fit applied to a dense paragraph.
    const transform=getComputedStyle(node).transform
    const scaleY=transform==='none'?1:new DOMMatrixReadOnly(transform).d
    if(scaleY<=0)continue
    ctx.save()
    ctx.scale(1,scaleY)
    const walker=document.createTreeWalker(node,NodeFilter.SHOW_TEXT)
    let current
    while((current=walker.nextNode())){
      const style=getComputedStyle(current.parentElement!)
      const content=current.textContent??''
      const size=parseFloat(style.fontSize)
      ctx.font=[style.fontStyle,style.fontWeight,style.fontSize,style.fontFamily].join(' ')
      ctx.fillStyle=style.color
      ctx.textBaseline='middle'
      let lastY=-100, line
      let i=0
      for(const char of content){
        range.setStart(current,i);i+=char.length;range.setEnd(current,i)
        const box=range.getBoundingClientRect()
        const x=box.left-origin.left,y=box.top-origin.top
        if(box.width===0)continue
        ctx.fillText(char,x,(y+box.height/2)/scaleY,box.width+.4)
        if(!line||Math.abs(y-lastY)>size*scaleY*.45){
          line={x:offset(x),y:offset(y),width:offset(box.width),height:offset(box.height),text:char}
          lines.push(line)
          lastY=y
        }else{
          line.text+=char
          line.width=offset(x+box.width)-line.x
        }
      }
    }
    ctx.restore()
  }
  if(!lines.length && !background?.hasAttribute('data-cover'))throw Error('인쇄할 번역을 배치할 수 없습니다.')
  const jpeg=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('인쇄 이미지 생성 실패')),'image/jpeg',.96))
  return {width:page.width,height:page.height,pixelWidth:canvas.width,pixelHeight:canvas.height,jpeg:new Uint8Array(await jpeg.arrayBuffer()),lines}
}

export async function translatedPDF(id:string, entries:[number,string][], korean:boolean, progress:(i:number)=>void) {
  const host=document.createElement('div')
  host.className='sheet'
  host.dataset.export='true'
  host.style.cssText='position:fixed;top:0;left:-10000px;pointer-events:none;box-shadow:none'
  document.body.appendChild(host)
  const root=createRoot(host)
  try {
    const doc=createPDF(id==='demo'?'0'.repeat(64):id)
    for(const [i,[n,text]] of entries.entries()){
      progress(i+1)
      const source=await reader.Preview(id,n)
      const page=await uprightPage(source,readingTurn(source))
      host.style.width=Math.min(page.width*2,1900)+'px'
      host.style.aspectRatio=page.width+'/'+page.height
      const placement=page.lines?.length || isScannedCover(page,text)?undefined:await scanLayout(id,n,text)
      flushSync(()=>root.render(<Document key={n} placement={placement} page={page} text={text} id={id} korean={korean}/>))
      await document.fonts.ready
      // Export runs outside Pages and cannot use its onConflict callback.
      // Check the final visible layout after font fitting, just as the reader does.
      const visible=Array.from(host.querySelectorAll<HTMLElement>('.tr-block,.located-cell'))
        .filter(el=>el.getClientRects().length>0)
      if(!host.querySelector('.scan-text') && visible.length && needsReflow(host,visible,false)){
        flushSync(()=>root.render(<ScanText key={'flow-'+n} page={page} text={text}/>))
        await document.fonts.ready
      }
      doc.addPage(await paint(host,page))
    }
    return await new Promise<string>((resolve,reject)=>{
      const file=new FileReader()
      file.onload=()=>resolve(String(file.result))
      file.onerror=()=>reject(file.error)
      file.readAsDataURL(doc.finish())
    })
  } finally {root.unmount();host.remove()}
}
