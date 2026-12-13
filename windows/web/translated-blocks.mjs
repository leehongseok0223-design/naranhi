import {preserveOriginal} from './sections.mjs'
import {decodeLayout,translateBlocks} from './layout.mjs'

// Old text-only translations remain byte-for-byte intact. Tie the independent
// PDF rendering to the exact text revision it was generated for.
export function pageLayout(raw,text){
 if(!raw)return null
 if(raw[0]==='[')return decodeLayout(raw,text)
 try{
  const record=JSON.parse(raw)
  if(record.original===text&&Array.isArray(record.boxes)){
   return decodeLayout(JSON.stringify(record.boxes),record.boxes.map(b=>b.text).join('\n\n')||'인식된 글자가 없습니다.')
  }
 }catch{}
 return null
}
export function storePage(boxes,previous){
 const text=boxes.map(b=>b.text).join('\n\n')||'인식된 글자가 없습니다.'
 if(previous&&previous!=='텍스트를 추출할 수 없는 이미지 페이지입니다.'&&previous!==text){
  return {text:previous,raw:JSON.stringify({original:previous,boxes})}
 }
 return {text,raw:JSON.stringify(boxes)}
}

export function paragraphBoxes(items){
 const result=[]
 for(const b of items){
  const a=result.at(-1)
  if(a&&!a.separate&&!b.separate&&a.font>0&&Math.abs(a.font-b.font)<a.font*.18){
   const dy=b.y-a.y-a.h,dx=b.x-a.x-a.w
   const adjacent=Math.abs(b.y-a.y)<b.font*.32&&a.rows===1&&b.rows===1&&dx>=-.002&&dx<b.font*2.1
   const following=dy>=-b.font*.18&&dy<b.font*.68&&Math.abs(a.x-b.x)<.026&&
    Math.abs(a.x+a.w-b.x-b.w)<.035&&Math.min(a.w,b.w)>.27&&!/^[\d.]+\s+[A-Z]/.test(b.text)
   if(adjacent||following){
    const sep=a.text.endsWith('-')?'':' '
    if(!sep){
     a.text=a.text.slice(0,-1)
     if(a.runs.length>1&&a.runs.at(-1).start>=a.text.length)a.runs.pop()
    }
    const offset=a.text.length+sep.length
    for(const run of b.runs)if(a.runs.at(-1).style!==run.style)a.runs.push({...run,start:offset+run.start})
    a.text+=sep+b.text
    a.w=Math.max(a.x+a.w,b.x+b.w)-Math.min(a.x,b.x)
    a.x=Math.min(a.x,b.x)
    a.h=Math.max(a.h,b.y+b.h-a.y)
    if(following)a.rows+=b.rows
    continue
   }
  }
  result.push({...b,runs:[...b.runs]})
 }
 return result
}

export async function translatePage(boxes,send,context){
 boxes=preserveOriginal(boxes,context)
 const needed=boxes.filter(b=>!b.keep&&  (b.scan||(!/^(?:https?:|www\.|doi\s*:)/i.test(b.text)&&
  /[\p{L}]{2}|(?:\p{L} ){3}/u.test(b.text)&&!(b.y<.06||b.y>.965))))
 if(!needed.length)return boxes.map(b=>({...b,keep:true}))
 const translated=await translateBlocks(needed,send)
 const byBox=new Map(needed.map((b,i)=>[b,translated[i]]))
 return boxes.map(b=>{
  const t=byBox.get(b)
  return !t||t.text===b.text?{...b,keep:true}:t
 })
}

// Restore original glyphs for page furniture, author names, URLs and references.
export function restoreOriginal(canvas,original,boxes){
 const {width:w,height:h}=canvas,ctx=canvas.getContext('2d')
 for(const b of boxes)if(b.keep){
  const x=b.x*w-1,y=b.y*h-1,width=b.w*w+2,height=b.h*h+b.font*h*.16+2
  ctx.drawImage(original,x,y,width,height,x,y,width,height)
 }
}
