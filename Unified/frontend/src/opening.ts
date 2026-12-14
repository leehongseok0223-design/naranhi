import type {Box} from './layout'

export const frontLabel=/^(?:[■▪◆●]\s*)?(?:핵심어|주제어|키워드|초록|국문초록|요약|key\s*words?|index terms|abstract)(?:[：:]|(?=\s|$))/i
const keywords=/^(핵심어|주제어|키워드|key\s*words?|index terms)(?=[:：\s]|$)/i
const abstract=/^[■▪◆●\s]*(?:초록|국문초록|요약|abstract)(?=[:：\s]|$)/i
const contact=/\s+(?=(?:이메일|e-?mail)\s*[:：]\s*\S+@)/i

// A publisher may indent just the first keyword line. Keep all rows in
// the same column, using the abstract's left edge as a verified boundary.
export function openingBoxes(blocks:Box[],number:number){
  if(number!==1)return blocks
  const key=blocks.findIndex(b=>keywords.test(b.translation))
  const abs=blocks.findIndex((b,i)=>i>key&&abstract.test(b.translation))
  if(key<1||abs<=key||abs-key>5)return blocks
  const anchor=blocks[abs]
  const terms=blocks.slice(key,abs)
  const align=terms.every(b=>!b.rows[0].tab&&b.x>=anchor.x-1&&b.x-anchor.x<b.size*7&&
    b.x+b.width<=anchor.x+anchor.width+b.size&&b.y<anchor.y)
  return blocks.map((b,i)=>{
    if(i<key&&b.rows.length>1&&contact.test(b.translation)&&!b.rows[0].tab)
      return {...b,translation:b.translation.replace(contact,'\n')}
    if(align&&i>=key&&i<abs)
      return {...b,x:anchor.x,width:b.width+b.x-anchor.x,indent:0,centered:false,keyword:true}
    return b
  })
}
