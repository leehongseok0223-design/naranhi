import CSL from './csl/citeproc.mjs'

export const styles=[
 ['apa','APA 7판'],['apa-6th-edition','APA 6판'],['modern-language-association','MLA 9판'],
 ['chicago-author-date','Chicago 18판 · 저자–연도'],['chicago-notes-bibliography','Chicago 18판 · 각주'],
 ['chicago-notes-bibliography-17th-edition','Chicago 17판 · 각주'],
 ['harvard-cite-them-right','Harvard · Cite Them Right 12판'],['elsevier-harvard','Elsevier Harvard'],
 ['ieee','IEEE'],['nlm-citation-sequence','Vancouver'],['nlm-citation-sequence-brackets','Vancouver · 대괄호'],
 ['american-medical-association','AMA 11판'],['american-chemical-society','ACS'],
 ['american-sociological-association','ASA'],['nature','Nature'],['science','Science']
]
function person(name){
 const [family,given]=name.split(/\s*,\s*/)
 if(given)return {family,given}
 if(/[가-힣一-龥]|(?:University|Association|Institute|Organization|Group|Committee|Agency)\b/.test(name))return {literal:name}
 const words=name.split(/\s+/)
 return words.length>1?{family:words.pop(),given:words.join(' ')}:{literal:name}
}
export function cite(p,id,xml,locales,page=''){
 const i=p.info||{},author=(i.author||'').split(';').map(x=>x.trim()).filter(Boolean).map(person)
 const item={id:'paper',type:'article-journal',title:i.title||p.title,author,
  'container-title':i.journal,volume:i.volume,issue:i.issue,DOI:i.doi?.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i,'')}
 if(i.pages)item[id==='apa'&&/^(?:e\d+|\d{5,})$/i.test(i.pages)?'number':'page']=i.pages
 if(/^\d{4}$/.test(i.year))item.issued={'date-parts':[[Number(i.year)]]}
 const engine=new CSL.Engine({retrieveItem:()=>item,retrieveLocale:lang=>locales[lang]||locales['en-US']},xml)
 engine.setOutputFormat('text')
 engine.updateItems([item.id])
 const cluster=opts=>engine.makeCitationCluster([{id:item.id,...opts}]).trim()
 const where=page?{locator:page,label:'page'}:{}
 const inline=cluster(where)
 const note=/<style\b[^>]*class="note"/.test(xml)
 const numeric=/<category\s+citation-format="numeric"/.test(xml)
 const variants=[[note?'각주':numeric?'번호형':'괄호형',inline]]
 if(!note&&!numeric&&author.length){
  const who=cluster({'author-only':true}).replace(/ & /g,' and ')
  const rest=cluster({...where,'suppress-author':true}).replace('[NO_PRINTED_FORM]','')
  if(who&&who!==inline)variants.push(['서술형',[who,rest].filter(Boolean).join(' ')])
 }
 const bib=engine.makeBibliography()
 if(bib){
  engine.setOutputFormat('html')
  const html=engine.makeBibliography()[1][0].replace(/<(?!\/?(?:i|b|sup|sub)>)[^>]*>/gi,'').trim()
  variants.push(['참고문헌',bib[1][0].trim(),html])
 }
 return variants
}

export async function copyCitation([,value,html]){
 if(html&&globalThis.ClipboardItem&&navigator.clipboard.write){
  try{
   await navigator.clipboard.write([new ClipboardItem({
    'text/plain':new Blob([value],{type:'text/plain'}),
    'text/html':new Blob([html],{type:'text/html'})
   })])
   return
  }catch{ /* Text-only clipboard clients can still receive the citation. */ }
 }
 await navigator.clipboard.writeText(value)
}

export function styleLabel(lib){
 return lib.citationStyle==='custom'?lib.customLabel:styles.find(s=>s[0]===lib.citationStyle)?.[1]||styles[0][1]
}
export function citationPanel(p,lib,save,toolbar){
 const host=document.createElement('div')
 host.className='citationPanel'
 const make=(tag,label='')=>{
  const e=document.createElement(tag);e.textContent=label;host.append(e);return e
 }
 const select=make('select')
 select.setAttribute('aria-label','인용 양식')
 for(const [id,label] of styles)select.add(new Option(label,id))
 if(lib.customCSL)select.add(new Option(lib.customLabel,'custom'))
 select.add(new Option('＋ CSL 양식 불러오기…','import'))
 const picker=make('input');picker.type='file';picker.accept='.csl';picker.hidden=true
 const locator=make('input');locator.placeholder='인용 쪽수 (선택)';locator.setAttribute('aria-label','인용 쪽수')
 const tools=make('div');tools.className='citationTools'
 const preview=make('div');preview.className='citePreview'
 let seq=0,timer
 async function draw(){
  const id=++seq
  select.value=lib.citationStyle||'apa'
  toolbar.textContent='서지정보 · '+styleLabel(lib).split(' · ')[0]
  tools.replaceChildren()
  try{
   const entries=await formatCitation(p,lib,locator.value.trim())
   if(id!==seq)return
   preview.textContent=entries[0][1]
   for(const [name,value,html] of entries){
    const button=document.createElement('button')
    button.textContent=name;button.title=value
    button.onfocus=button.onmouseenter=()=>preview.textContent=value
    button.onclick=async()=>{
     try{await copyCitation([name,value,html]);button.textContent='복사됨'}
     catch{button.textContent='복사 실패'}
     setTimeout(()=>button.textContent=name,1300)
    }
    tools.append(button)
   }
  }catch{if(id===seq)preview.textContent='이 양식을 불러올 수 없습니다.'}
 }
 locator.oninput=()=>{clearTimeout(timer);timer=setTimeout(draw,220)}
 select.onchange=async()=>{
  if(select.value==='import'){select.value=lib.citationStyle||'apa';picker.click();return}
  lib.citationStyle=select.value
  await draw();await save()
 }
 picker.onchange=async()=>{
  const file=picker.files[0]
  if(!file)return
  picker.value=''
  try{
   if(file.size>600000)throw Error()
   const xml=await file.text()
   if(/<!DOCTYPE|<!ENTITY/i.test(xml))throw Error()
   const doc=new DOMParser().parseFromString(xml,'application/xml')
   if(doc.documentElement.localName!=='style'||!doc.querySelector('citation layout'))throw Error()
   const label=doc.querySelector('info title')?.textContent||file.name
   await formatCitation(p,{citationStyle:'custom',customCSL:xml})
   select.querySelector('[value=custom]')?.remove()
   select.add(new Option(label,'custom'),select.options.length-1)
   Object.assign(lib,{citationStyle:'custom',customCSL:xml,customLabel:label})
   await draw();await save()
  }catch{preview.textContent='독립형 CSL 파일을 확인하세요. 최대 600 KB까지 지원합니다.'}
 }
 draw()
 return host
}

const files=new Map()
function asset(name){
 if(!files.has(name))files.set(name,fetch('/csl/'+name).then(r=>{
  if(!r.ok)throw Error('CSL')
  return r.text()
 }))
 return files.get(name)
}
export async function formatCitation(p,lib,page){
 const id=lib.citationStyle||'apa'
 const xml=id==='custom'?lib.customCSL:await asset((styles.find(s=>s[0]===id)?.[0]||'apa')+'.csl')
 const locales={}
 await Promise.all(['en-US','en-GB','ko-KR'].map(async lang=>locales[lang]=await asset('locales-'+lang+'.xml')))
 return cite(p,id,xml,locales,page)
}
