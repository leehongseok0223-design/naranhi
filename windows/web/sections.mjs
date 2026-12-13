const compact=text=>text.normalize('NFKC').toLowerCase().replace(/[\s\p{P}]/gu,'')
export function section(text){
 const title=compact(text).replace(/^\d+/,'')
 if(/^(?:references(?:andnotes)?|bibliography|workscited|literaturecited|참고문헌|참고자료|인용문헌)$/.test(title))return 'references'
 if(/^(?:appendix|appendices|supplementary (?:material|information)|author biographies|부록|보충자료)(?:\b|\s|[.:]|$)/i.test(text.trim()))return 'body'
 return ''
}

function venue(b,boxes,journal){
 const name=compact(b.text)
 if(!name)return false
 if(journal&&name===compact(journal))return true
 if(b.rows>2||b.text.length>180)return false
 if(/(?:학회(?:지|보)?|학술대회|학술지|학회논문지|협회지)$/.test(name))return true
 if(/^(?:(?:the|annual|international|world|american|european|korean|\d+(?:st|nd|rd|th))\s+)*(?:journal of|proceedings of|conference on|society (?:of|for)|association (?:of|for)|symposium on|transactions on)\b/i.test(b.text))return true
 if(b.y>.21)return false
 return name.startsWith('journalhomepage')||/\b(?:Journal|Conference|Symposium|Congress|Society|Association|Proceedings|ISSN|ScienceDirect)\b/.test(b.text)&&!/[.!?]$/.test(b.text.trim())||
  boxes.some(a=>a!==b&&a.y<.21&&(
   (compact(a.text).startsWith('journalhomepage')&&b.y<a.y&&a.y-b.y<.065)||
   (name.length>=6&&compact(a.text).startsWith(name)&&/\b(?:19|20)\d\d\b/.test(a.text))))
}

// Keep reference entries across page breaks until a new section begins.
export function preserveOriginal(boxes,{journal='',references=false}={}){
 const heading=boxes.some(b=>section(b.text)==='references')
 if(!heading&&boxes.filter(b=>/10\.\d{4,9}\/|doi\.org\//i.test(b.text)).length>=6)references=true
 return boxes.map(b=>{
  const part=section(b.text)
  if(part)references=part==='references'
  if(references)return {...b,keep:true,reference:true}
  return venue(b,boxes,journal)?{...b,keep:true}:b
 })
}
