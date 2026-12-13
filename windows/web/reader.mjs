import * as pdfjs from './pdf.min.mjs'
import {createCatalog,folders,pdfInfo} from './catalog.mjs'
import {setupMemo} from './memo.mjs'
import {setupConnections} from './settings.mjs'
import {setupDrive} from './drive.mjs'
import {readLayout,translationChunks,imageNotice} from './page-layout.mjs'
import {setupTranslationPDF,pageCount} from './translation-pdf.mjs'
import {setupDesktop} from './desktop.mjs'
pdfjs.GlobalWorkerOptions.workerSrc='./pdf.worker.min.mjs'
const $=s=>document.getElementById(s),token=location.hash.slice(1)
const languages={ko:'한국어',en:'영어',ja:'일본어',zh:'중국어',de:'독일어',fr:'프랑스어',es:'스페인어',it:'이탈리아어',pt:'포르투갈어',ru:'러시아어',vi:'베트남어'}
for(const [id,label] of Object.entries(languages))$('lang').add(new Option(label,id))
function warn(msg=''){$('warning').hidden=!msg;$('warning').textContent=msg}
window.onunhandledrejection=e=>warn(e.reason?.message||'처리 중 오류가 발생했습니다.')
let drive
async function api(path,key='',body=null,signal,model=$('model').value,selection='',{revision,lang=$('lang').value}={}){
 const r=await fetch('/'+path+'?key='+key+'&model='+model+'&lang='+lang,{method:'POST',headers:{'X-Naranhi':token,'X-Library':drive?.id||'','X-Selected-Folder':selection,...(revision?{'X-PDF-Revision':revision}:{})},body,signal})
 if(path.startsWith('pdf-')&&!r.ok&&r.status!==409)throw Error(r.status===413?'번역 PDF가 250MB를 넘습니다.':'번역 PDF를 보관함에서 읽거나 저장하지 못했습니다.')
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
let session,serial=0,zoom=1,drag,paint=0,paused=false,controller
const persist=()=>save('library',lib)
const el=(tag,text)=>{const e=document.createElement(tag);e.textContent=text;return e}
const pdf=setupTranslationPDF({api,pdfjs,warn})
const editor=setupMemo({read,enqueue,current:()=>session})
const catalog=createCatalog({lib,read,editor,open,remove:removePaper,privateMode:()=>isPrivate,current:()=>session,
 saveLibrary:async()=>{await persist();$('forest').value='';list()}})
function list(){
 const f=$('forest'),prev=f.value;f.replaceChildren(new Option('전체 논문',''))
 for(const name of folders(lib))f.add(new Option(name,name))
 f.value=prev;if(f.selectedIndex<0)f.selectedIndex=0
 $('items').replaceChildren()
 for(const p of lib.papers){
 if((f.value&&f.value!==p.folder)||!p.title.toLowerCase().includes($('filter').value.toLowerCase()))continue
 const b=el('button',p.title);b.classList.toggle('active',p===session?.paper)
 b.append(el('br',''),el('small',(p.folder||'미분류')+' · '+p.page+' / '+p.count+'쪽'))
 b.onclick=()=>open(p);$('items').append(b)
 }
}
function clipList(){
 $('clips').replaceChildren()
 const s=session;if(!s)return
 for(const c of s.notes.clips){
 const box=el('article',''),go=el('button',c.page+'쪽으로'),del=el('button','삭제')
 go.onclick=()=>turn(c.page);del.onclick=()=>{if(confirm('이 표시를 삭제할까요?')){s.notes.clips.splice(s.notes.clips.indexOf(c),1);storeMemo();clipList()}}
 box.append(go,del)
 if(c.image?.startsWith('data:image/png;base64,')){const img=el('img','');img.src=c.image;const a=el('a','PNG 저장');a.download='나란히-'+c.page+'.png';a.href=c.image;box.append(img,a)}
 else box.append(el('p',c.text))
 $('clips').append(box)
 }
 overlays()
}
function storeMemo(){
 editor.save(session.paper.id,session.notes)
}
window.onbeforeunload=e=>{if(editor.dirty()||failed||transferring||pdf.busy()){e.preventDefault();e.returnValue=true}}
async function load(file){
 if(!file||document.querySelector('dialog[open]'))return
 if(!/\.pdf$/i.test(file.name)&&file.type!=='application/pdf')return warn('PDF 파일을 선택하세요.')
 if(file.size>250*1024*1024)throw Error('250MB 이하의 PDF를 선택하세요.')
 const data=new Uint8Array(await file.arrayBuffer())
 const id=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),n=>n.toString(16).padStart(2,'0')).join('')
 const p=lib.papers.find(x=>x.id===id)||{id,title:file.name,page:1,folder:catalog.folder()}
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
  else if(savedOnly)pdf.refresh()
  return
 }
 const bytes=data||new Uint8Array(await (await api('read',p.id)).arrayBuffer())
 const size=bytes.byteLength
 const task=pdfjs.getDocument({data:bytes.slice(),isEvalSupported:false,useSystemFonts:true,enableXfa:false})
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
 controller?.abort();pdf.reset();session?.task.destroy()
 session={paper:p,task,doc,notes,cache:{},work:''}
 p.count=doc.numPages;p.info=info;lib.papers=[p,...lib.papers.filter(q=>q!==p)]
 $('start').hidden=true;$('paper').hidden=false
 catalog.enterReader(p);$('count').textContent='/ '+p.count;$('page').max=p.count
 $('forest').value='';$('filter').value='';zoom=1;resizePages();clipList();turn(page);start(savedOnly)
}
function show(){
 const s=session;if(!s)return
 catalog.progress(s)
 const text=s.cache[s.paper.page]||'번역 대기 중'
 if($('translation').textContent!==text)$('translation').textContent=text
 pdf.refresh()
 $('label').textContent=text===imageNotice?'이미지 원문':languages[lib.lang]+' 번역'
 $('status').textContent=pageCount(s.cache,s.paper.count)+' / '+s.paper.count+'쪽 처리 · '+s.work
}
async function turn(num){
 const s=session;if(!s)return
 const i=++paint,n=s.paper.page=Math.min(s.paper.count,Math.max(1,Math.floor(+num)||1))
 $('page').value=n
 $('prev').disabled=n===1
 $('next').disabled=n===s.paper.count
 list();persist();show();drag=null;$('overlay').replaceChildren()
 $('translation').scrollTop=$('source').scrollTop=0
 const pg=await s.doc.getPage(n),base=pg.getViewport({scale:1})
 const view=pg.getViewport({scale:Math.min(3,2500/Math.max(base.width,base.height))})
 const canvas=document.createElement('canvas');canvas.width=view.width;canvas.height=view.height
 if(i!==paint)return
 await pg.render({canvasContext:canvas.getContext('2d'),viewport:view}).promise
 if(i!==paint)return
 canvas.id='book';$('book').replaceWith(canvas);$('paper').style.width=zoom*100+'%';overlays()
}
function stop(){controller?.abort();paused=true;$('pause').textContent='계속';if(session){session.work='일시 정지';show()}}
async function start(savedOnly=false){
 const s=session;if(!s)return
 s.reload=false
 controller?.abort();const {signal}=controller=new AbortController()
 paused=false;$('pause').textContent='일시 정지';warn()
 pdf.reset()
 const {model,lang}=lib
 const prefix=s.paper.id+'-'+model+'_'+lang+'_'
 s.cache={};s.work='저장한 번역 확인 중';show()
 try{
 const done=await read(prefix+'pages',{})
 if(signal.aborted)return
 s.cache=done
 pdf.attach(s,model,lang)
 if(isPrivate||savedOnly){s.work=isPrivate?'개인정보 보호 모드':'저장한 번역';paused=true;$('pause').textContent='계속';show();return}
 let verified=false
 while(!signal.aborted){
 const n=!s.cache[s.paper.page]?s.paper.page:Array.from({length:s.paper.count},(_,i)=>i+1).find(i=>!s.cache[i])
 if(!n){s.work='완료';show();return}
 s.work=n+'쪽 읽는 중';show()
 const pg=await s.doc.getPage(n),layout=await readLayout(pg)
 if(signal.aborted)return
 let result=''
 if(!layout.source)result=imageNotice
 else if(layout.keep)result=layout.source
 else {
 if(!verified){await api('status','',null,signal,model);verified=true}
 s.work=n+'쪽 번역 중';show()
 for(const part of translationChunks(layout.paragraphs)){
  const r=await api('translate','',part,signal,model,'',{lang})
  result+=(result?'\n\n':'')+(await r.text()).trim()
 }
 }
 if(signal.aborted)return
 s.cache[n]=result;await save(prefix+'pages',s.cache)
 if(!signal.aborted)show()
 }
 }catch(e){if(!signal.aborted){stop();warn(e.message)}}
}
function overlays(){
 const o=$('overlay');o.replaceChildren()
 for(const c of session.notes.clips)if(c.image&&c.page===session.paper.page){const b=el('div','');for(const key of ['left','top','width','height']){const v=c.box?.[key];if(typeof v==='string'&&/^\d+(?:\.\d+)?%$/.test(v)&&parseFloat(v)<=100)b.style[key]=v};o.append(b)}
}
const o=$('overlay')
$('area').onclick=()=>{if(session){o.classList.toggle('pick');$('area').classList.toggle('active')}}
o.onpointerdown=e=>{if(!o.classList.contains('pick'))return;o.setPointerCapture(e.pointerId);drag={x:e.offsetX,y:e.offsetY,b:el('div','')};o.append(drag.b)}
o.onpointermove=e=>{
 if(!drag)return
 const x=Math.max(0,Math.min(o.clientWidth,e.offsetX)),y=Math.max(0,Math.min(o.clientHeight,e.offsetY))
 drag.box={left:100*Math.min(x,drag.x)/o.clientWidth+'%',top:100*Math.min(y,drag.y)/o.clientHeight+'%',width:100*Math.abs(x-drag.x)/o.clientWidth+'%',height:100*Math.abs(y-drag.y)/o.clientHeight+'%'}
 Object.assign(drag.b.style,drag.box)
}
o.onpointerup=e=>{
 if(!drag)return
 o.onpointermove(e);const {box}=drag;drag=null
 const c=$('book'),x=parseFloat(box.left)*c.width/100,y=parseFloat(box.top)*c.height/100,w=parseFloat(box.width)*c.width/100,h=parseFloat(box.height)*c.height/100
 if(w>8&&h>8){
 const t=el('canvas','');t.width=w;t.height=h;t.getContext('2d').drawImage(c,x,y,w,h,0,0,w,h)
 session.notes.clips.unshift({page:session.paper.page,image:t.toDataURL(),box});storeMemo()
 }
 $('area').click();clipList()
}
$('excerpt').onmousedown=e=>e.preventDefault()
$('excerpt').onclick=()=>{const sel=getSelection();if(!session||!['translation','translationLayer'].some(id=>$(id).contains(sel.anchorNode)&&$(id).contains(sel.focusNode))||!sel.toString().trim())return warn('번역문에서 저장할 글을 선택하세요.')
 session.notes.clips.unshift({page:session.paper.page,text:sel.toString()});storeMemo();clipList();warn()}
$('copy').onclick=()=>navigator.clipboard.writeText(session?.cache[session.paper.page]||'')
$('folder').onclick=()=>{if(session)catalog.organize('move',session.paper)}
$('remove').onclick=()=>{if(session)catalog.organize('delete',session.paper)}
async function removePaper(p){
 if(failed||transferring)return
 await writes
 if(editor.dirty(p.id)){warn('메모 저장을 확인한 후 삭제하세요.');return}
 ++serial
 if(session?.paper===p){
  stop();pdf.reset();paint++;session.task.destroy();session=null
  editor.clear()
  $('translation').replaceChildren();$('clips').replaceChildren();$('overlay').replaceChildren()
  $('book').width=0;$('paper').hidden=true
 }
 lib.papers=lib.papers.filter(x=>x.id!==p.id)
 list();catalog.home()
 await persist();await api('remove',p.id)
}
$('filter').oninput=$('forest').onchange=list
$('file').onchange=e=>{load(e.target.files[0]);e.target.value=''}
$('open').onclick=$('startOpen').onclick=()=>$('file').click()
setupDesktop({load})
$('prev').onclick=()=>turn(session?.paper.page-1);$('next').onclick=()=>turn(session?.paper.page+1);$('page').onchange=e=>turn(e.target.value)
function resizePages(){
 for(const id of ['paper','translatedPage'])$(id).style.width=zoom*100+'%'
}
$('plus').onclick=()=>{zoom=Math.min(4,zoom+.25);resizePages()}
$('minus').onclick=()=>{zoom=Math.max(1,zoom-.25);resizePages()}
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
  await pdf.wait()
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
