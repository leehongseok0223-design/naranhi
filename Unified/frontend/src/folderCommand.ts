import type {Batch} from './organize'

// Only direct requests in the user's own input can file papers. A question,
// a recommendation or a phrase in the model response cannot trigger a write.
export function isFolderCommand(input:string):boolean {
  const phrase=input.normalize('NFKC').toLowerCase().trim()
  const text=phrase.replace(/\s+/g,'').replace(/[.!~。]+$/u,'')
  if(!text || /[?？]|지마|지말|말고|하지않|없이|안해|금지|취소|삭제|제거|지워|추천|제안|예시|보여|설명|방법을|알려|어떻게|가능|시뮬레이션|미리보기|요약|비교|태그|메모|논문에서|파일탐색기|파인더|바탕화면/.test(text))return false
  if(/^(?:please\s+)?(?:file|organize|sort|classify|put|group)\b.+\bfolders?\b/.test(phrase))
    return !/\b(?:not|don't|without|suggest|explain|delete|remove|instead|desktop|finder)\b/.test(phrase)
  // A folder used as the source of evidence is not a destination.
  if(/(?:폴더|보관함|컬렉션)(?:에있는|안의|내의|에서|의).*(?:내용|주장|근거|요점|결과|한계|방법|대상|요인|쟁점|표본)/.test(text))return false
  const action=text.replace(/(?:해주세요|해줘요?|해주라|해줄래|해주실래요|해주십시오|해주셈|해주면좋겠어|해|하기|하자|부탁해요?|부탁합니다)$/,'')
  if(/폴더|컬렉션/.test(text)){
    return (action!==text&&/(?:분류|정리|생성|추가|배치|저장|등록)$/.test(action)) ||
      /(?:만들어|넣어|담아|묶어|나눠|나누어)(?:줘요?|주라|주세요|줄래|주실래요|주십시오)?$/.test(text)
  }
  return action!==text && /^(?:이거|이것|이걸|이|해당|선택한|선택된|현재|전체|미분류|보관함|논문|자료|문헌|목록|들|을|를|좀|다|전부|주제별|분야별|유형별|연도별|별로|로|자동으로)*분류$/.test(action)
}

export function destinations(batch:Batch){
  const counts=new Map<string,number>()
  for(const {before,after} of batch.edits){
    for(const id of after.organization.folderIDs){
      if(!before.organization.folderIDs.includes(id))counts.set(id,(counts.get(id)??0)+1)
    }
  }
  return counts
}
