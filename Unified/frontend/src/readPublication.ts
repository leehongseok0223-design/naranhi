// Detect publication details on the printed lines, before splitting sentences
// at periods in journal abbreviations. Normalize only the matching copy.
const journal=/(?:\((?:19|20)\d\d\)\s*,?\s*(?:제\s*)?\d{1,4}(?:\s*\(\d+\)|\s*권(?:\s*(?:제\s*)?\d+\s*호)?)?\s*[:,]|\d{1,4}\s*\((?:19|20)\d\d\))\s*\d{1,6}\s*[-‐‑‒–—−~]\s*\d{1,6}\s*(?:쪽)?\.?$/u
const doi=/(?:\bdoi\s*[:：]?\s*)?(?:(?:https?:\/\/)?(?:dx\.)?doi\s*\.\s*org\s*\/\s*)?\b10\.\s*\d{4,9}\s*\/\s*[^\s<>"，。]*[a-z0-9_/)]/gi
const publisher=/^(?:springer(?:\s*nature)?|스프링거(?:\s*네이처)?|elsevier|wiley(?:-blackwell)?|taylor\s*&\s*francis)[®™]?$/i
const rights=/^(?:©|\(c\)|(?:copyright|저작권)\s*(?:©|\(c\)|[:：]|(?=\d))|#\s*(?:the authors?|저자))\s*.{0,120}(?:19|20)\d\d\b/i
const history=/^(?:[/|·;]\s*)?(?:received(?: in revised form)?|revised|accepted|published(?: online)?|available online|online publication|(?:논문\s*)?(?:투고|접수|수정|심사|채택|승인|게재(?:\s*(?:승인|확정))?|(?:온라인\s*)?(?:출판|공개|발행|게재))\s*(?:일자|일)?)\s*:?\s*/i
const date=/^(?:\d{1,2}\s+[a-z]{3,9}\.?\s+(?:19|20)\d\d|[a-z]{3,9}\.?\s+\d{1,2},?\s+(?:19|20)\d\d|(?:19|20)\d\d\s*[.년/-]\s*\d{1,2}\s*[.월/-]\s*\d{1,2})/i
const contactLabel=/^(?:correspond(?:ing author|ence(?: to)?)|교신\s*저자|연락처|e-?mail(?: address)?|이메일|전자우편)\s*:?\s*/i
const email=/[\w.+%-]{1,64}\s*@\s*[\w.-]+\.[a-z]{2,}/i
const name=/^(?:\p{Lu}[\p{L}\p{M}.’'-]*\s+(?:(?:de|da|van|von|del|la)\s+)?){1,5}\p{Lu}[\p{L}\p{M}’'-]+$|^[가-힣]{2,5}(?: [가-힣]{1,5}){0,3}$/u

// Raised affiliation numbers, ORCID icons and name separators can each
// start a new PDF run. A byline must consist entirely of names and markers.
const separator=/[·•∙⋅‧]/
const affiliation=/\s*(?:\d{1,2}(?:\s*,\s*\d{1,2})*)?[*†‡]*$/
function bylinePart(key:string){
  const parts=key.replace(/(?:\biD\b|ORCID(?: iD)?)/g,'').split(separator).map(s=>s.trim()).filter(Boolean)
  if(!parts.length||key.length>900)return false
  return parts.every(part=>{
    const person=part.replace(affiliation,'').trim()
    return name.test(person)&&(!/^[가-힣 ]+$/.test(person)||person.length<=7)
  })
}

function authorNote(line:string){
  return /^extended author information(?: is)? available on the last page of (?:the|this) article[.。]?$/i.test(line)||
    (/저자.{0,32}정보/.test(line)&&/마지막\s*(?:쪽|페이지|장)/.test(line))
}

function publicationLine(line:string){
  if(!line||line.length>450)return false
  if(/^(?:vol\.?|권)\s*:\s*\(\d{8,12}\)$/i.test(line))return true
  if(journal.test(line)||publisher.test(line)||authorNote(line)||rights.test(line))return true
  if(/^(?:author(?:s and|s?['’])? affiliations(?: and contact)?|저자 소속 및 연락처)[.。]?$/i.test(line))return true
  if((contactLabel.test(line)||/^[\u2709\uf02a]/u.test(line))&&name.test(contactName(line)))return true
  // Hyperlink styling can separate the host and the identifier into
  // different PDF text runs, with no shared paragraph.
  if(/^(?:https?:\/\/)?(?:dx\.)?doi\.org\/?$/i.test(line))return true
  const label=history.exec(line)
  return !!label&&date.test(line.slice(label[0].length))
}

function contactName(line:string){
  return line.replace(/^[^\p{L}\p{N}]+/u,'').replace(contactLabel,'').replace(/[\s*†‡¹²³\d]+$/u,'')
}

function blank(text:string){return ' '.repeat(text.length)}

export function maskPublication(blocks:string[]){
  const groups=blocks.map(block=>block.split('\n').map(text=>{
    const key=text.normalize('NFKC').replace(/[\u00ad\u200b-\u200d\ufeff]/g,'').replace(/\s+/g,' ').trim()
    // A translated block can contain both the masthead and a DOI. Leave
    // any adjacent title or prose intact when removing just the link.
    const body=key.replace(doi,'').trim()
    return {text,key,skip:publicationLine(body)||(!body&&!!key),spoken:body===key?text:text.replace(doi,blank)}
  }))
  // The contact name and address are often separate PDF runs, sometimes
  // even in different paragraphs. Only look one nonempty line back.
  const rows=groups.flat().filter(r=>r.key)
  rows.forEach((row,i)=>{
    const {key}=row,prior=rows[i-1]
    if(separator.test(key)&&bylinePart(key)){
      const linked=/^(?:iD\s*)?[·•∙⋅‧]/.test(key)&&prior&&bylinePart(prior.key)
      if(linked||/\d|\biD\b|ORCID/.test(key)||history.test(rows[i+1]?.key??'')){
        row.skip=true
        if(linked)prior.skip=true
      }
    }
    if(prior&&!prior.skip){
      if(/^doi\s*:?$/i.test(prior.key)&&/^10\.\d{4,9}\//.test(key))prior.skip=true
      if(/^\((?:19|20)\d\d\)/.test(key)&&journal.test(key)&&
        /\b(?:journal|intern\.|j\.|rev\.)|학술지|저널/i.test(prior.key))prior.skip=true
      // Some translated layouts omit the email but keep the name just
      // above the publisher's short note about the corresponding author.
      if(authorNote(key)&&name.test(contactName(prior.key)))prior.skip=true
      if(!row.skip&&/^(?:extended author|.{0,16}저자)/i.test(prior.key)&&authorNote(prior.key+' '+key))prior.skip=row.skip=true
      if(history.test(prior.key)&&!prior.key.replace(history,'')&&date.test(key))prior.skip=row.skip=true
    }
    if(!key.includes('@'))return
    const address=key.match(email)?.[0]
    if(!address)return
    const rest=contactName(key.replace(address,'').replace(/[\s<>(),;:.]+$/,''))
    if(rest&&!name.test(rest)){
      row.spoken=row.spoken.replace(email,blank)
      return
    }
    row.skip=true
    if(!rest&&prior&&name.test(contactName(prior.key)))prior.skip=true
  })
  // Keep UTF-16 offsets identical to the DOM, including inter-line breaks.
  return groups.map(group=>group.map(r=>r.skip?blank(r.text):r.spoken).join('\n'))
}
