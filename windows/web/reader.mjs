import {markQuote} from './notebook.mjs'
import {preserveOriginal,section} from './sections.mjs'
import {setupChat,setupMarks,paintMark} from './study.mjs'
import {paragraphBoxes,translatePage,pageLayout,storePage,restoreOriginal} from './translated-blocks.mjs'
import {pdfLines,blocks,compose,translateBlocks} from './layout.mjs'
import {recognize,diagramLabels} from './recognition.mjs'
import {readingView,restoreStyles,images,crop,tableCells,figureTitle} from './reading.mjs'
import {createPDF} from './pdf-writer.mjs'
import {pdfRevision,translationName} from './translation-pdf.mjs'
import * as pdfjs from './pdf.min.mjs'
import {createCatalog,paperList,pdfInfo} from './catalog.mjs'
import {setupMemo} from './memo.mjs'
import {setupConnections} from './settings.mjs'
import {setupDrive} from './drive.mjs'
import {setupDesktop} from './desktop.mjs'
pdfjs.GlobalWorkerOptions.workerSrc='./pdf.worker.min.mjs'
const $=s=>document.getElementById(s),token=location.hash.slice(1)
const languages={ko:'한국어',en:'영어',ja:'일본어',zh:'중국어',de:'독일어',fr:'프랑스어',es:'스페인어',it:'이탈리아어',pt:'포르투갈어',ru:'러시아어',vi:'베트남어'}
for(const [id,label] of Object.entries(languages))$('lang').add(new Option(label,id))
function warn(msg=''){$('warning').hidden=!msg;$('warning').textContent=msg}
window.onunhandledrejection=e=>warn(e.reason?.message||'처리 중 오류가 발생했습니다.')
let drive
async function api(path,key='',body=null,signal,model=$('model').value,selection='',revision=''){
 const r=await fetch('/'+path+'?key='+key+'&model='+model+'&lang='+$('lang').value,{method:'POST',headers:{'X-Naranhi':token,'X-Library':drive?.id||'','X-Selected-Folder':selection,...(revision?{'X-PDF-Revision':revision}:{})},body,signal})
 if(r.status===409)throw Error('보관함 위치가 바뀌었거나 연결이 끊겼습니다. 드라이브를 확인한 뒤 다시 열어 주세요.')
 if(path==='drive'&&r.status===422)throw Error('보관함을 확인할 수 없습니다. 동기화를 마친 기존 보관함이나 다른 폴더를 선택하세요.')
 if(r.status===401){
  connections.refresh()
  const reason=r.headers.get('X-Naranhi-Connection')
  const name=model==='codex'?'ChatGPT':'Claude'
  if(reason==='unknown')throw Error(name+' 로그인 상태를 확인할 수 없습니다. 설정에서 연결을 확인한 뒤 계속을 눌러 주세요.')
  throw Error('상단 설정에서 '+name+(reason==='missing'?' 도구를 설치하고 로그인':' 구독 계정으로 로그인')+'한 뒤 계속을 눌러 주세요.')
 }
 if(!r.ok)throw Error(r.status===423?'개인정보 보호 모드에서 사용할 수 없습니다.':r.status===502?'번역 오류 · 구독 한도와 연결을 확인하세요.':'저장하거나 불러오지 못했습니다. 파일과 디스크를 확인하세요.')
 return r
}
setInterval(()=>api('ping').catch(()=>warn('앱이 종료되었습니다. 나란히를 다시 실행하세요.')),15000)
let writes=Promise.resolve(),failed=false
function enqueue(key,encode){
 const task=writes.then(()=>{
  const body=encode()
  if(body!==null)return api('write',key,body)
 })
 writes=task.catch(e=>{
  if(key.endsWith('-notes'))return // The editor keeps the draft and offers retry.
  failed=true;warn(e.message)
 })
 return task
}
function save(key,value){
 const body=JSON.stringify(value)
 return enqueue(key,()=>body)
}
async function read(key,fallback){await writes;const r=await api('read',key);return r.status===204?fallback:r.json()}
let isPrivate=await (await api('privacy')).json(),transferring=false
drive=await (await api('drive')).json()
let lib={papers:[],model:'codex',lang:'ko'},allowAutoSelect=false
if(drive.available){
 try{
  const saved=await read('library',null)
  if(saved)lib=saved
  else allowAutoSelect=true
 }
 catch{drive.available=false}
}
$('model').value=lib.model;$('lang').value=lib.lang
let session,serial=0,zoom=1,autoFit=true,fitMode="content",textZoom=1,drag,paint=0,paused=false,controller
const persist=()=>save('library',lib)
const fonts={
 serif:'"Noto Serif KR","본명조","휴먼명조","바탕",serif',
 sans:'"Noto Sans KR","본고딕","맑은 고딕",sans-serif',
 malgun:'"맑은 고딕","Malgun Gothic",sans-serif'
}
const fontChoice=$('translationFont')
fontChoice.value=Object.hasOwn(fonts,lib.translationFont)?lib.translationFont:'serif'
function applyFont(){
 const family=fonts[fontChoice.value]
 $('translation').style.fontFamily=family
 fontChoice.parentElement.style.fontFamily=family
 fontChoice.parentElement.title='번역 글꼴 · '+fontChoice.selectedOptions[0].text
}
applyFont()
fontChoice.onchange=()=>{
 lib.translationFont=fontChoice.value
 applyFont()
 persist()
 if(session)display(session)
}
const el=(tag,text)=>{const e=document.createElement(tag);e.textContent=text;return e}
async function jumpToClip(s,c){
  if(document.body.classList.contains('split')){
   $('paperView').value=c.side?'translation':'source'
   $('paperView').onchange()
  }
  if(c.side&&c.side!==$('format').value)$(c.side==='layout'?'layoutMode':'textMode').click()
  await turn(c.page)
  if(session!==s||s.paper.page!==c.page)return
  const y=c.box?parseFloat(c.box.top)/100:c.rects?.[0]?.[1]
  if(Number.isFinite(y)){
   const pane=$(c.side?'translation':'source')
   await display(s)
   const host=c.side?pane.querySelector('.sheet,.plainPage'):$('paper')
   if(host)pane.scrollTop=host.offsetHeight*y-pane.clientHeight*.3
  }
 }
async function jumpToQuote(id,page,line){
 const p=lib.papers.find(item=>item.id===id)
 if(!p||page<1||page>p.count)return
 if(catalog.isHome())await open(p,undefined,page)
 if(session?.paper.id!==id)return
 const clip=session.notes.clips.find(c=>c.page===page&&c.text&&line.includes(markQuote(c)))
 if(clip)await jumpToClip(session,clip)
 else await turn(page)
}
function saveAnswer(id,text,host){
 if(host===$('readerChat'))$('readerMemo').click()
 else $('memoTab').click()
 return editor.append(id,text)
}
const editor=setupMemo({read,enqueue,jump:jumpToQuote,current:()=>session})
const chat=setupChat({api,read,saveAnswer,current:()=>session,pdfjs,privateMode:()=>isPrivate})
const catalog=createCatalog({lib,read,editor,open,chat,api,drive,remove:removePaper,privateMode:()=>isPrivate,current:()=>session,
 saveLibrary:async()=>{await persist();list()},refreshList:list})
function list(){
 $('items').replaceChildren()
 for(const p of paperList(lib.papers,catalog.folder(),$('filter').value,'recent')){
 const b=el('button',p.info?.title||p.title)
 b.draggable=true
 b.ondragstart=e=>e.dataTransfer.setData('application/x-naranhi',p.id)
 b.classList.toggle('active',p===session?.paper)
 b.append(el('br',''),el('small',(p.folder||'미분류')+' · '+p.page+' / '+p.count+'쪽'))
 b.onclick=()=>open(p);$('items').append(b)
 }
}
let thisPage=false
$('clipAll').onclick=()=>{thisPage=false;clipList()}
$('clipFilter').onclick=()=>{thisPage=true;clipList()}
function confirmClipRemoval(s,c,label){
 const dialog=$('deleteClip'),image=$('deleteClipImage')
 $('deleteClipMeta').textContent=c.page+'쪽 · '+label
 $('deleteClipText').textContent=c.text||''
 image.hidden=!c.image?.startsWith('data:image/png;base64,')
 if(!image.hidden)image.src=c.image
 dialog.returnValue=''
 dialog.onclose=()=>{
  dialog.onclose=null
  image.removeAttribute('src')
  $('deleteClipText').textContent=''
  if(dialog.returnValue!=='delete'||session!==s)return
  const index=s.notes.clips.indexOf(c)
  if(index<0)return
  s.notes.clips.splice(index,1)
  storeMemo();clipList()
  const buttons=$('clips').querySelectorAll('.removeClip')
  ;(buttons[index]||buttons[index-1]||$('pickArea')).focus({preventScroll:true})
 }
 dialog.showModal()
}
setupMarks({current:()=>session,save:storeMemo,refresh:clipList})
function clipList(reveal=false){
 if(reveal===true&&!catalog.isHome()){
  if($('notes').hasAttribute('data-collapsed')&&!document.body.classList.contains('split'))$('right').click()
  $('readerMemo').click()
 }
 $('clips').replaceChildren()
 const s=session;if(!s)return
 const color=$('clipColor')
 const chosen=reveal===true?'':color.value
 const labels={'#ffda33':'노랑 · 핵심 내용','#66c567':'초록 · 연구방법','#3196ed':'파랑 · 이론적 배경','#ed503e':'빨강 · 한계점','#ea69aa':'분홍 · 아이디어','#9d7bef':'보라 · 인용'}
 color.replaceChildren(new Option('모든 색상',''))
 for(const hex of new Set(s.notes.clips.map(c=>c.color).filter(Boolean)))color.add(new Option(labels[hex]||hex,hex))
 color.value=chosen
 if(color.selectedIndex<0)color.selectedIndex=0
 color.onchange=()=>clipList()
 const byColor=s.notes.clips.filter(c=>!color.value||c.color===color.value)
 const filtered=byColor.filter(c=>!thisPage||c.page===s.paper.page)
 $('clipActions').hidden=!s.notes.clips.length
 $('addClips').disabled=!filtered.some(c=>c.text)
 $('addClips').onclick=()=>{
  if(session!==s)return
  const text=filtered.filter(c=>c.text).map(markQuote).filter(q=>!$('memo').value.includes(q)).join('\n\n')
  if(text)editor.append(s.paper.id,text)
  else{$('addClips').textContent='이미 추가됨';setTimeout(()=>$('addClips').textContent='모두 메모에 추가',1300)}
 }
 $('clipBoard').classList.toggle('hasClips',s.notes.clips.length>0)
 $('clipFilter').setAttribute('aria-pressed',String(thisPage))
 $('clipAll').setAttribute('aria-pressed',String(!thisPage))
 $('clipCount').textContent=filtered.length
 $('clipAll').textContent='전체 '+byColor.length
 $('clipFilter').textContent='현재 쪽 '+byColor.filter(c=>c.page===s.paper.page).length
 $('clipEmpty').querySelector('strong').textContent=thisPage?'이 쪽에는 표시가 없어요':'아직 저장한 표시가 없어요'
 $('undoMark').disabled=!s.notes.clips.length
 let pageGroup
 for(const c of filtered.sort((a,b)=>a.page-b.page)){
 if(pageGroup!==c.page){
  pageGroup=c.page
  const heading=el('div',c.page+'쪽')
  heading.className='clipPage'
  if(c.page===s.paper.page)heading.setAttribute('aria-current','page')
  $('clips').append(heading)
 }
 const box=el('article',''),go=el('button',''),del=el('button','')
 go.title=c.page+'쪽으로 이동'
 del.className='removeClip';del.title='표시 삭제';del.setAttribute('aria-label','표시 삭제')
 del.append($('deleteClip').querySelector('svg').cloneNode(true))
 go.onclick=()=>jumpToClip(s,c)
 const type=({highlight:'형광펜',underline:'밑줄',strike:'취소선'})[c.mode]||(c.image?'영역':'발췌')
 const label=el('small',type+' · '+(c.side?'번역':'원문'))
 const dot=el('span','')
 dot.className='clipDot'
 if(/^#[a-f0-9]{6}$/i.test(c.color))dot.style.backgroundColor=c.color
 go.append(dot,label)
 go.setAttribute('aria-label',go.title+' · '+label.textContent)
 del.onclick=()=>confirmClipRemoval(s,c,label.textContent)
 const copy=el('button','')
 copy.title=c.image?'이미지 복사':'표시한 내용 복사'
 copy.setAttribute('aria-label',copy.title)
 copy.append($('copy').querySelector('svg').cloneNode(true))
 copy.onclick=async()=>{
  try{
   if(c.image?.startsWith('data:image/png;base64,')){
    const bytes=Uint8Array.from(atob(c.image.split(',')[1]),ch=>ch.charCodeAt(0))
    const png=new Blob([bytes],{type:'image/png'})
    await navigator.clipboard.write([new ClipboardItem({'image/png':png})])
   }else await navigator.clipboard.writeText(c.text||'')
   const icon=copy.firstElementChild
   if(icon){copy.textContent='✓';setTimeout(()=>copy.replaceChildren(icon),1300)}
  }catch{warn('클립보드에 복사할 수 없습니다.')}
 }
 const top=el('div','');top.className='clipMeta';top.append(go,copy,del);box.append(top)
 if(c.image?.startsWith('data:image/png;base64,')){const img=el('img','');img.src=c.image;const a=el('a','PNG 저장');a.download='나란히-'+c.page+'.png';a.href=c.image;box.append(img,a)}
 else if(c.text){
  const add=el('button','메모에 추가')
  add.className='addToMemo'
  add.onclick=()=>{
   if(session===s)editor.append(s.paper.id,markQuote(c))
  }
  box.append(el('p',c.text),add)
 }
 $('clips').append(box)
 }
 if(reveal===true)$('clips').querySelector('[aria-current=page]')?.scrollIntoView({block:'nearest'})
 overlays()
}
function storeMemo(){
 editor.save(session.paper.id,session.notes)
}
window.onbeforeunload=e=>{if(editor.dirty()||failed||transferring||$('pdfExport').disabled){e.preventDefault();e.returnValue=true}}
async function load(file){
 if(!file||document.querySelector('dialog[open]'))return
 if(!/\.pdf$/i.test(file.name)&&file.type!=='application/pdf')return warn('PDF 파일을 선택하세요.')
 if(file.size>250*1024*1024)throw Error('250MB 이하의 PDF를 선택하세요.')
 const data=new Uint8Array(await file.arrayBuffer())
 const id=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),n=>n.toString(16).padStart(2,'0')).join('')
 const p=lib.papers.find(x=>x.id===id)||{id,title:file.name,page:1,folder:catalog.folder()||''}
 await open(p,data)
}
async function open(p,data,page=p.page,savedOnly=false){
 if(failed)return
 // Never change the destination of a document during loading or translation.
 allowAutoSelect=false
 const seq=++serial;warn()
 if(session?.paper===p){
  catalog.enterReader(p)
  if(page!==p.page)turn(page)
  if(session.reload)start(savedOnly)
  else if(savedOnly&&!paused)stop()
  return
 }
 const bytes=data||new Uint8Array(await (await api('read',p.id)).arrayBuffer())
 const size=bytes.byteLength
 const task=pdfjs.getDocument({data:bytes.slice(),fontExtraProperties:true,isEvalSupported:false,useSystemFonts:true,enableXfa:false})
 let doc
 try{doc=await task.promise}
 catch(err){
  await task.destroy()
  if(seq===serial)warn(err.name==='PasswordException'?'암호가 걸린 PDF입니다. 잠금을 해제한 사본을 여세요.':'PDF를 읽지 못했습니다. 파일이 손상되지 않았는지 확인하세요.')
  return
 }
 const [notes,info]=await Promise.all([editor.load(p),pdfInfo(doc,size)])
 if(seq!==serial){task.destroy();return}
 if(data)await api('write',p.id,data)
 if(seq!==serial){task.destroy();return}
 controller?.abort();session?.task.destroy()
 session={paper:p,task,doc,notes,cache:{},layouts:{},work:''}
 p.count=doc.numPages;p.info=p.info?.edited?{...info,...p.info,size}:info;lib.papers=[p,...lib.papers.filter(q=>q!==p)]
 $('start').hidden=true;$('paper').hidden=false
 catalog.enterReader(p);$('count').textContent='/ '+p.count;$('page').max=p.count
 $('filter').value='';zoom=1;autoFit=true;fitMode='content';textZoom=1;clipList();turn(page);start(savedOnly)
}
const textOps=new Set(['showText','showSpacedText','nextLineShowText','nextLineSetSpacingShowText'].map(key=>pdfjs.OPS[key]))
async function raster(pg,background=false){
 const base=pg.getViewport({scale:1})
 const view=pg.getViewport({scale:Math.min(3,2500/Math.max(base.width,base.height))})
 const canvas=document.createElement('canvas')
 canvas.width=view.width;canvas.height=view.height
 const operationsFilter=background?(i,ops)=>!textOps.has(ops.fnArray[i]):null
 await pg.render({canvasContext:canvas.getContext('2d'),viewport:view,operationsFilter}).promise
 return {canvas,width:base.width,height:base.height}
}
async function sectionContext(s,n,signal){
 const ends=s.referenceEnds??=new Map([[0,false]])
 const context={journal:s.paper.info?.journal,references:false}
 let i=n-1
 for(;i>0&&!ends.has(i);i--){
  if(signal?.aborted||session!==s)return context
  let prior=pageLayout(s.layouts[i],s.cache[i])
  if(!prior){
   const pg=await s.doc.getPage(i)
   prior=pdfLines(pg,(await pg.getTextContent()).items)
  }
  const boundary=prior.findLast(b=>b.reference||section(b.text))
  if(boundary){
   ends.set(i,!!boundary.reference||section(boundary.text)==='references')
   break
  }
 }
 context.references=ends.get(i)
 for(let j=i+1;j<n;j++)ends.set(j,context.references)
 return context
}

// Match old translated layouts to original PDF coordinates without retranslation.
async function originalLabels(s,n,pg,boxes){
 if(!boxes.length||boxes.every(b=>b.keep))return
 const lines=pdfLines(pg,(await pg.getTextContent()).items)
 restoreStyles(boxes,lines)
 const raw=paragraphBoxes(lines)
 if(!raw.length)return
 const originals=preserveOriginal(raw,await sectionContext(s,n))
 const positions=new Map(originals.filter(b=>b.keep).map(b=>[[b.x,b.y,b.w,b.h].join(),b]))
 for(const box of boxes){
  const original=positions.get([box.x,box.y,box.w,box.h].join())
  if(original)Object.assign(box,original)
 }
}
async function display(s){
 const n=s.paper.page,text=s.cache[n],layout=s.layouts[n],book=$('book'),target=$('translation')
 const mode=$('format').value
 const family=fonts[fontChoice.value]
 const state=[n,text,layout,book,mode,isPrivate,paused,family]
 if(s.display?.every((v,i)=>v===state[i]))return
 s.display=state
 const boxes=layout&&pageLayout(layout,text)
 target.classList.remove('facsimile')
 target.replaceChildren()
 if(mode==='text'){
  const content=el('div',text||'번역 대기 중');content.className='plainPage';target.append(content)
  resizeText(0)
 }else{
  target.classList.add('facsimile')
  if(s.rendered===n){
   const preview=el('canvas','')
   preview.width=book.width;preview.height=book.height
   preview.getContext('2d').drawImage(book,0,0)
   preview.style.width=zoom*100+'%';target.append(preview)
  }
  if(!boxes){
   const note=el('div',isPrivate?'저장된 PDF 양식이 없습니다. 텍스트에서 번역을 볼 수 있습니다.':paused?'PDF 양식 번역 일시 정지':'원문 위치에 번역을 배치하는 중…')
   note.className='layoutNote';target.prepend(note)
  }
 }
 if(!boxes?.length||s.rendered!==n)return
 let canvas,regions
 try{
  const pg=await s.doc.getPage(n)
  if(session!==s||s.display!==state)return
  ;({canvas}=await raster(pg,true))
  await originalLabels(s,n,pg,boxes)
  if(mode==='text')regions=await images(pg,pdfjs.OPS)
 }catch{
  if(session===s&&s.display===state)warn('PDF 양식을 그리지 못했습니다. 텍스트 보기에서 번역을 확인하세요.')
  return
 }
 if(session!==s||s.display!==state)return
 restoreOriginal(canvas,book,boxes)
 if(mode==='text'){
  const host=target.querySelector('.plainPage')
  compose(canvas,boxes,null,family)
  readingView(host,boxes,canvas,regions)
  translatedMarks()
  return
 }
 const sheet=el('div','')
 sheet.className='sheet';sheet.style.width=zoom*100+'%'
 sheet.append(canvas);compose(canvas,boxes,sheet,family);sheet.pageBoxes=boxes
 target.classList.add('facsimile')
 target.replaceChildren(sheet);sheet.classList.toggle('fitContent',autoFit)
 alignGlyphs(sheet)
 translatedMarks()
 target.scrollTop=$('source').scrollTop
 target.scrollLeft=$('source').scrollLeft
}
for(const [id,value] of [['layoutMode','layout'],['textMode','text']])$(id).onclick=()=>{
 $('format').value=value
 $('layoutMode').setAttribute('aria-pressed',String(value==='layout'))
 $('textMode').setAttribute('aria-pressed',String(value==='text'))
 $('format').onchange()
}
function chooseFit(mode){
 autoFit=true;fitMode=mode
 resizePages(0)
}
$('fit').onclick=()=>chooseFit('width')
$('fitPage').onclick=()=>chooseFit('page')
$('translationPageFit').onclick=()=>{
 if($('format').value==='text')$('layoutMode').click()
 chooseFit('page')
}
$('translationFit').onclick=()=>{
 if($('format').value==='text'){textZoom=1;resizeText(0)}
 else chooseFit('width')
}
function resizeText(delta){
 textZoom=Math.max(.65,Math.min(3,Math.round((textZoom+delta)*100)/100))
 const text=$('translation').querySelector('.plainPage')
 if(text){text.style.fontSize=textZoom+'em';translatedMarks()}
 updateZoom()
}
function updateZoom(){
 const plain=$('format').value==='text'
 $('sourceZoom').textContent=Math.round(zoom*100)+'%'
 $('translationZoom').textContent=Math.round((plain?textZoom:zoom)*100)+'%'
 for(const [id,mode] of [['fit','width'],['translationFit','width'],['fitPage','page'],['translationPageFit','page']]){
  const active=plain&&id.startsWith('translation')?mode==='width'&&textZoom===1:autoFit&&fitMode===mode
  $(id).setAttribute('aria-pressed',String(active))
 }
}
$('translationPlus').onclick=()=>$('format').value==='text'?resizeText(.1):resizePages(.25)
$('translationMinus').onclick=()=>$('format').value==='text'?resizeText(-.1):resizePages(-.25)
for(const id of ['sourceOnly','sideBySide'])$(id).onclick=()=>{
 const solo=id==='sourceOnly'
 if($('readingPages').classList.contains('solo')===solo)return
 $('readingPages').classList.toggle('solo',solo)
 for(const b of ['sourceOnly','sideBySide'])$(b).setAttribute('aria-pressed',String(b===id))
 if(!session)return
 if(solo){
  session.resumeComparison=!paused&&session.work!=='완료'
  if(session.resumeComparison)stop()
  show()
 }else if(session.resumeComparison&&!isPrivate){
  session.resumeComparison=false
  start()
 }else show()
}
$('format').onchange=()=>{updateZoom();if(session)display(session)}
function show(){
 const s=session;if(!s)return
 catalog.progress(s)
 display(s)
 $('label').textContent=languages[lib.lang]+' 번역'
 $('work').textContent=s.work
 $('workBar').hidden=!s.work||s.work==='완료'||$('readingPages').classList.contains('solo')
 $('pageLabel').textContent=s.paper.page+'쪽'
 $('status').textContent=Object.keys(s.layouts).length+' / '+s.paper.count+'쪽 PDF 양식 · '+Object.keys(s.cache).length+'쪽 텍스트'
}
async function turn(num,atBottom=false){
 const s=session;if(!s)return
 const i=++paint,n=s.paper.page=Math.min(s.paper.count,Math.max(1,Math.floor(+num)||1))
 $('page').value=n;clipList();$('selectLayer').replaceChildren()
 $('prev').disabled=n===1
 $('next').disabled=n===s.paper.count
 s.rendered=0;list();persist();show();drag=null;$('overlay').replaceChildren()
 $('translation').scrollTop=$('source').scrollTop=0
 const pg=await s.doc.getPage(n)
 if(i!==paint)return
 // OCR can reuse the visible page without rendering the same scan twice.
 s.visibleRaster={n,result:raster(pg)}
 const {canvas}=await s.visibleRaster.result
 if(i!==paint)return
 canvas.id='book';$('book').replaceWith(canvas)
 s.rendered=n;s.contentZoom=contentZoom(canvas)
 selectableText(pg,i);resizePages(0,true);overlays();await display(s)
 if(atBottom){
  for(const pane of [$('source'),$('translation')])pane.scrollTop=pane.scrollHeight
 }
}
async function selectableText(pg,seq){
 const view=pg.getViewport({scale:1})
 const {items}=await pg.getTextContent()
 if(seq!==paint)return
 const layer=$('selectLayer'),fragment=document.createDocumentFragment()
 const ctx=document.createElement('canvas').getContext('2d')
 ctx.font='100px serif'
 for(const item of items){
  if(!item.str?.trim()||!item.height)continue
  const [x,y]=view.convertToViewportPoint(item.transform[4],item.transform[5])
  const span=el('span',item.str)
  const h=item.height*view.scale
  Object.assign(span.style,{left:x/view.width*100+'%',top:(y-.86*h)/view.height*100+'%',fontSize:h/view.width*100+'cqw',transform:'scaleX('+item.width*100/(item.height*ctx.measureText(item.str).width)+')'})
  fragment.append(span)
 }
 layer.replaceChildren(fragment)
}
function stop(){controller?.abort();paused=true;$('pause').textContent='계속';if(session){session.work='일시 정지';show()}}
async function completeVisuals(s,prefix,signal){
 const pages=Object.keys(s.layouts).sort((a,b)=>(Number(b)===s.paper.page)-(Number(a)===s.paper.page))
 for(const key of pages){
  signal.throwIfAborted()
  const n=Number(key),boxes=pageLayout(s.layouts[n],s.cache[n])
  if(!boxes?.length||boxes[0].visualsDone)continue
  const missing=lib.lang==='ko'?tableCells(boxes).filter(b=>!b.reference&&!/[가-힣]/.test(b.text)&&(b.text.match(/[a-z]{3,}/ig)||[]).length>=4):[]
  const captions=boxes.filter(b=>figureTitle.test(b.text)&&!b.scan)
  if(!missing.length&&!captions.length)continue
  const labels=[]
  if(captions.length){
   s.work=n+'쪽 그림 글자 인식 중';show()
   const pg=await s.doc.getPage(n)
   const regions=(await images(pg,pdfjs.OPS)).filter(r=>captions.some(b=>Math.abs(b.y-r.y-r.h)<.09))
   if(regions.length){
    const {canvas}=await raster(pg,true)
    for(const r of regions){
     const picture=crop(canvas,r)
     const lines=await recognize(picture,true,signal)
     for(const l of diagramLabels(lines,picture.width,picture.height)){
      const x=r.x+l.x/canvas.width,y=r.y+l.y/canvas.height,w=l.w/canvas.width,h=l.h/canvas.height
      const masks=l.masks.map(([a,b,c,d])=>[r.x+a*r.w,r.y+b*r.h,c*r.w,d*r.h])
      labels.push({text:l.text,x,y,w,h,font:l.font/canvas.height,rows:l.rows,masks,scan:true,diagram:true,runs:[{start:0,style:0}]})
     }
    }
   }
  }
  if(missing.length||labels.length){
   s.work=n+'쪽 표·그림 번역 중';show()
   const result=await translateBlocks([...missing,...labels],async body=>{
    signal.throwIfAborted()
    return (await api('translate','',body,signal)).text()
   })
   for(const [j,b] of missing.entries())Object.assign(b,result[j],{keep:false})
   for(const [j,b] of labels.entries()){
    const t=result[j+missing.length]
    if(t.text!==b.text)boxes.push(t)
   }
  }
  signal.throwIfAborted()
  boxes[0].visualsDone=true
  s.layouts[n]=storePage(boxes,s.cache[n]).raw
  await save(prefix+'layout',s.layouts)
  if(!signal.aborted)show()
 }
}
async function start(savedOnly=false){
 const s=session;if(!s)return
 s.reload=false
 controller?.abort();const {signal}=controller=new AbortController()
 paused=false;$('pause').textContent='일시 정지';warn()
 const prefix=s.paper.id+'-'+lib.model+'_'+lib.lang+'_'
 s.cache={};s.layouts={};s.work='저장한 번역 확인 중';show()
 try{
 const [done,layouts]=await Promise.all([read(prefix+'pages',{}),read(prefix+'layout',{})])
 if(signal.aborted)return
 s.cache=done;s.layouts=layouts
 if($('readingPages').classList.contains('solo')){
  s.resumeComparison=true
  stop()
  return
 }
 if(isPrivate||savedOnly){s.work=isPrivate?'개인정보 보호 모드':'저장한 번역';paused=true;$('pause').textContent='계속';show();return}
 const ready=new Set(Object.keys(done).filter(n=>pageLayout(layouts[n],done[n])).map(Number))
 let verified=false
 while(!signal.aborted){
 const missing=i=>!s.cache[i]||!ready.has(i)
 const n=missing(s.paper.page)?s.paper.page:Array.from({length:s.paper.count},(_,i)=>i+1).find(missing)
 if(!n){
  await completeVisuals(s,prefix,signal)
  if(!signal.aborted){s.work='완료';show()}
  return
 }
 s.work=n+'쪽 읽는 중';show()
 const pg=await s.doc.getPage(n),items=(await pg.getTextContent()).items
 if(signal.aborted)return
 // PDF.js resolves the fonts referenced by text items while loading drawing operations.
 if(items.some(item=>item.str?.trim()))await pg.getOperatorList()
 if(signal.aborted)return
 let source=paragraphBoxes(pdfLines(pg,items))
 if(!source.length){
  s.work=n+'쪽 스캔 인식 중';show()
  const {canvas}=await (s.visibleRaster?.n===n?s.visibleRaster.result:raster(pg))
  if(signal.aborted)return
  const lines=await recognize(canvas,false,signal)
  source=blocks(lines.map(line=>({...line,scan:true})),canvas.width,canvas.height)
 }
 if(signal.aborted)return
 const context=await sectionContext(s,n,signal)
 if(signal.aborted)return
 const translated=await translatePage(source,async body=>{
  if(!verified){await api('status','',null,signal);verified=true}
  s.work=n+'쪽 번역 중';show()
  return (await api('translate','',body,signal)).text()
 },context)
 if(signal.aborted)return
 s.referenceEnds.set(n,translated.length?!!translated.at(-1).reference:context.references)
 const stored=storePage(translated,s.cache[n])
 if(!pageLayout(stored.raw,stored.text))throw Error('PDF 배치 정보를 확인할 수 없습니다. 계속을 눌러 다시 시도하세요.')
 const changed=s.cache[n]!==stored.text
 s.layouts[n]=stored.raw;s.cache[n]=stored.text
 ready.add(n)
 await save(prefix+'layout',s.layouts)
 if(changed)await save(prefix+'pages',s.cache)
 if(!signal.aborted)show()
 }
 }catch(e){if(!signal.aborted){stop();warn(e.message)}}
}
function translatedMarks(){
 const host=$('translation').querySelector('.sheet,.plainPage')
 if(!host||!session)return
 host.querySelector('.marks')?.remove()
 const layer=el('div','');layer.className='marks';host.append(layer)
 for(const c of session.notes.clips){
  if(c.side!==$('format').value||c.page!==session.paper.page||c.model!==lib.model||c.lang!==lib.lang)continue
  if(c.image)paintArea(layer,c)
  else paintMark(layer,c,host)
 }
}
new ResizeObserver(()=>{if($('format').value==='text')translatedMarks()}).observe($('translation'))
function overlays(){
 translatedMarks()
 const o=$('overlay');o.replaceChildren()
 for(const c of session.notes.clips){
  if(c.page!==session.paper.page||c.side)continue
  if(c.mode)paintMark(o,c)
  if(c.image)paintArea(o,c)
 }
}
function paintArea(layer,c){
 const b=el('div','')
 for(const key of ['left','top','width','height']){
  const v=c.box?.[key]
  if(typeof v==='string'&&/^\d+(?:\.\d+)?%$/.test(v)&&parseFloat(v)<=100)b.style[key]=v
 }
 b.className='areaBox';layer.append(b)
}
const o=$('overlay')
$('area').onclick=()=>{
 if(!session)return
 getSelection()?.removeAllRanges()
 const on=o.classList.toggle('pick')
 $('readingPages').classList.toggle('picking',on)
 for(const id of ['area','markArea','pickArea'])$(id).setAttribute('aria-pressed',String(on))
 if(!on&&drag){drag.b.remove();drag=null}
}
document.addEventListener('keydown',e=>{
 if(e.key==='Escape'&&o.classList.contains('pick'))$('area').click()
})
for(const pane of [o,$('translation')]){
 pane.addEventListener('pointerdown',e=>{
  if(!o.classList.contains('pick')||e.button!==0)return
  const layer=pane===o?o:pane.querySelector('.sheet .marks')
  if(!layer||!layer.parentElement.contains(e.target))return
  const bounds=layer.getBoundingClientRect()
  if(e.clientX<bounds.left||e.clientX>bounds.right||e.clientY<bounds.top||e.clientY>bounds.bottom)return
  e.preventDefault()
  pane.setPointerCapture(e.pointerId)
  const b=el('div','');b.className='areaBox';layer.append(b)
  drag={pane,layer,b,bounds,x:e.clientX-bounds.left,y:e.clientY-bounds.top}
 })
 function move(e){
  if(!drag||drag.pane!==pane)return
  const {bounds:r}=drag
  const x=Math.max(0,Math.min(r.width,e.clientX-r.left)),y=Math.max(0,Math.min(r.height,e.clientY-r.top))
  drag.box={left:100*Math.min(x,drag.x)/r.width+'%',top:100*Math.min(y,drag.y)/r.height+'%',width:100*Math.abs(x-drag.x)/r.width+'%',height:100*Math.abs(y-drag.y)/r.height+'%'}
  Object.assign(drag.b.style,drag.box)
 }
 pane.addEventListener('pointermove',move)
 pane.addEventListener('pointercancel',()=>{if(drag?.pane===pane)$('area').click()})
 pane.addEventListener('pointerup',e=>{
  if(!drag||drag.pane!==pane)return
  move(e)
  const {box,layer}=drag
  const c=layer.parentElement.querySelector('canvas')
  if(c&&layer.isConnected){
   const x=parseFloat(box.left)*c.width/100,y=parseFloat(box.top)*c.height/100,w=parseFloat(box.width)*c.width/100,h=parseFloat(box.height)*c.height/100
   if(w>8&&h>8){
    let bitmap=c
    if(pane!==o){
     const n=session.paper.page
     bitmap=el('canvas','');bitmap.width=c.width;bitmap.height=c.height
     bitmap.getContext('2d').drawImage(c,0,0)
     compose(bitmap,layer.parentElement.pageBoxes||pageLayout(session.layouts[n],session.cache[n]),null,fonts[fontChoice.value])
    }
    const t=el('canvas','');t.width=w;t.height=h
    t.getContext('2d').drawImage(bitmap,x,y,w,h,0,0,w,h)
    const clip={page:session.paper.page,image:t.toDataURL(),box}
    if(pane!==o)Object.assign(clip,{side:'layout',model:lib.model,lang:lib.lang})
    session.notes.clips.unshift(clip);storeMemo()
   }
  }
  $('area').click();clipList(true)
 })
}
function selectedPassage(){
 const sel=getSelection()
 const pane=[$('paper'),$('translation')].find(p=>p.contains(sel.anchorNode)&&p.contains(sel.focusNode))
 return pane?sel.toString().trim():''
}
document.addEventListener('selectionchange',()=>{
 const text=selectedPassage()
 $('copySelection').disabled=!text
 $('selectionPreview').textContent=text
 $('saveSelection').hidden=!text
})
for(const id of ['excerpt','copySelection','saveSelection'])$(id).onmousedown=e=>e.preventDefault()
$('copySelection').onclick=async()=>{
 const text=selectedPassage()
 if(text)await navigator.clipboard.writeText(text)
}
$('saveSelection').onclick=$('excerpt').onclick=()=>{
 const text=selectedPassage()
 if(!session||!text)return warn('원문이나 번역문에서 저장할 글을 선택하세요.')
 const clip={page:session.paper.page,text}
 if($('translation').contains(getSelection().anchorNode))Object.assign(clip,{side:$('format').value,model:lib.model,lang:lib.lang})
 session.notes.clips.unshift(clip);storeMemo();clipList(true);getSelection().removeAllRanges();warn()
}
$('copy').onclick=()=>navigator.clipboard.writeText(session?.cache[session.paper.page]||'')
$('folder').onclick=()=>{if(session)catalog.organize('move',session.paper)}
$('remove').onclick=()=>{if(session)catalog.organize('delete',session.paper)}
async function removePaper(p){
 if(failed||transferring)return
 await writes
 if(editor.dirty(p.id)){warn('메모 저장을 확인한 후 삭제하세요.');return}
 ++serial
 if(session?.paper===p){
  stop();paint++;session.task.destroy();session=null
  editor.clear()
  $('translation').replaceChildren();$('clips').replaceChildren();$('overlay').replaceChildren()
  $('book').width=0;$('paper').hidden=true
 }
 lib.papers=lib.papers.filter(x=>x.id!==p.id)
 list();catalog.home()
 await persist();await api('remove',p.id)
}
$('filter').oninput=list
$('file').onchange=e=>{load(e.target.files[0]);e.target.value=''}
$('open').onclick=$('startOpen').onclick=()=>$('file').click()
setupDesktop({load})
$('prev').onclick=()=>turn(session?.paper.page-1);$('next').onclick=()=>turn(session?.paper.page+1);$('page').onchange=e=>turn(e.target.value)
// Measure both outside margins on a small thumbnail. Keep the full PDF
// accessible at 100% and never trim into a figure or a running header.
function contentZoom(canvas){
 const thumb=document.createElement('canvas')
 thumb.width=512;thumb.height=640
 const ctx=thumb.getContext('2d',{willReadFrequently:true})
 ctx.drawImage(canvas,0,0,512,640)
 const {data}=ctx.getImageData(0,0,512,640)
 let margin=55
 for(let y=0;y<640&&margin>0;y++){
  for(let x=0;x<margin;x++){
   const left=(y*512+x)*4,right=(y*512+511-x)*4
   if(data[left]<210||data[right]<210){margin=x;break}
  }
 }
 return 512/(512-2*Math.max(0,margin-5))
}
function resizePages(delta,newPage=false,focus){
 const paper=$('paper'),target=$('translation')
 const sheet=target.querySelector('.sheet')||target.querySelector(':scope > canvas')
 const pane=$('source').clientWidth||!sheet?$('source'):target
 const visible=pane===target?sheet:paper
 const old=visible.getBoundingClientRect(),frame=pane.getBoundingClientRect()
 const center=focus?.x??((pane.scrollLeft+pane.clientWidth/2-6)/old.width)
 const top=focus?.y??(pane.scrollTop/old.height)
 if(delta)autoFit=false
 const whole=autoFit&&fitMode==='page'
 if(!autoFit)zoom=Math.min(4,Math.max(.2,Math.round((zoom+delta)*100)/100))
 else if(whole){
  const book=$('book')
  const panes=[$('source'),target].filter(p=>p.clientWidth>14&&p.clientHeight>14)
  zoom=Math.min(1,...panes.map(p=>(p.clientHeight-14)*book.width/((p.clientWidth-12)*book.height)))
 }else zoom=fitMode==='width'?1:session?.contentZoom||1
 updateZoom()
 for(const node of [paper,sheet]){
  if(!node)continue
  node.style.width=zoom*100+'%'
  node.classList.toggle('fitContent',autoFit)
 }
 pane.scrollLeft=autoFit||newPage?(pane.scrollWidth-pane.clientWidth)/2:6+center*visible.offsetWidth-pane.clientWidth/2
 if(whole)pane.scrollTop=0
 else if(!newPage&&Number.isFinite(top))pane.scrollTop=top*visible.offsetHeight-(focus?frame.height/2:0)
 alignGlyphs(sheet)
 if(sheet&&pane!==target){target.scrollLeft=pane.scrollLeft;target.scrollTop=pane.scrollTop}
}
// Browser and canvas advances can differ for small Korean glyphs.
function alignGlyphs(sheet){
 if(!sheet?.clientWidth)return
 const width=sheet.getBoundingClientRect().width
 const spans=Array.from(sheet.querySelectorAll('span[data-line-width]'))
 const scales=spans.map(span=>{
  const actual=span.offsetWidth
  return actual?Math.min(.25,Number(span.dataset.lineWidth)*width/actual):.25
 })
 spans.forEach((span,i)=>{span.style.transform='scale('+scales[i]+',.25)'})
}
let lastPaneWidth=0,lastPane
const pageObserver=new ResizeObserver(()=>{
 // Use the outer width so a scrollbar appearing during manual zoom cannot reset it.
 const pane=$('source').offsetWidth?$('source'):$('translation')
 const width=pane.offsetWidth,previous=lastPaneWidth
 const samePane=pane===lastPane
 lastPane=pane
 lastPaneWidth=width
 if(session?.rendered&&previous&&width&&width!==previous){
  const page=pane===$('source')?$('paper'):pane.querySelector('.sheet')
  // CSS already resized the page. Recover the old reading position before refitting.
  const rect=page?.getBoundingClientRect()
  const oldWidth=rect?rect.width+(previous-width)*zoom:0
  const fraction=samePane&&rect?.height&&oldWidth>0
   ?pane.scrollTop/rect.height*rect.width/oldWidth:null
  chooseFit('width')
  if(fraction!==null)pane.scrollTop=fraction*page.offsetHeight
  return
 }
 alignGlyphs($('translation').querySelector('.sheet'))
 if(!autoFit)return
 if(fitMode==='page'&&session?.rendered){resizePages(0);return}
 for(const pane of [$('source'),$('translation')]){
  if(pane.querySelector('.fitContent'))pane.scrollLeft=(pane.scrollWidth-pane.clientWidth)/2
 }
})
pageObserver.observe($('source'));pageObserver.observe($('translation'))
for(const pane of [$('source'),$('translation')]){
 pane.addEventListener('dblclick',e=>{
  if($('readingPages').dataset.tool!=='hand'||o.classList.contains('pick'))return
  const page=pane.querySelector('#paper,.sheet')
  if(!page)return
  const box=page.getBoundingClientRect()
  if(!autoFit){autoFit=true;resizePages(0);return}
  resizePages(zoom, false,{x:(e.clientX-box.left)/box.width,y:(e.clientY-box.top)/box.height})
 })
}
$('plus').onclick=()=>resizePages(.25)
$('minus').onclick=()=>resizePages(-.25)
for(const [from,to] of [['source','translation'],['translation','source']]){
 $(from).addEventListener('wheel',event=>{
  const s=session,pane=event.currentTarget
  if(!s||event.defaultPrevented||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey||
     !event.deltaY||Math.abs(event.deltaX)>Math.abs(event.deltaY))return
  const dir=Math.sign(event.deltaY)
  const remaining=dir>0?pane.scrollHeight-pane.clientHeight-pane.scrollTop:pane.scrollTop
  if(remaining>1)return
  const next=s.paper.page+dir
  if(next<1||next>s.paper.count)return
  event.preventDefault()
  // Ignore residual trackpad movement while a new page settles.
  const now=performance.now()
  if(s.rendered!==s.paper.page||now<s.wheelUntil)return
  s.wheelUntil=now+350
  turn(next,dir<0)
 },{passive:false})
 $(from).onscroll=()=>{
  if(!$('translation').classList.contains('facsimile')||!$(to).clientWidth)return
  for(const [axis,dim] of [['Top','Height'],['Left','Width']]){
   const range=node=>node['scroll'+dim]-node['client'+dim]
   const max=range($(from))
   if(max<=0)continue
   const pos=$(from)['scroll'+axis]*range($(to))/max
   if(Math.abs($(to)['scroll'+axis]-pos)>1)$(to)['scroll'+axis]=pos
  }
 }
}
function changeSelection(){
 lib.model=$('model').value;lib.lang=$('lang').value;persist()
 connections.selectionChanged()
 if(catalog.isHome()){
  // Changing the library filter must not send the previous document to another AI.
  if(session){stop();session.reload=true}
  catalog.render()
 }else start()
}
const connections=setupConnections({
 api,privateMode:()=>isPrivate,available:drive.available,
 choose(model,automatic){
  if(!drive.available||isPrivate)return false
  if(automatic&&(!allowAutoSelect||session||!catalog.isHome()))return false
  allowAutoSelect=false
  if(lib.model===model)return false
  $('model').value=model
  if(automatic){
   lib.model=model
   catalog.render()
  }else changeSelection()
  return true
 }
})
$('model').onchange=()=>{allowAutoSelect=false;changeSelection()}
$('lang').onchange=changeSelection
$('pause').onclick=()=>paused?start():stop()
$('export').onclick=()=>{if(!session)return;const a=el('a','');a.href=URL.createObjectURL(new Blob([Object.entries(session.cache).map(([k,v])=>k+'쪽\n'+v).join('\n\n')],{type:'text/plain;charset=utf-8'}));a.download=session.paper.title+'.txt';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)}
$('pdfExport').onclick=async()=>{
 const s=session
 if(!s)return
 const layouts={...s.layouts},cache={...s.cache},family=fonts[fontChoice.value]
 const {model,lang}=lib,count=s.paper.count,library=drive.id
 const key=s.paper.id+'-'+model+'_'+lang+'_pdf'
 const total=Object.keys(cache).filter(n=>pageLayout(layouts[n],cache[n])).length
 if(!total)return warn('저장할 번역이 없습니다.')
 if(total<count&&!confirm('번역이 끝난 '+total+'쪽과 나머지 원문을 함께 저장할까요?'))return
 const button=$('pdfExport')
 button.disabled=true
 try{
  const revision=await pdfRevision(key,count,{layouts,cache,family,version:5})
  const send=(path,data)=>api(path,key,data,null,model,'',revision)
  let blob
  if((await send('pdf-info')).status===200){
   const saved=await send('pdf-read')
   if(saved.status===200)blob=await saved.blob()
  }
  if(!blob){
   const writer=createPDF(revision)
   let bytes=0
   for(let n=1;n<=count;n++){
    if(session!==s||library!==drive.id)throw Error('보관함이나 문서가 바뀌어 저장을 취소했습니다.')
    button.textContent=n+'쪽 저장 중'
    const pg=await s.doc.getPage(n),boxes=pageLayout(layouts[n],cache[n])
    const {canvas,width,height}=await raster(pg,!!boxes?.length)
    const positions=[]
    if(boxes?.length){
     await originalLabels(s,n,pg,boxes)
     if(boxes.some(b=>b.keep))restoreOriginal(canvas,(await raster(pg)).canvas,boxes)
     compose(canvas,boxes,null,family,positions)
    }
    const lines=positions.map(t=>({text:t.text,x:t.x*width,y:t.y*height,width:t.width*width,height:t.height*height}))
    const data=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.94))
    if(!data)throw Error('번역 페이지를 저장할 수 없습니다.')
    bytes+=data.size
    if(bytes>250*1024*1024)throw Error('번역 PDF 용량이 250MB를 넘습니다.')
    writer.addPage({width,height,lines,pixelWidth:canvas.width,pixelHeight:canvas.height,jpeg:new Uint8Array(await data.arrayBuffer())})
    canvas.width=0
   }
   blob=writer.finish()
   if(library!==drive.id||session!==s)throw Error('보관함이나 문서가 바뀌어 저장을 취소했습니다.')
   try{await send('pdf-write',blob)}catch{warn('보관함에 PDF를 저장하지 못해 다운로드만 진행합니다.')}
  }
  const a=el('a','');a.download=translationName(s.paper,lang,model,total<count,'pdf')
  a.href=URL.createObjectURL(blob);a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)
 }finally{button.disabled=false;button.textContent='번역 PDF'}
}
$('paper').hidden=true;list()
$('search').onclick=()=>$('results').showModal()
$('query').onsubmit=async e=>{
 e.preventDefault();const hits=$('hits');hits.textContent='검색 중…'
 try{
 const r=await api('search','',$('keywords').value.trim()),data=await r.json()
 if(isPrivate)return
 hits.replaceChildren()
 for(const item of data.message.items){
 if(!item.title?.[0]||!item.DOI)continue
 const a=el('a',item.title[0]);a.href='https://doi.org/'+item.DOI.split('/').map(encodeURIComponent).join('/');a.target='_blank';a.rel='noopener noreferrer'
 hits.append(a,el('br',''),el('small',item.publisher||item.DOI),el('hr',''))
 }
 if(!hits.childElementCount)hits.textContent='검색 결과가 없습니다.'
 }catch{hits.textContent='검색에 실패했습니다. 잠시 후 다시 시도하세요.'}
}
async function checkRelease(manual=false){
 if(isPrivate)return
 $('check').disabled=true
 try {
  const {current,next,channel}=await (await api('update')).json()
  if(isPrivate)return
  if(channel==="store"){if(manual){$("message").textContent="Microsoft Store 라이브러리에서 업데이트를 확인하세요.";$("download").hidden=true;$("release").hidden=false}return}
  $('message').textContent=next?'나란히 '+next+' 업데이트가 있습니다.':'최신 버전 '+current+'을 사용 중입니다.'
  $('download').hidden=!next;$('release').hidden=!manual&&!next
 }catch{
  if(manual){$('message').textContent='업데이트 확인에 실패했습니다. 잠시 후 다시 시도하세요.';$('download').hidden=true;$('release').hidden=false}
 }finally{$('check').disabled=isPrivate}
}
$('later').onclick=()=>$('release').hidden=true
$('check').onclick=()=>checkRelease(true)
setInterval(checkRelease,86400000)

const startNotice=$('startNotice'),normalNotice=startNotice.textContent
function applyPrivacy(){
 connections.privacyChanged()
 catalog.notice()
 $('private').checked=isPrivate
 $('connect').classList.toggle('active',isPrivate)
 $('connect').title=isPrivate?'설정 · 보호 모드 켜짐':'설정 · 내 드라이브와 구독 AI 연결'
 for(const id of ['search','check','pause'])$(id).disabled=isPrivate
 startNotice.textContent=isPrivate?'개인정보 보호 모드입니다. 저장해 둔 번역과 메모를 열 수 있습니다.':normalNotice
 if(isPrivate){
  $('release').hidden=true
  $('hits').replaceChildren()
  if(session){stop();session.work='개인정보 보호 모드';show()}
 }else if(session&&paused){session.work='일시 정지';show()}
}
setupDrive({
 drive,api,
 async prepare(){
  if(session)stop()
  await writes
  if(editor.dirty()||failed)throw Error('저장하지 못한 변경 사항이 있습니다. 먼저 저장 상태를 확인하세요.')
 },
 busy:value=>{transferring=value},
 async privacy(enabled){
  if(enabled)stop()
  isPrivate=await (await api('privacy','',enabled?'on':'off')).json()
  applyPrivacy()
 }
})

applyPrivacy()
catalog.home()
if(drive.available)checkRelease()
if(drive.available&&location.search==='?resume'&&lib.papers[0]){
 history.replaceState(null,'','/'+location.hash)
 await open(lib.papers[0])
}
