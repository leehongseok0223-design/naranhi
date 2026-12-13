import {pageCount} from './translation-pdf.mjs'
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
 try{({info,metadata}=await doc.getMetadata())}catch{return {size}}
 const result={size,title:clean(info?.Title),author:clean(info?.Author)}
 const custom=info?.Custom||{}
 const year=clean(custom.PublicationYear||metadata?.get('prism:publicationdate')).match(/^(?:19|20)\d\d\b/)
 if(year)result.year=year[0]
 const journal=clean(custom.Journal||metadata?.get('prism:publicationname'))
 if(journal)result.journal=journal
 let doi=findDOI([custom.DOI,custom.doi,metadata?.get('prism:doi'),metadata?.get('dc:identifier')].join(' '))
 if(!doi&&doc.getPage){
  try{
   const first=await doc.getPage(1)
   const content=await first.getTextContent()
   doi=findDOI(content.items.map(item=>item.str).join(' '))
  }catch{ /* A scanned or unreadable first page may not contain a DOI. */ }
 }
 if(doi)result.doi=doi
 return result
}

export function paperList(papers,folder,query,order){
 const q=query.toLocaleLowerCase().trim()
 const rows=papers.filter(p=>(folder===null||folder===(p.folder||''))&&
  [p.title,p.info?.title,p.info?.author,p.info?.doi].some(s=>s?.toLocaleLowerCase().includes(q)))
 if(order==='title')rows.sort((a,b)=>collator.compare(title(a),title(b)))
 if(order==='author')rows.sort((a,b)=>collator.compare(a.info?.author||'\uffff',b.info?.author||'\uffff'))
 if(order==='pages')rows.sort((a,b)=>b.count-a.count)
 return rows
}

export function createCatalog({lib,read,editor,open,saveLibrary,remove,privateMode,current}){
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
  button.onclick=()=>{folder=name;$('catalogScroll').scrollTop=0;render()}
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
  if(!p)return
  $('paperHeading').textContent=title(p)
  const facts=$('facts')
  facts.replaceChildren()
  const fact=(key,value)=>{
   const v=element('dd',value)
   facts.append(element('dt',key),v)
   return v
  }
  fact('저자',p.info?.author||'정보 없음')
  if(p.info?.doi)fact('DOI 후보',p.info.doi)
  fact('파일명',p.title)
  if(p.info?.size)fact('크기',p.info.size>=1048576?(p.info.size/1048576).toFixed(1)+' MB':Math.ceil(p.info.size/1024)+' KB')
  fact('폴더',p.folder||'미분류')
  fact('읽던 쪽',p.page+' / '+p.count+'쪽')
  const progress=fact('저장한 번역','확인 중…')
  const lang=$('lang').selectedOptions[0].textContent
  const model=$('model').selectedOptions[0].textContent
  const active=current()?.paper===p?current():null
  const pdf=$('libraryPDF')
  pdf.hidden=true
  pdf.onclick=()=>{
   $('translationMode').value='pdf'
   open(p,undefined,p.page,true)
  }
  updateProgress=cache=>{
   const done=pageCount(cache,p.count)
   progress.textContent=model+' · '+lang+' · '+done+' / '+p.count+'쪽'
   pdf.hidden=!done
   pdf.title='추가 번역 요청 없이 보관함에 저장한 번역을 엽니다.'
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
   preview(memo)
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
 function row(p){
  const tr=element('tr'),cell=element('td'),button=element('button',title(p))
  tr.dataset.id=p.id
  tr.setAttribute('aria-selected',String(p.id===selected))
  tr.tabIndex=0
  button.title=title(p)+' 열기'
  button.onclick=e=>{e.stopPropagation();open(p)}
  cell.append(icon('file'),button)
  tr.append(cell,element('td',p.info?.author||'—'),element('td',p.folder||'미분류'),element('td',p.page+' / '+p.count))
  for(const td of tr.cells)td.title=td.textContent
  tr.onclick=()=>select(p)
  tr.onkeydown=e=>{
   if(e.target===tr&&['Enter',' '].includes(e.key)){e.preventDefault();select(p)}
  }
  return tr
 }
 function render(){
  if(!isHome())return
  if(!lib.papers.length)$('catalogQuery').value=''
  tree()
  const rows=filtered()
  document.body.dataset.emptyLibrary=String(!lib.papers.length)
  $('paperTable').hidden=!rows.length
  $('research').disabled=!rows.length
  const p=rows.find(p=>p.id===selected)||rows[0]
  selected=p?.id||''
  $('resultCount').textContent=rows.length+'편'
  $('papers').replaceChildren(...rows.map(row))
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
  $('title').textContent=p.title
  $('memoPreview').replaceChildren()
  $('evidence').replaceChildren()
 }
 function progress(s){
  if(isHome()&&s.paper.id===selected&&!s.reload)updateProgress?.(s.cache)
 }
 function notice(){
  $('catalogNotice').textContent=privateMode()?'개인정보 보호 모드 · 저장한 번역과 메모를 볼 수 있습니다.':'AI 연결 후 PDF를 열면 추출한 본문이 선택한 서비스로 자동 전송됩니다. 설정의 내 드라이브에서 보호 모드를 켤 수 있습니다.'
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
 return {home,enterReader,render,notice,organize,isHome,progress,folder:()=>isHome()&&folder||''}
}
