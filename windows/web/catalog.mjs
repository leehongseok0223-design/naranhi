import {collectedMemos,findNotes} from './notebook.mjs'
import {lookup,firstPageInfo} from './bibliography.mjs'
import {citationPanel,formatCitation,styleLabel,copyCitation} from './citations.mjs'
import {setupReview,findDOI} from './research.mjs'
const $=id=>document.getElementById(id)
const element=(tag,text='')=>{
 const item=document.createElement(tag)
 item.textContent=text
 return item
}
function icon(id){
 const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
 const use=document.createElementNS(svg.namespaceURI,'use')
 use.setAttribute('href','/icons.svg#'+id)
 svg.setAttribute('class','icon')
 svg.setAttribute('aria-hidden','true')
 svg.append(use)
 return svg
}
const title=p=>p.info?.title||p.title.replace(/\.pdf$/i,'')||p.title
const collator=new Intl.Collator('ko',{numeric:true,sensitivity:'base'})

export function folders(lib){
 return [...new Set([...(lib.folders||[]),...lib.papers.map(p=>p.folder)].filter(Boolean))].sort(collator.compare)
}

// Only use fields supplied by the local PDF. A PDF creation date isn't a publication year.
export async function pdfInfo(doc,size){
 const clean=value=>typeof value==='string'?value.replace(/\s+/g,' ').trim().slice(0,512):''
 let info,metadata
 try{({info,metadata}=await doc.getMetadata())}catch{ /* Fall back to the printed journal header. */ }
 const result=info?{size,title:clean(info.Title),author:clean(info.Author)}:{size}
 const custom=info?.Custom||{}
 const authors=metadata?.get('dc:creator')
 if(Array.isArray(authors)&&authors.length)result.author=authors.map(clean).filter(Boolean).join('; ')||result.author
 const year=clean(custom.PublicationYear||metadata?.get('prism:coverdate')||metadata?.get('prism:publicationdate')).match(/^(?:19|20)\d\d\b/)
 if(year)result.year=year[0]
 const journal=clean(custom.Journal||metadata?.get('prism:publicationname'))
 if(journal)result.journal=journal
 for(const [key,field] of Object.entries({volume:'volume',issue:'number',pages:'pagerange'})){
  const value=clean(metadata?.get('prism:'+field))
  if(value)result[key]=value
 }
 for(const [key,value] of Object.entries(firstPageInfo(clean(info?.Subject))))if(!result[key])result[key]=value
 let doi=findDOI([custom.DOI,custom.doi,metadata?.get('prism:doi'),metadata?.get('dc:identifier')].join(' '))
 if(doc.getPage){
  try{
   const first=await doc.getPage(1)
   const content=await first.getTextContent()
   const text=content.items.map(item=>item.str+(item.hasEOL?'\n':' ')).join('')
   doi||=findDOI(text)
   for(const [k,v] of Object.entries(firstPageInfo(text)))if(!result[k])result[k]=v
  }catch{ /* A scanned or unreadable first page may not contain a DOI. */ }
 }
 if(doi)result.doi=doi
 return result
}

export function paperList(papers,folder,query,order){
 const q=query.toLocaleLowerCase().trim()
 const rows=papers.filter(p=>(folder===null||folder===(p.folder||''))&&
  [p.title,p.info?.title,p.info?.author,p.info?.doi,p.info?.journal,p.info?.year,p.info?.tags,p.info?.kci].some(s=>s?.toLocaleLowerCase().includes(q)))
 if(order==='title')rows.sort((a,b)=>collator.compare(title(a),title(b)))
 if(order==='author')rows.sort((a,b)=>collator.compare(a.info?.author||'\uffff',b.info?.author||'\uffff'))
 if(order==='pages')rows.sort((a,b)=>b.count-a.count)
 return rows
}

export function createCatalog({lib,read,editor,open,saveLibrary,refreshList,remove,privateMode,current,api,drive,chat}){
 // Keep the library selection independent from the document translating in the reader.
 let folder=null,selected='',revision=0
 const isHome=()=>document.body.classList.contains('home')
 const names=()=>folders(lib)
 const filtered=()=>paperList(lib.papers,folder,$('catalogQuery').value,$('order').value)
 const forgetReview=setupReview({filtered,read})
 let updateProgress

 function folderButton(name,label,count){
  const button=element('button')
  button.append(icon(name===null?'library':name===''?'inbox':'folder'),element('span',label),element('small',count))
  button.title=label
  button.setAttribute('aria-current',String(folder===name))
  button.onclick=()=>{folder=name;$('catalogScroll').scrollTop=0;render();refreshList()}
  if(name!==null){
   button.ondragover=e=>{
    if(!e.dataTransfer.types.includes('application/x-naranhi'))return
    e.preventDefault();button.classList.add('dropFolder')
   }
   button.ondragleave=()=>button.classList.remove('dropFolder')
   button.ondrop=async e=>{
    button.classList.remove('dropFolder')
    const p=lib.papers.find(p=>p.id===e.dataTransfer.getData('application/x-naranhi'))
    if(!p||p.folder===name)return
    e.preventDefault()
    lib.folders=names();p.folder=name
    await saveLibrary();render()
   }
  }
  return button
 }
 function tree(){
  const counts=new Map()
  for(const p of lib.papers)counts.set(p.folder||'',(counts.get(p.folder||'')||0)+1)
  const all=names()
  if(folder&&!all.includes(folder))folder=null
  $('removeFolder').hidden=!folder
  $('collections').replaceChildren(folderButton(null,'전체 논문',lib.papers.length),folderButton('','미분류',counts.get('')||0))
  $('folders').replaceChildren(...all.map(name=>folderButton(name,name,counts.get(name)||0)))
  if(!all.length)$('folders').append(element('small','새 폴더를 만들어 논문을 분류하세요.'))
  $('collectionName').textContent=folder===null?'전체 논문':folder||'미분류'
 }
 function fields(host,p){
  const i=p.info||{}
  const summary=element('div'),bar=element('div'),edit=element('button','편집'),fetch=element('button','서지 조회')
  bar.className='row bibControls'
  const complete=i.author&&i.year&&i.journal&&i.volume&&i.pages
  const badge=element('small',(complete?'✓ ':'○ ')+(i.source||'PDF')+(complete?'':' · 서지 확인 필요'))
  badge.className='grow'
  bar.append(badge,fetch,edit)
  const dl=element('dl')
  for(const [label,value] of Object.entries({'저자':i.author,'연도':i.year,'학술지':i.journal,'권 · 호':[i.volume&&i.volume+'권',i.issue&&i.issue+'호'].filter(Boolean).join(' · '),'쪽·번호':i.pages,DOI:i.doi,KCI:i.kci})){
   if(label==='KCI'&&!value)continue
   dl.append(element('dt',label),element('dd',value||'—'))
  }
  const groups=element('dl')
  groups.append(element('dt','폴더'),element('dd',p.folder||'미분류'),element('dt','태그'),element('dd',i.tags||'—'))
  const cites=citationPanel(p,lib,saveLibrary,$('apa'))
  summary.append(bar,dl,element('h3','인용 초안 복사'),cites,element('h3','폴더와 태그'),groups)
  if(i.abstract){
   const details=element('details')
   details.append(element('summary','초록'),element('p',i.abstract));summary.append(details)
  }
  host.replaceChildren(summary)
  fetch.onclick=()=>lookup(p,api,async record=>{
   const previous=p.info
   p.info={...previous,...record,edited:true}
   try{await saveLibrary()}catch(error){p.info=previous;throw error}
   if(isHome())render()
   else if(current()?.paper===p){fields(host,p);$('title').textContent=title(p)}
  })
  edit.onclick=()=>{
   editFields(host,p)
   const done=element('button','완료')
   done.onclick=()=>fields(host,p)
   host.append(done)
  }
 }
 function authorsEditor(field){
  const list=element('div'),people=field.value.split(';').map(v=>v.trim())
  list.className='authorEditor'
  const commit=()=>{field.value=people.filter(Boolean).join('; ');field.onchange()}
  function draw(){
   list.replaceChildren()
   people.forEach((person,i)=>{
    const row=element('div'),name=element('input'),up=element('button','↑'),remove=element('button','×')
    name.value=person;name.placeholder='성, 이름 또는 기관명';name.maxLength=256
    name.setAttribute('aria-label','저자 '+(i+1))
    name.oninput=()=>{people[i]=name.value.trim()}
    name.onchange=commit
    up.disabled=!i;up.title='저자 순서 올리기';remove.title='이 저자 빼기'
    up.onclick=()=>{people.splice(i-1,0,people.splice(i,1)[0]);commit();draw()}
    remove.onclick=()=>{people.splice(i,1);if(!people.length)people.push('');commit();draw()}
    row.append(name,up,remove);list.append(row)
   })
   const add=element('button','＋ 저자 추가')
   add.onclick=()=>{people.push('');draw();list.querySelectorAll('input')[people.length-1].focus()}
   list.append(add)
  }
  draw();return list
 }
 function editFields(host,p){
  host.replaceChildren()
  if(!p)return
  const status=element('small','수정하면 자동 저장됩니다.')
  status.setAttribute('role','status')
  for(const [key,label] of Object.entries({title:'제목',author:'저자',year:'발행 연도',journal:'학술지',volume:'권',issue:'호',pages:'쪽',doi:'DOI',kci:'KCI',tags:'태그',abstract:'초록'})){
   const row=element('label',label),input=element(['title','abstract'].includes(key)?'textarea':'input')
   input.value=p.info?.[key]||(key==='title'?title(p):'')
   input.maxLength=key==='abstract'?12000:1024
   input.placeholder=key==='author'?'성, 이름; 성, 이름':'입력'
   input.onchange=async()=>{
    p.info={...p.info,[key]:input.value.trim(),edited:true}
    status.textContent='저장 중…'
    if(isHome()){
     $('paperHeading').textContent=title(p)
     const tr=Array.from($('papers').children).find(r=>r.dataset.id===p.id)
     if(tr)tr.replaceWith(rowForPaper(p))
    }else $('title').textContent=title(p)
    try{await saveLibrary();status.textContent='저장됨'}catch{status.textContent='저장 실패'}
   }
   if(key==='author')host.append(element('strong','저자'),authorsEditor(input))
   else{row.append(input);host.append(row)}
  }
  host.append(status)
 }
 function inspect(p){
  const version=++revision
  updateProgress=null
  $('inspectorHint').hidden=!!p
  $('inspection').hidden=!p
  $('inspector').scrollTop=0
  $('memoPreview').replaceChildren()
  $('evidence').replaceChildren()
  $('evidenceCount').textContent=''
  editor.clear(p)
  $('openDock').hidden=!p
  for(const key of ['apa','saveEvidence','compare','duplicates','writeNote'])$(key).disabled=!p
  if(!p)return
  chat($('catalogChat'),p)
  $('dockFile').textContent=p.title+'\nPDF '+p.page+' / '+p.count+'쪽'
  const path=drive.path+'\\'+p.id+'.dat'
  $('paperPath').textContent=path
  $('copyPath').onclick=()=>navigator.clipboard.writeText(path)
  $('reveal').onclick=()=>api('reveal',p.id)
  $('apa').onclick=async()=>{
   const ref=(await formatCitation(p,lib)).find(([name])=>name==='참고문헌')
   if(!ref)return
   await copyCitation(ref)
   $('apa').textContent='인용 초안 복사됨'
   setTimeout(()=>$('apa').textContent='서지정보 · '+styleLabel(lib).split(' · ')[0],1800)
  }
  $('paperHeading').textContent=title(p)
  const facts=$('facts')
  facts.replaceChildren()
  const fact=(key,value)=>{
   const v=element('dd',value)
   facts.append(element('dt',key),v)
   return v
  }
  fields($('catalogFields'),p)

  if(p.info?.size)fact('크기',p.info.size>=1048576?(p.info.size/1048576).toFixed(1)+' MB':Math.ceil(p.info.size/1024)+' KB')

  const progress=fact('저장한 번역','확인 중…')
  const lang=$('lang').selectedOptions[0].textContent
  const model=$('model').selectedOptions[0].textContent
  const active=current()?.paper===p?current():null
  const pdf=$('libraryPDF')
  pdf.hidden=true
  pdf.onclick=()=>open(p,null,p.page,true)
  pdf.title='추가 번역 요청 없이 저장된 번역 열기'
  updateProgress=cache=>{
   const count=Object.keys(cache).length
   progress.textContent=model+' · '+lang+' · '+count+' / '+p.count+'쪽'
   pdf.hidden=!count
  }
  if(active&&!active.reload)updateProgress(active.cache)
  else read(p.id+'-'+lib.model+'_'+lib.lang+'_pages',{}).then(cache=>{
   if(version===revision)updateProgress(cache)
  }).catch(()=>{if(version===revision)progress.textContent='확인 실패'})
  $('readPaper').onclick=()=>open(p)
  $('movePaper').onclick=()=>organize('move',p)
  $('deletePaper').onclick=()=>organize('delete',p)
  const preview=memo=>$('memoPreview').replaceChildren(memo?.trim()?element('p',memo):element('small','메모 탭에서 내용을 기록해 보세요.'))
  editor.load(p).then(notes=>{
   if(version!==revision)return
   const {memo,clips}=notes
   editor.bind(p,notes,preview)
   preview(collectedMemos(notes))
   $('evidenceCount').textContent=clips.length+'개'
   if(!clips.length)$('evidence').append(element('small','영역과 번역문을 저장하면 여기에 모입니다.'))
   for(const c of clips){
    const button=element('button')
    button.append(element('b',c.page+'쪽 · '+(c.image?'저장한 영역':'번역문 발췌')))
    if(c.image?.startsWith('data:image/png;base64,')){
     const img=element('img')
     img.alt=c.page+'쪽에서 저장한 영역';img.loading='lazy';img.src=c.image
     button.append(img)
    }else button.append(element('span',c.text))
    button.onclick=()=>open(p,undefined,c.page)
    $('evidence').append(button)
   }
  }).catch(()=>{if(version===revision){$('memoPreview').textContent='메모와 표시를 읽지 못했습니다.';$('saved').textContent='읽기 실패'}})
 }
 function select(p){
  selected=p.id
  for(const row of $('papers').children)row.setAttribute('aria-selected',String(row.dataset.id===selected))
  inspect(p)
 }
 function rowProgress(cell,p,cache){
  const n=Object.keys(cache).length
  cell.textContent=n===p.count?'✓ 완료':'○ '+n+'/'+p.count
  cell.title=cell.textContent
 }
 const observer=new IntersectionObserver(async entries=>{
  for(const {target,isIntersecting} of entries){
   if(!isIntersecting||!target.isConnected)continue
   observer.unobserve(target)
   const p=lib.papers.find(x=>x.id===target.dataset.id)
   if(!p)continue
   try{
    const cache=await read(p.id+'-'+lib.model+'_'+lib.lang+'_pages',{})
    const active=current()
    rowProgress(target.lastChild,p,active?.paper===p&&!active.reload?active.cache:cache)
   }catch{target.lastChild.textContent='—'}
  }
 })
 function rowForPaper(p){
  const tr=element('tr'),cell=element('td'),button=element('button',title(p))
  tr.dataset.id=p.id
  tr.draggable=true
  tr.ondragstart=e=>e.dataTransfer.setData('application/x-naranhi',p.id)
  tr.ondblclick=()=>open(p)
  tr.setAttribute('aria-selected',String(p.id===selected))
  tr.tabIndex=0
  button.title=title(p)+' · 두 번 클릭하여 열기'
  button.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();open(p)}}
  cell.append(icon('file'),button)
  const progress=element('td','…')
  progress.className='translated'
  tr.append(cell,element('td',p.info?.author||'—'),element('td',p.info?.year||'—'),progress)
  const active=current()
  if(p===active?.paper&&!active.reload)rowProgress(progress,p,active.cache)
  else observer.observe(tr)
  for(const td of tr.cells)td.title=td.textContent
  tr.onclick=()=>{if(selected!==p.id)select(p)}
  tr.onkeydown=e=>{
   if(e.target===tr&&['Enter',' '].includes(e.key)){e.preventDefault();select(p)}
  }
  return tr
 }
 function render(){
  if(!isHome()){tree();return}
  if(!lib.papers.length)$('catalogQuery').value=''
  tree()
  const rows=filtered()
  document.body.dataset.emptyLibrary=String(!lib.papers.length)
  $('paperTable').hidden=!rows.length
  $('research').disabled=$('copyReferences').disabled=!rows.length
  const p=rows.find(p=>p.id===selected)||rows[0]
  selected=p?.id||''
  $('resultCount').textContent=rows.length+'편'
  observer.disconnect()
  const recent=current()?.paper||lib.papers[0]
  $('resume').hidden=!recent
  if(recent){
   $('resume').textContent='이어 읽기   '+recent.title
   $('resume').onclick=()=>open(recent)
  }
  $('papers').replaceChildren(...rows.map(rowForPaper))
  $('emptyCatalog').hidden=!!rows.length
  if(!rows.length){
   const searching=!!$('catalogQuery').value.trim()
   $('emptyHeading').textContent=searching?'검색 결과가 없습니다':folder?'이 폴더에 논문을 추가하세요':lib.papers.length?'미분류 논문이 없습니다':'첫 논문을 열어 보세요'
   $('emptyHint').textContent=searching?'다른 검색어나 폴더를 선택하세요.':'PDF를 이곳에 끌어 놓거나 PC에서 선택하세요.'
   $('clearQuery').hidden=!searching
   $('catalogAdd').hidden=searching
  }
  inspect(p)
 }
 function organize(action,p){
  const deleteFolder=action==='removeFolder',del=action==='delete'||deleteFolder,create=action==='create',name=$('folderName')
  $('actionTitle').textContent=deleteFolder?'이 폴더를 삭제할까요?':del?'보관함에서 삭제할까요?':create?'새 폴더':'폴더로 이동'
  $('actionPaper').textContent=deleteFolder?folder:p?title(p):''
  $('folderFields').hidden=del
  name.value=p?.folder||''
  name.required=create
  name.setCustomValidity('')
  name.oninput=()=>name.setCustomValidity('')
  $('suggestions').replaceChildren(...names().map(s=>new Option(s,s)))
  $('actionHint').textContent=deleteFolder?'논문은 미분류로 이동합니다. 번역과 메모, 표시는 그대로 남습니다.':del?'원본 파일은 유지됩니다. 보관함의 PDF 사본, 번역, 메모와 표시는 삭제됩니다.':create?'이 폴더에서 새로 여는 PDF는 자동으로 분류됩니다.':'기존 폴더를 고르거나 새 이름을 입력하세요. 비우면 미분류로 이동합니다.'
  $('confirmAction').textContent=del?'삭제':create?'만들기':'이동'
  $('confirmAction').classList.toggle('danger',del)
  $('organizeForm').onsubmit=async e=>{
   e.preventDefault()
   const value=name.value.trim()
   if(!del&&((create&&(!value||names().includes(value)))||['전체 논문','미분류'].includes(value))){
    name.setCustomValidity('다른 폴더 이름을 입력하세요.');name.reportValidity();return
   }
   $('organize').close()
   if(deleteFolder){
    lib.folders=names().filter(n=>n!==folder)
    for(const paper of lib.papers)if(paper.folder===folder)paper.folder=''
    folder=''
    await saveLibrary()
    render()
    return
   }
   if(del){await remove(p);forgetReview(p.id);return}
   const all=new Set(names())
   if(value)all.add(value)
   lib.folders=[...all]
   if(create){
    folder=value;$('catalogQuery').value=''
   }else{
    p.folder=value
    if(folder!==null&&folder!==value)folder=value
    selected=p.id
   }
   await saveLibrary()
   render()
  }
  $('organize').showModal()
  if(del)$('cancelAction').focus()
  else name.select()
 }
 function home(){
  $('catalog').querySelector('nav').prepend(document.querySelector('.tree'))
  editor.home()
  document.body.classList.add('home')
  $('title').textContent='논문 보관함'
  render()
  const row=$('papers').querySelector('[aria-selected=true]')
  row?.scrollIntoView({block:'nearest'})
 }
 function enterReader(p){
  ++revision
  updateProgress=null
  selected=p.id
  document.body.classList.remove('home')
  editor.bind(p,current().notes)
  $('writeNote').disabled=false
  chat($('readerChat'),p)
  $('title').textContent=title(p)
  $('readerTree').append(document.querySelector('.tree'))
  tree();fields($('readerFields'),p);refreshList()
  $('memoPreview').replaceChildren()
  $('evidence').replaceChildren()
 }
 function progress(s){
  if(isHome()){
   const row=Array.from($('papers').children).find(r=>r.dataset.id===s.paper.id)
   if(row&&!s.reload)rowProgress(row.lastChild,s.paper,s.cache)
  }
  if(isHome()&&s.paper.id===selected&&!s.reload)updateProgress?.(s.cache)
 }
 function notice(){
  $('catalogNotice').textContent=privateMode()?'개인정보 보호 모드 · 저장한 번역과 메모를 볼 수 있습니다.':'AI 연결 후 PDF를 열면 스캔 인식 결과를 포함한 본문이 선택한 서비스로 자동 전송됩니다. 설정의 내 드라이브에서 보호 모드를 켤 수 있습니다.'
 }
 $('catalogQuery').oninput=$('order').onchange=()=>{$('catalogScroll').scrollTop=0;render()}
 $('clearQuery').onclick=()=>{
  $('catalogQuery').value=''
  render()
  $('catalogQuery').focus()
 }
 $('catalogAdd').onclick=()=>$('file').click()
 $('newFolder').onclick=()=>organize('create')
 $('removeFolder').onclick=()=>organize('removeFolder')
 $('cancelAction').onclick=()=>$('organize').close()
 $('home').onclick=home
 $('copyReferences').onclick=async()=>{
  const refs=filtered().map(reference).sort((a,b)=>a.localeCompare(b,'ko'))
  if(!refs.length)return
  const button=$('copyReferences')
  try{
   await navigator.clipboard.writeText(refs.join('\n\n'))
   button.textContent=refs.length+'편 복사됨'
  }catch{button.textContent='복사 실패'}
  setTimeout(()=>button.textContent='참고문헌 일괄 복사',1500)
 }
 const searchDialog=$('noteSearch')
 let request=0
 $('findNotes').onclick=()=>{searchDialog.showModal();$('noteQuery').focus()}
 searchDialog.onclose=()=>{request++;$('noteHits').replaceChildren();$('noteSearchStatus').textContent=''}
 $('noteSearchForm').onsubmit=async event=>{
  event.preventDefault()
  const token=++request,query=$('noteQuery').value.trim(),results=$('noteHits')
  results.replaceChildren()
  if(!query)return
  let failed=0
  $('noteSearchStatus').textContent='메모와 발췌를 찾고 있습니다.'
  for(const paper of lib.papers){
   if(request!==token)return
   let notes
   try{notes=await editor.load(paper)}catch{failed++;continue}
   if(request!==token)return
   for(const hit of findNotes(notes,query)){
    const result=element('button')
    result.append(element('strong',title(paper)+' · '+hit.label),element('span',hit.snippet))
    result.onclick=async()=>{
     searchDialog.close()
     await open(paper,undefined,hit.page||paper.page)
     if(current()?.paper.id!==paper.id)return
     if($('notes').hasAttribute('data-collapsed'))$('right').click()
     $('readerMemo').click()
     if(hit.index!==undefined){
      editor.selectEntry(hit.index)
      const memo=$('memo'),start=memo.value.toLowerCase().indexOf(query.toLowerCase())
      memo.focus()
      if(start>=0)memo.setSelectionRange(start,start+query.length)
     }
    }
    results.append(result)
   }
  }
  if(request===token)$('noteSearchStatus').textContent=results.childElementCount+'건'+(failed?' · '+failed+'편 불러오기 실패':'')
 }
 $('inLibrary').onclick=()=>$('catalogQuery').focus()
 $('duplicates').onclick=()=>$('research').click()
 $('saveEvidence').onclick=()=>{$('research').click();$('saveReview').click()}
 $('compare').onclick=()=>{
  const table=element('table')
  for(const [key,label] of Object.entries({title:'논문',author:'저자',year:'연도',journal:'학술지',doi:'DOI',tags:'태그',abstract:'초록'})){
   const tr=element('tr')
   tr.append(element('th',label),...filtered().map(p=>element('td',key==='title'?title(p):p.info?.[key]||'—')))
   table.append(tr)
  }
  $('comparison').replaceChildren(table);$('compareDialog').showModal()
 }
 $('writeNote').onclick=()=>{
  if(isHome())$('memoTab').click()
  else{
   if($('notes').hasAttribute('data-collapsed'))$('right').click()
   $('readerMemo').click()
  }
  $('memo').focus()
 }
 return {home,enterReader,render,notice,organize,isHome,progress,folder:()=>folder}
}
