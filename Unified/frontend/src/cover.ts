import type { Page } from './bridge'

// Image-only PDFs can store their OCR separately. In that case Preview has
// no source text and we can only use the saved translation as evidence.
export function isScannedCover(page:Page,translation:string) {
  if(page.number!==1 || !page.image || (!page.scanned && page.lines?.length))return false
  const source=page.text.trim()
  const text=(source || translation).normalize('NFKC').trim()
  if(!text || text.length>500 || text.split(/\r?\n/).length>24)return false
  if(/\b(?:abstract|keywords?|introduction|methods?|results?|discussion|references|contents|chapter|journal|doi|issn|this (?:study|paper|article))\b|초록|주제어|키워드|서론|연구 방법|연구 결과|참고문헌|목차|본 연구/i.test(text))return false
  if((text.match(/[\p{L}]{3,}[.!?。](?=\s|$)/gu)?.length??0)>=2 || /\S+(?:[ \t]+\S+){17,}[.!?。]/.test(text))return false
  const cues=[
    /\b(?:hand\s*book|textbook|encyclopedia|workbook|companion)\b|핸드북|교과서|백과사전/i,
    /\b(?:edition|(?:\d+(?:st|nd|rd|th)|first|second|third|fourth|fifth)\s+ed\.?)\b|(?:제\s*)?\d+\s*판|개정판/i,
    /\b(?:edited\s+by|editors?|eds\.)|편집자|편저|엮은이|엮음/i,
    /\b(?:isbn|university press|publishers?|publishing)\b|출판사|출판부/i
  ]
  return cues.filter(cue=>cue.test(text)).length>=2
}
