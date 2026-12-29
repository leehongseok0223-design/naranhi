export type PairBlock = {start:number,end:number,first:number,last:number}
// Each block links a half-open range of PDF sentences to a range in
// the translation. Never drop unmatched captions, headings or footnotes.
export function readingOrder(originals:number,translations:number,blocks:PairBlock[]){
  const result:{side:'original'|'translated',index:number}[]=[]
  let source=0,target=0
  function add(end:number,last:number){
    // When the translator merged or divided sentences, keep the whole
    // paragraph in each language rather than inventing sentence matches.
    const alternate=end-source===last-target
    while(source<end){
      result.push({side:'original',index:source++})
      if(alternate)result.push({side:'translated',index:target++})
    }
    while(target<last)result.push({side:'translated',index:target++})
  }
  for(const b of blocks){
    if(b.start<source || b.first<target || b.end>originals || b.last>translations ||
       b.end<=b.start || b.last<=b.first)continue
    add(b.start,b.first)
    add(b.end,b.last)
  }
  add(originals,translations)
  return result
}
