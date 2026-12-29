import {stripDownloadNotice} from './publisherNotice.ts'

export type ScriptPage={page:number,text:string}

// Reconnect wrapped PDF lines without flattening chapter titles, table rows,
// or paragraph boundaries. The saved original and translation stay untouched.
export function scriptPage(text:string,demo=false) {
  const lines=stripDownloadNotice(text).normalize('NFC').split(/\r?\n/)
  const out:string[]=[]
  let last=''
  for(const raw of lines){
    const line=raw.trim()
    if(demo&&/^가상 연구 예시\s*\/\s*총 3쪽 중 \d+쪽$/.test(line))continue
    if(!line){last='';continue}
    const wrap=last.length>=32&&!/[.!?。！？:：”’"]$/.test(last)
      &&!/[\t|]/.test(last+line)&&!/^([#•●▶]|\d+[.장)]|제\s*\d+\s*장|[Ⅰ-Ⅹ]|표\s*\d|그림\s*\d)/.test(line)
      &&!/^(?:references|bibliography|참\s*고\s*문\s*헌|서론|연구 방법|연구 결과|논의|결론)$/i.test(line)
    if(wrap){
      const prev=out.length-1
      if(/[a-z]-$/i.test(last)&&/^[a-z]/.test(line))out[prev]=out[prev].slice(0,-1)+line
      else out[prev]+=' '+line
    }else out.push(line)
    last=line
  }
  return out.join('\n')
}

export function compileScript(pages:ScriptPage[],demo=false){
  const skipped:number[]=[],parts:string[]=[]
  for(const {page,text} of pages){
    const part=scriptPage(text,demo)
    if(part)parts.push(part)
    else skipped.push(page)
  }
  return {text:parts.join('\n\n'),skipped,count:parts.length}
}

export function pageRanges(pages:number[]){
  const ranges:string[]=[]
  for(let i=0;i<pages.length;i++){
    const first=pages[i]
    while(pages[i+1]===pages[i]+1)i++
    ranges.push(first===pages[i]?String(first):first+'–'+pages[i])
  }
  return ranges.slice(0,6).join(', ')+(ranges.length>6?' 외':'')
}
