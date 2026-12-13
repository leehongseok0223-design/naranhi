import {collectedMemos} from './notebook.mjs'
const $=id=>document.getElementById(id)
const text=(tag,value)=>{
 const e=document.createElement(tag)
 e.textContent=value
 return e
}
export function findDOI(value){
 let doi=String(value).match(/\b10\.\d{4,9}\/[a-z0-9._;()/:+-]+/i)?.[0].replace(/[.,;:]+$/,'')||''
 if(doi.endsWith(')')&&doi.split(')').length>doi.split('(').length)doi=doi.slice(0,-1)
 return doi.endsWith('/')?'':doi
}
export function audit(papers){
 const duplicates=new Map()
 const rows=papers.map((paper,index)=>{
  const info=paper.info||{},missing=[]
  for(const [key,label] of Object.entries({title:'제목',author:'저자',year:'연도',journal:'학술지',doi:'DOI'})){
   if(!info[key]?.trim())missing.push(label)
  }
  const doi=findDOI(info.doi),flags=[]
  if(missing.length)flags.push('누락 · '+missing.join(', '))
  if(info.doi&&doi!==info.doi)flags.push('DOI 형식 확인')
  const keys=[]
  const title=info.title?.normalize('NFKC').toLowerCase().replace(/[\s\p{P}]+/gu,'')
  if(doi)keys.push('DOI '+doi.toLowerCase())
  if(title)keys.push('제목 '+title)
  for(const key of keys){
   if(!duplicates.has(key))duplicates.set(key,[])
   duplicates.get(key).push(index+1)
  }
  return {paper,flags,keys,index:index+1}
 })
 for(const row of rows){
  for(const key of row.keys){
   const group=duplicates.get(key)
   if(group.length>1)row.flags.push(key.split(' ')[0]+' 중복 후보 · '+group.slice(0,5).join(', ')+(group.length>5?' 외':'')+'번')
  }
 }
 return rows
}

// Collapse field delimiters before guarding formula prefixes, including fullwidth symbols.
export function tsvCell(value){
 const field=String(value??'').replace(/[\x00-\x1f\x7f\u2028\u2029]+/g,' ').replace(/^[\s\p{Cf}]+/u,'').trimEnd()
 return /^[=+@\-＝＋＠－"]/.test(field)?"'"+field:field
}
const line=fields=>fields.map(tsvCell).join('\t')+'\r\n'
export async function reviewTSV(rows,criteria,decisions,read){
 const parts=['\uFEFF',line(['연구 질문','포함 기준','제외 기준','번호','PDF 파일명','PDF SHA-256','제목','저자','연도','학술지','DOI 후보','인용 점검','판단','검토 메모·제외 사유','논문 메모','PDF 쪽','근거 유형','발췌 또는 영역 위치'])]
 for(const {paper:p,flags,index} of rows){
  const info=p.info||{},d=decisions.get(p.id)
  const notes=await read(p.id+'-notes',{memo:'',clips:[]})
  const common=[...criteria,index,p.title,p.id,info.title,info.author,info.year,info.journal,info.doi,flags.join(' / '),d.decision,d.note,collectedMemos(notes)]
  if(!notes.clips.length)parts.push(line([...common,'','저장한 근거 없음','']))
  for(const c of notes.clips){
   const page=Number.isInteger(c.page)&&c.page>0&&c.page<=p.count?c.page:'쪽수 확인 필요'
   const evidence=c.image?['left','top','width','height'].map(k=>k+'='+(c.box?.[k]||'?')).join(' '):c.text
   parts.push(line([...common,page,c.image?'원문 영역 위치':'번역문 발췌',evidence]))
   // Keep the source and decision on every row, long paper notes only on the first.
   common[13]='';common[14]=''
  }
 }
 return parts.join('')
}

export function setupReview({filtered,read}){
 const decisions=new Map(),dialog=$('review'),save=$('saveReview'),status=$('reviewStatus')
 let rows=[]
 const count=()=>{
  const included=rows.filter(r=>decisions.get(r.paper.id).decision==='포함').length
  const excluded=rows.filter(r=>decisions.get(r.paper.id).decision==='제외').length
  const duplicate=rows.filter(r=>r.flags.some(f=>f.includes('중복 후보'))).length
  $('reviewCount').textContent='현재 목록 PDF '+rows.length+'편 · 중복 후보 '+duplicate+'편 · 포함 '+included+'편 · 제외 '+excluded+'편 · 보류 '+(rows.length-included-excluded)+'편'
 }
 $('research').onclick=()=>{
  rows=audit(filtered())
  status.textContent=''
  $('reviewRows').replaceChildren()
  for(const {paper:p,flags,index} of rows){
   if(!decisions.has(p.id))decisions.set(p.id,{decision:'보류',note:''})
   const d=decisions.get(p.id),tr=text('tr',''),heading=text('th',index+'. '+(p.info?.title||p.title))
   heading.scope='row'
   heading.append(text('small',[p.info?.author,p.info?.doi].filter(Boolean).join(' · ')))
   const checks=text('td',flags.join('\n')||'누락 없음')
   const decision=text('select',''),note=text('textarea','')
   decision.setAttribute('aria-label',index+'번 판단')
   note.setAttribute('aria-label',index+'번 검토 메모와 제외 사유')
   for(const name of ['보류','포함','제외'])decision.add(new Option(name,name))
   decision.value=d.decision
   note.value=d.note
   decision.onchange=()=>{d.decision=decision.value;count();note.setCustomValidity('')}
   note.oninput=()=>{d.note=note.value;note.setCustomValidity('')}
   tr.append(heading,checks)
   for(const field of [decision,note]){const cell=text('td','');cell.append(field);tr.append(cell)}
   $('reviewRows').append(tr)
  }
  count()
  dialog.showModal()
 }
 $('closeReview').onclick=()=>dialog.close()
 dialog.oncancel=e=>{if(save.disabled)e.preventDefault()}
 dialog.onclose=()=>{rows=[];$('reviewRows').replaceChildren()}
 save.onclick=async()=>{
  const criteria=['question','includeCriteria','excludeCriteria'].map(id=>$(id).value)
  const snapshot=new Map()
  for(const r of rows){
   const d=decisions.get(r.paper.id)
   if(d.decision==='제외'&&!d.note.trim()){
    const note=$('reviewRows').rows[r.index-1].querySelector('textarea')
    note.setCustomValidity('제외 사유를 적어 주세요.');note.reportValidity();return
   }
   snapshot.set(r.paper.id,{...d})
  }
  status.textContent='근거를 확인하고 있습니다…'
  save.disabled=$('closeReview').disabled=true
  try{
   const data=await reviewTSV(rows,criteria,snapshot,read)
   const a=text('a','')
   a.href=URL.createObjectURL(new Blob([data],{type:'text/tab-separated-values;charset=utf-8'}))
   a.download='나란히-문헌검토.tsv';a.click()
   setTimeout(()=>URL.revokeObjectURL(a.href),30000)
   status.textContent=rows.length+'편의 검토표를 만들었습니다.'
  }catch{status.textContent='근거를 읽지 못했습니다. 보관함을 확인하세요.'}
  finally{save.disabled=$('closeReview').disabled=false}
 }
 return id=>decisions.delete(id)
}
