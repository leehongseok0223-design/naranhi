// Keep the printed text for highlighting, selection and the player caption.
// Only the model receives expanded labels and spelled-out initialisms.
const labels=/(?:\bRQ\s*\d{1,2}[):.：）]?|\(?(?:[1-9]\d?|i{1,3}|iv|vi{0,3}|ix|x|[Ⅰ-Ⅹⅰ-ⅹ])[)）]|[①-⑳]|[1-9]\d?\.(?=\s))/giu
const roman=['','i','ii','iii','iv','v','vi','vii','viii','ix','x']
const ordinal=['','first','second','third','fourth','fifth','sixth','seventh','eighth','ninth','tenth']
const cardinal=['','one','two','three','four','five','six','seven','eight','nine','ten']
const korean=['','첫째','둘째','셋째','넷째','다섯째','여섯째','일곱째','여덟째','아홉째','열째']
const koreanQuestion=['','첫','두','세','네','다섯','여섯','일곱','여덟','아홉','열']
const letterNames='에이 비 씨 디 이 에프 지 에이치 아이 제이 케이 엘 엠 엔 오 피 큐 알 에스 티 유 브이 더블유 엑스 와이 지'.split(' ')

function numberLabels(raw:string,ko:boolean){
  return raw.replace(labels,(token,offset:number)=>{
    const before=raw.slice(Math.max(0,offset-100),offset)
    const next=raw.slice(offset+token.length,offset+token.length+18)
    if(before&&!/[\s:：,;，；]$/.test(before))return token
    const question=/^RQ/i.test(token)
    if(!question){
      if(!/^\s*[\p{L}“"‘'(\[]/u.test(next))return token
      if(/^\d+\.$/.test(token)&&before.trim()&&!/\n[ \t]*$/.test(before))return token
      if(token.startsWith('(')&&before.trim()&&!/(?:[:：,;，；\n]|\b(?:and|or)|및|또는)[ \t]*$/i.test(before))return token
      if(/[=<>≤≥±(（]\s*$/.test(before)||before.lastIndexOf('(')>before.lastIndexOf(')'))return token
    }
    const number=token.normalize('NFKC').toLowerCase().replace(/rq|[\s().:]/g,'')
    const n=Number(number)||roman.indexOf(number)
    if(n<1)return token
    const phrase=question
      ?ko?(koreanQuestion[n]?koreanQuestion[n]+' 번째 연구 질문':'연구 질문 '+n):'research question '+(cardinal[n]??n)
      :ko?(korean[n]??n+'번'):(ordinal[n]??'number '+n)
    const start=ko||before.trim()?phrase:phrase[0].toUpperCase()+phrase.slice(1)
    const pause=question&&!/[):.：）]$/.test(token)?'':','
    return start+pause+(next&&!/^[\s,.;:!?]/.test(next)&&pause?' ':'')
  })
}

const headings=/^(?:ABSTRACT|INTRODUCTION|METHODS?|RESULTS?|DISCUSSION|CONCLUSIONS?|KEYWORDS?|APPENDIX|TABLE|FIGURE|AND|THE|OF|IN|FOR|TO|ON|AS|OR|AN|WITH)$/
export function pronunciation(text:string,language:string,letterSpace=' '){
  const ko=language==='ko'||(language==='auto'&&/[가-힣]/.test(text))
  if(!ko&&language!=='en'&&language!=='auto')return text
  const spoken=numberLabels(text,ko)
  const title=!/[a-z가-힣]/.test(text)&&/[A-Z]{2,} [A-Z]{2,}/.test(text)
  return spoken.replace(/(?<![a-zA-Z0-9])[A-Z]{2,12}(?![a-zA-Z0-9])/g,(word,offset:number)=>{
    const parenthetical=/[(（]/.test(spoken[offset-1])&&/[)）]/.test(spoken[offset+word.length])
    const section=/^[IVXLCDM]+$/.test(word)&&/\b(?:section|chapter|part|table|figure|volume)\s+$/i.test(spoken.slice(Math.max(0,offset-24),offset))
    if(!parenthetical&&(headings.test(word)||title||section))return word
    return [...word].map(c=>ko?letterNames[c.charCodeAt(0)-65]:c).join(letterSpace)
  })
}

// The native bridge accepts at most 300 characters. Split the actual spoken
// copy after expanding it, independently of the sentence and its DOM range.
export function spokenParts(text:string,language:string){
  // Keep every letter of an initialism together across requests.
  const value=pronunciation(text,language,'\u00a0')
  const parts:string[]=[]
  const limit=280
  let start=0
  while(start<value.length){
    let end=Math.min(value.length,start+limit)
    if(end<value.length){
      // Prefer clauses. Avoid orphaning a word at the end of a sentence.
      const upper=Math.min(end,value.length-32)
      const floor=start+Math.floor(limit/2)
      for(const boundary of [/^(?:[;:]\s|[；：])/,/^(?:,\s|[，、])/,/^[ \t\r\n]/]){
        let cut=upper
        while(cut>floor&&!boundary.test(value.slice(cut-1,cut+1)))cut--
        if(cut>floor){end=cut;break}
      }
      if(/[\ud800-\udbff]/.test(value[end-1]))end--
    }
    const part=value.slice(start,end).trim().replace(/\u00a0/g,' ')
    if(part)parts.push(part)
    start=end
  }
  return parts
}

// PDFium can encode the printed discretionary hyphen as U+0002. In the
// reflowed view the line break has often already turned into a space.
// Change only the speech copy, after determining the range in the PDF.
const breakWord=/(\p{Script=Latin}{1,64})(?:[\u0002\u00ad][ \t]*(?:\r?\n[ \t]*)?|[-‐][ \t]*\r?\n[ \t]*|[-‐][ \t]+)(?=(\p{Script=Latin}+))/gu
export function speechText(text:string){
  return text.replace(breakWord,(_match,left:string,right:string)=>{
    if(/^(?:and|or|to|및)$/i.test(right))return left+'- '
    if(/^(?:self|well|cross|single|double|high|low)$/i.test(left)||
       /^(?:based|related|supported|mediated|oriented|specific|driven|regulation|regulated|regulatory|blind)$/i.test(right)||
       (/^meta$/i.test(left)&&/^analys(?:is|es)$/i.test(right))||
       (/^\p{Lu}+$/u.test(left)&&/^\p{Lu}/u.test(right)))return left+'-'
    return left
  }).replace(/[\u0002\u00ad]/g,'').replace(/\s+/g,' ').replace(/ +(?=[.,;:!?。！？])/g,'')
}

// Both halves have already passed the page's citation and margin filters.
// Join one unfinished clause, never a new heading or a numbered item.
export function continuedSentence(left:string,right:string,splitWord=false){
  if(!left||!right||!/[.!?。！？…]["'”’」』)\]]*$/.test(right))return
  if(/[.!?。！？…:：]["'”’」』)\]]*$/.test(left)||/^(?:RQ\s*\d|\(?[ivx]+\)|[①-⑳])/i.test(right))return
  if(/^[a-z]/.test(right)&&/[A-Za-z,;’')\-‐]$/.test(left)){
    if(splitWord||/[-‐]$/.test(left))return speechText(left.replace(/[-‐]$/,'')+'\u0002\n'+right)
    return left+' '+right
  }
  if(/^[가-힣]/.test(right)&&/[가-힣,]$/.test(left)){
    // Page-local translations sometimes repeat a determiner on both pages.
    if(/^(이|그|해당)$/.test(left)&&right.startsWith(left+' '))return right
    if(/(?:[은는이가을를에의와과며고해한될된던할인로서도적,]|모두|함께|또한|위해|수|두|새|대한|통해)$/.test(left)){
      return left+' '+right
    }
  }
}
