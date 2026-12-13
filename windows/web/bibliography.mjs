import {findDOI} from './research.mjs'
const $=id=>document.getElementById(id)
const clean=record=>Object.fromEntries(Object.entries(record).filter(([,value])=>typeof value==='string'&&value.trim()))
export function fromRIS(text){
 const r={}
 for(const line of text.split(/\r?\n/)){
  const pair=line.trim().match(/^([A-Z0-9]{2})\s*-\s*(.+)$/)
  if(!pair)continue
  const [,key,value]=pair
  if(key==='TY'&&r.TY)break
  ;(r[key]??=[]).push(value)
 }
 const get=k=>r[k]?.[0]
 return clean({title:get('TI')||get('T1'),author:(r.AU||r.A1)?.join('; '),journal:get('JO')||get('JF')||get('T2')||get('JA'),
 year:(get('PY')||get('Y1')||get('DA'))?.slice(0,4),volume:get('VL'),issue:get('IS'),pages:[get('SP'),get('EP')].filter(Boolean).join('–'),
 doi:findDOI(get('DO')||get('UR')),abstract:get('AB')?.slice(0,12000),tags:r.KW?.join(', '),kci:text.match(/\bART\d{8,12}\b/i)?.[0]?.toUpperCase()})
}
export function fromCrossref(r){
 return clean({title:r.title?.[0],author:r.author?.map(a=>a.name||[a.family,a.given].filter(Boolean).join(', ')).join('; '),
 year:String(r['published-print']?.['date-parts']?.[0]?.[0]||r.issued?.['date-parts']?.[0]?.[0]||''),journal:r['container-title']?.[0],volume:r.volume,issue:r.issue,pages:r.page||r['article-number'],doi:r.DOI,source:'Crossref'})
}
export function firstPageInfo(text){
 const info={kci:text.match(/\bART\d{8,12}\b/i)?.[0]?.toUpperCase()}
 const top=text.slice(0,1200).replace(/ +/g,' ')
 const serial=text.match(/(?:^|\n)[ \t]*([^\n]{2,145}?)[, ]+(\d{1,4})(?:\((\d+)\))?\s*\(((?:19|20)\d\d)\)\s*[,.:]?\s*([eE]?\d+(?:\s*[-–−]\s*\d+)?)(?=\s|[.,]|$)/)
 if(serial)return clean({...info,journal:serial[1].trim().replace(/,$/,''),volume:serial[2],issue:serial[3],year:serial[4],pages:serial[5].replace(/\s*[-−]\s*/,'–')})
 const head=top.match(/([^\n]{2,120}?)\s*\(?((?:19|20)\d\d)\s*\)?\s*[.,]?\s*(?:제\s*|Vol\.?\s*)?(\d+)\s*(?:권|[,(])?\s*(?:(?:제\s*|No\.?\s*)?(\d+)\s*[호)]?)?\s*[:,.]\s*(?:pp?\.?\s*)?(\d+)\s*[-–~−]\s*(\d+)/i)
 if(head)Object.assign(info,{journal:head[1].trim().replace(/[,.\s]+$/,''),year:head[2],volume:head[3],issue:head[4],pages:head[5]+'–'+head[6]})
 return clean(info)
}
export function reference(p){
 const i=p.info||{}
 const names=i.author?.split(';').map(s=>s.trim().replace(/^([^,]+),\s*(.+)$/,(_,last,first)=>last+', '+first.split(/\s+/).map(w=>w[0]+'.').join(' ')))||[]
 const authors=names.length>1?names.slice(0,-1).join(', ')+', & '+names.at(-1):names[0]
 const journal=[i.journal,(i.volume||'')+(i.issue?'('+i.issue+')':''),i.pages].filter(Boolean).join(', ')
 return [authors&&authors.replace(/\.$/,'')+'.','('+(i.year||'n.d.')+').',(i.title||p.title).replace(/\.$/,'')+'.',journal&&journal+'.',i.doi&&'https://doi.org/'+i.doi].filter(Boolean).join(' ')
}
const labels={title:'제목',author:'저자',year:'발행 연도',journal:'학술지',volume:'권',issue:'호',pages:'쪽',doi:'DOI',kci:'KCI',abstract:'초록',tags:'태그'}
export function differences(info,record){
 return Object.keys(labels).filter(k=>record[k]&&record[k]!==info[k]).map(key=>({
  key,label:labels[key],old:info[key]||'',value:record[key],checked:!info[key]
 }))
}
export function citation(p,narrative=false){
 const {author='',year='n.d.'}=p.info||{}
 const names=author.split(';').map(a=>a.trim().split(',')[0].trim()).filter(Boolean)
 if(!names.length)return ''
 const who=names.length>2?names[0]+' et al.':names.join(narrative?' and ':' & ')
 return narrative?who+' ('+(year||'n.d.')+')':'('+who+', '+(year||'n.d.')+')'
}
function compareRecord(p,record,hits,back,apply){
 const fields=differences(p.info||{},record)
 const create=(tag,text)=>{const node=document.createElement(tag);node.textContent=text;return node}
 const header=create('h3','서지정보 비교')
 const list=create('div','');list.className='bibComparison'
 const legend=create('div','')
 legend.className='bibLegend'
 legend.append(create('span','항목'),create('span','현재 정보'),create('span','조회 결과'))
 const changes=new Map()
 const conflict=fields.some(f=>f.key==='doi'&&f.old&&f.old.toLowerCase()!==f.value.toLowerCase())
 const hint=create('p',conflict?'DOI가 다릅니다. 같은 논문인지 확인한 뒤 바꿀 항목을 선택하세요.':fields.length?'빈 항목만 미리 선택했습니다. 체크한 값만 적용합니다.':'이미 같은 서지정보입니다.')
 if(conflict)hint.className='error'
 const submit=create('button','선택한 항목 적용'),cancel=create('button','목록으로')
 submit.className='strong';cancel.onclick=back
 function update(){submit.disabled=!changes.size}
 for(const f of fields){
  const row=create('label',''),box=document.createElement('input')
  box.type='checkbox';box.checked=f.checked&&!conflict
  box.setAttribute('aria-label',f.label+' 적용')
  box.onchange=()=>{if(box.checked)changes.set(f.key,f.value);else changes.delete(f.key);update()}
  box.onchange()
  row.append(box,create('strong',f.label),create('span',f.old||'비어 있음'),create('span',f.value))
  list.append(row)
 }
 submit.onclick=async()=>{
  submit.disabled=true
  try{
   await apply({...Object.fromEntries(changes),source:record.source})
   $('bibDialog').close()
  }catch{hint.textContent='저장에 실패했습니다. 다시 시도하세요.';update()}
 }
 update()
 const actions=create('div','');actions.className='row';actions.append(cancel,submit)
 hits.replaceChildren(header,hint,legend,list,actions)
}
export function lookup(p,api,apply){
 const dialog=$('bibDialog'),query=$('bibQuery'),hits=$('bibHits')
 let round=0
 query.value=p.info?.kci||p.info?.doi||p.info?.title||p.title.replace(/\.pdf$/i,'')
 hits.replaceChildren()
 const show=records=>{
  hits.replaceChildren()
  for(const record of records.filter(r=>r.title)){
   const button=document.createElement('button')
   button.textContent=record.source+' · '+reference({info:record})+'\n서지정보 비교'
   button.onclick=()=>compareRecord(p,record,hits,()=>show(records),apply)
   hits.append(button)
  }
  if(!hits.childElementCount)hits.textContent='일치하는 서지가 없습니다. 제목 또는 RIS 파일로 다시 확인하세요.'
 }
 $('bibForm').onsubmit=async e=>{
  e.preventDefault()
  const value=query.value.trim(),id=value.match(/\bART\d{8,12}\b/i)?.[0]?.toUpperCase(),seq=++round
  hits.textContent='조회 중…'
  try{
   const doi=findDOI(value)
   const data=await (await api(id?'kci':'search','',id||doi||value)).json()
   if(seq!==round)return
   show(id?[{...fromRIS(data),kci:id,source:'KCI'}]:data.message.items.map(fromCrossref).filter(r=>!doi||r.doi?.toLowerCase()===doi.toLowerCase()))
  }catch(err){if(seq===round)hits.textContent=id?'KCI 응답을 확인할 수 없습니다. KCI에서 저장한 RIS 파일을 선택하세요.':err.message}
 }
 $('risFile').onchange=async e=>{
  const file=e.target.files[0];e.target.value=''
  if(!file)return
  const seq=++round
  if(file.size>2e6){hits.textContent='2MB 이하의 RIS 파일을 선택하세요.';return}
  const bytes=await file.arrayBuffer()
  let text=new TextDecoder().decode(bytes)
  if(text.includes('\uFFFD'))text=new TextDecoder('euc-kr').decode(bytes)
  if(seq===round)show([{...fromRIS(text),source:'RIS'}])
 }
 dialog.onclose=()=>round++
 dialog.showModal()
}
