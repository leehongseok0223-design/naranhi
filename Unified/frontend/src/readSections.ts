// Headings are matched as complete lines. A sentence discussing references
// or a dotted entry in the table of contents must not end the narration.
const heading=/^(?:(?:\d+(?:\.\d+)*|[IVXLCDM]+|[Ⅰ-Ⅻ]+)[.)]?\s+)?(?:references(?:\s+and\s+notes)?|bibliography|works\s+cited|literature\s+cited|cited\s+literature|reference\s+list|참\s*고\s*(?:문\s*헌|자\s*료)|인\s*용\s*문\s*헌|참고문헌\s*목록|参考文献)\s*[:：.]?$/i
const resume=/^(?:(?:\d+(?:\.\d+)*|[IVXLCDM]+|[Ⅰ-Ⅻ]+)[.)]?\s+)?(?:appendi(?:x|ces)|supplement(?:ary materials?)?|acknowledg(?:e)?ments?|author (?:biograph(?:y|ies)|information|contributions?)|abstract|introduction|부\s*록|보충\s*자료|저자\s*(?:소개|정보)|감사의?\s*글|초록|서론)(?:\s*[A-Z0-9가-하][.)]?)?(?:\s*[:：.\-–—]\s*.*|\s+.{1,90})?$/i
const chapter=/^(?:chapter\s+(?:\d+|[ivxlcdm]+)\b|제?\s*\d+\s*장(?:\s|[.:：]|$))/i
export function readingHeading(line:string){
  const title=line.trim()
  return resume.test(title)||chapter.test(title)
}
export type ReferenceState={inside:boolean,excluded:boolean}
export function referenceState(inside=false):ReferenceState{return {inside,excluded:false}}
export function skipReferences(raw:string,state:ReferenceState){
  return raw.replace(/[^\n\r]+/g,line=>{
    const title=line.trim().replace(/^#{1,6}\s*|^\*\*|\*\*$/g,'').trim()
    if(heading.test(title))state.inside=true
    else if(state.inside&&(resume.test(title)||chapter.test(title)))state.inside=false
    if(!state.inside)return line
    state.excluded=true
    return ' '.repeat(line.length)
  })
}
