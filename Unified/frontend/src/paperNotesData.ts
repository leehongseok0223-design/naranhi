export const fields=['연구 목적','연구 방법','주요 결과','한계와 시사점','내 생각'] as const
export type Field=typeof fields[number]
export type Excerpt={page:number,side:'original'|'translated',text:string}
export type Notes={fields:Partial<Record<Field,string>>,quotes:Excerpt[]}
export type Review={paperNotes?:Notes,[key:string]:unknown}

export function readReview(body:string):Review{
  if(!body)return {}
  const record=JSON.parse(body)
  if(!record||typeof record!=='object'||Array.isArray(record))throw Error()
  if(!('paperNotes' in record))return record
  const note=record.paperNotes
  if(!note?.fields||typeof note.fields!=='object'||Array.isArray(note.fields)||
    Object.values(note.fields).some(x=>typeof x!=='string')||!Array.isArray(note.quotes)||
    note.quotes.some((q:Excerpt)=>!Number.isInteger(q?.page)||q.page<1||
      !['original','translated'].includes(q.side)||typeof q.text!=='string'))throw Error()
  return record
}

export const draftPrompt='제공된 원문에서 이 논문의 연구 질문과 결론을 확인하고 한국어로 요약하세요. answer 문자열 안에서 각 항목을 새 줄에 [연구 목적], [연구 방법], [주요 결과], [한계와 시사점] 순으로 시작하고 각각 한두 문장으로 쓰세요. 연구 방법에는 대상, 표본 수, 연구 설계와 분석 방법을, 주요 결과에는 원문에 있는 수치를 포함하세요. 근거가 없는 항목은 확인 불가로 쓰고 추측하지 마세요. 각 항목을 뒷받침하는 정확한 원문 구절을 sources에 넣으세요. 쪽수는 직접 생성하지 마세요.'

export function draftNotes(answer:string,sources:{id:string,page:number,text:string}[],id:string,pages:number):Notes{
  const quotes:Excerpt[]=sources.filter(s=>s.id===id&&Number.isInteger(s.page)&&s.page>0&&s.page<=pages&&s.text.trim())
    .map(s=>({page:s.page,side:'original',text:s.text.trim()}))
  if(!quotes.length)throw Error('원문과 일치하는 근거를 찾지 못해 초안을 보류했습니다.')
  const data:Notes['fields']={}
  const lines=answer.replace(/\*\*/g,'').split('\n')
  let field:Field|undefined
  for(const line of lines){
    const label=line.match(/^\s*(?:#+\s*|[-•]\s*|\d+[.)]\s*)?\[?(연구 목적|연구 방법|주요 결과|한계와 시사점|내 생각)(?:\]\s*[:：]?|[:：]|\s*$)\s*(.*)$/)
    if(label)field=label[1] as Field
    if(!field||field==='내 생각')continue
    const value=(label?label[2]:line).trim()
    if(value)data[field]=[data[field],value].filter(Boolean).join('\n')
  }
  if(!Object.keys(data).length)throw Error('항목을 구분할 수 없어 초안을 적용하지 않았습니다. 다시 시도해 주세요.')
  return {fields:data,quotes}
}

export function fillBlanks(current:Notes,draft:Notes):Notes{
  const next={...current.fields}
  for(const name of fields)if(name!=='내 생각'&&!next[name]?.trim()&&draft.fields[name])next[name]=draft.fields[name]
  const quotes=[...current.quotes]
  for(const q of draft.quotes){
    if(!quotes.some(x=>x.text===q.text&&x.page===q.page&&x.side===q.side))quotes.push(q)
  }
  return {...current,fields:next,quotes}
}

export function noteText(title:string,notes:Notes,meta?:{authors:string,year:string,journal:string,doi:string}){
  const output=['# '+title.replace(/\s+/g,' ')]
  if(meta){
    const info=[meta.authors,meta.year,meta.journal,meta.doi&&'DOI '+meta.doi].filter(Boolean)
    if(info.length)output.push(info.join(' · ').replace(/\s+/g,' '))
  }
  for(const name of fields){
    const value=notes.fields[name]?.trim()
    if(value)output.push('## '+name,value)
  }
  if(notes.quotes.length)output.push('## 근거 문장',...notes.quotes.map(q=>
    '> '+q.page+'쪽 · '+(q.side==='original'?'원문':'번역')+'  \n> '+q.text.replace(/\r?\n/g,'\n> ')))
  return output.join('\n\n')+'\n'
}
