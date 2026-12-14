import type {Page} from './bridge'

// Annual Reviews prints these notices vertically. Match the host, download
// wording and usage restriction together, never just the journal citation.
const site=/(?<![\w.-])(?:https?:\/\/)?(?:arjournals\.|www\.)?annualreviews\.org\b/gi
const citation=/(?:Annu\.?\s*Rev\.?|Annual\s+Review\s+of)\s+[\p{L}.& -]{1,80}?\s+(?:19|20)\d\d\s*[.,]\s*\d{1,4}\s*:\s*\d+\s*[-–—]\s*\d+\.?\s*$/iu
const download=/Downloaded\s+from\s*$/i
const personal=/For\s+personal\s+use\s+only\b|개인(?:적인|적|의)?\s*(?:용도|목적)(?:로|으로)?(?:만|에만)?\s*(?:사용|이용|허용)(?:\s*(?:가능(?:합니다|함)?|할 수 있습니다|하세요|하십시오|됩니다|됨))?/i

export function stripDownloadNotice(text:string){
  let result='',cursor=0
  for(const match of text.matchAll(site)){
    const index=match.index!
    if(index<cursor)continue
    const prefix=text.slice(Math.max(cursor,index-200),index)
    const label=download.exec(prefix)
    const tail=text.slice(index+match[0].length,index+match[0].length+350)
    if(!label&&!/^\s*(?:에서|로부터)\s*다운로드/.test(tail))continue
    const end=personal.exec(tail)
    if(!end)continue
    const institution=tail.slice(0,end.index)
    if(!/\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}|다운로드\s*기관|\bby\s+/i.test(institution))continue
    if(institution.split('\n').length>6)continue
    const before=prefix.slice(0,label?.index??prefix.length)
    const start=index-(label?.[0].length??0)-(citation.exec(before)?.[0].length??0)
    result+=text.slice(cursor,start)
    cursor=index+match[0].length+end.index+end[0].length
    if(/[.。]/.test(text[cursor]??''))cursor++
    if(result.endsWith('\n'))cursor+=/^[ \t]*\r?\n/.exec(text.slice(cursor))?.[0].length??0
    else if(result.endsWith(' '))cursor+=/^[ \t]+/.exec(text.slice(cursor))?.[0].length??0
  }
  return cursor?(result+text.slice(cursor)).trim():text
}

// Match the remaining runs in order, so later paragraphs cannot land in
// the margin. Do not alter the original PDF, page object or cached text.
export function paperContent(page:Page,text:string){
  const source=stripDownloadNotice(page.text)
  const translated=stripDownloadNotice(text)
  if(source===page.text)return {page,text:translated}
  const original=page.text.split(/\r?\n/)
  const kept=source.split(/\r?\n/)
  let row=0
  const originalRows=page.originalRows?.filter((_,i)=>{
    if(original[i]!==kept[row])return false
    row++
    return true
  })
  const compact=(s:string)=>s.replace(/\s/g,'')
  const remaining=compact(source)
  let offset=0
  const lines=page.lines?.filter(line=>{
    const value=compact(line.text)
    if(!value||!remaining.startsWith(value,offset))return false
    offset+=value.length
    return true
  })??[]
  return {page:{...page,text:source,lines:offset===remaining.length?lines:[],
    originalRows:row===kept.length?originalRows:undefined},text:translated}
}
