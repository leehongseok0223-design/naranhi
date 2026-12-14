export function pageAngle(node:Element){
  return Number(node.closest<HTMLElement>('.sheet')?.dataset.angle)||0
}

// Coordinates saved by marks and OCR always refer to the unturned PDF.
export function pdfPoint(angle:number,x:number,y:number){
  if(angle===90)return {x:y,y:1-x}
  if(angle===180)return {x:1-x,y:1-y}
  if(angle===270)return {x:1-y,y:x}
  return {x,y}
}

export function pdfRect(angle:number,frame:DOMRect,r:DOMRect){
  const a=pdfPoint(angle,(r.left-frame.left)/frame.width,(r.top-frame.top)/frame.height)
  const b=pdfPoint(angle,(r.right-frame.left)/frame.width,(r.bottom-frame.top)/frame.height)
  return {left:Math.min(a.x,b.x),top:Math.min(a.y,b.y),right:Math.max(a.x,b.x),bottom:Math.max(a.y,b.y)}
}

export function rotatedSheet(angle:number,width:number,height:number){
  const sideways=angle%180!==0
  return {
    aspectRatio:sideways?height+'/'+width:width+'/'+height,
    sheet:{
      width:(sideways?100*width/height:100)+'%',
      aspectRatio:width+'/'+height,
      left:angle===90||angle===180?'100%':'0',
      top:angle===180||angle===270?'100%':'0',
      transform:angle?'rotate('+angle+'deg)':undefined
    }
  }
}
