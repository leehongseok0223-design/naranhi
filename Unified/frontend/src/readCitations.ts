// Recognize a complete citation, never a sentence that merely contains a
// name and a year. Space normalization is only for matching, not output.
const dates=/^(?:1[5-9]|20)\d\d[a-z]?(?: *, *(?:1[5-9]|20)\d\d[a-z]?)*(?: *[,:] *(?:pp?\.? *)?\d{1,4}(?: *[-–—~] *\d{1,4})?)?$/
const surname=/^(?:(?:van|von|de|der|den|del|la|da|du) )*\p{Lu}[\p{L}\p{M}’'-]{1,40}$/u
const groupSuffix=/(?: et al\.?| ?(?:외|등)(?: \d+인)?)$/

function likelyName(name:string){
  if(/^(?:In|By|For|From|Since|Until|During|Year|Date|Table|Figure|Group|Survey|Study)$/i.test(name))return false
  if(/(?:연도|년도|시기|시점|날짜|기간|기준)$/.test(name))return false
  // Be conservative with Korean prose before a bare year. A three-syllable
  // name with a common family name is more likely than a two-syllable noun.
  return surname.test(name)||/^[김이박최정강조윤장임한오서신권황안송전고문손양백허유남심노하곽성차주우구민류진지엄채원천방공현홍배][가-힣]{2}$/.test(name)
}

function authorYear(item:string){
  const year=item.search(/\d{4}/)
  if(year<2||!/[ ,]/.test(item[year-1])||!dates.test(item.slice(year)))return false
  const head=item.slice(0,year).trim().replace(/^(?:e\.g\.|see(?: also)?|cf\.),? /i,'')
  const authors=head.replace(/,$/,'').trim().replace(groupSuffix,'')
  return authors.split(/,? *(?:&|·|ㆍ)|,? (?:and|및) |,/).every(part=>{
    const name=part.trim()
    return likelyName(name)||(head!==name&&/^[가-힣]{2,4}$/.test(name))
  })
}

// A year alone can be part of the prose. Require a likely preceding name
// for narrative citations and leave that name in the spoken sentence.
function afterAuthor(before:string){
  const name=before.replace(groupSuffix,'').match(/[\p{L}\p{M}’'-]+$/u)?.[0]
  return !!name&&likelyName(name)
}

function footnote(before:string,after:string){
  // Keep measurements, powers, isotope labels and superscript fractions.
  if(/^[A-Za-z⁄/]/.test(after))return false
  if(!before)return /\s/.test(after)
  if(/[.!?。！？,;:”’"'»」』가-힣ぁ-ヿ一-鿿]$/.test(before))return true
  const word=before.match(/\p{L}+$/u)?.[0]
  return !!word&&word.length>2&&!/^(?:mol|sin|cos|tan|log|[A-Z]+)$/.test(word)
}

const markers=/[(（][^()（）]{1,512}[)）]|[\[［][^\[\]［］]{1,256}[\]］]|[¹²³⁰⁴-⁹]+(?:\s*[,–-]\s*[¹²³⁰⁴-⁹]+)*/gu
const numbers=/^[1-9]\d{0,2}(?: *[,;–—-] *[1-9]\d{0,2})*$/

// PDFium uses U+0002 for a discretionary hyphen. Reflow may replace
// the following line break with a space. Repair only the matching copy
// so masking still uses the exact original UTF-16 length of the citation.
function citationKey(value:string){
  return value.replace(/([\p{L}\p{M}])(?:[\u0002\u00ad]\s*|[-‐]\s+)(?=\p{L})/gu,'$1')
    .trim().replace(/\s+/g,' ').replace(/，/g,',')
}

function isCitation(mark:string,before:string,after:string){
  if(!/^[（(\[［]/.test(mark))return footnote(before,after)
  const body=citationKey(mark.slice(1,-1))
  if(mark[0]==='['||mark[0]==='［'){
    if(/(?:\bCI|\bPI|\binterval|신뢰구간|\b[A-Za-z])$/i.test(before))return false
    return numbers.test(body)
  }
  if(dates.test(body))return afterAuthor(citationKey(before))
  return body.split(/[;；]/).every(item=>authorYear(item.trim()))
}

export function maskCitations(raw:string):string{
  return raw.replace(markers,(mark,offset:number)=>{
    const before=raw.slice(Math.max(0,offset-80),offset).trimEnd().replace(/\s+/g,' ')
    // String.length and DOM Range offsets both count UTF-16 code units.
    return isCitation(mark,before,raw.charAt(offset+mark.length))?' '.repeat(mark.length):mark
  })
}
