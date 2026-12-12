import * as pdfjs from './pdf.min.mjs'
pdfjs.GlobalWorkerOptions.workerSrc='./pdf.worker.min.mjs'
const $=s=>document.getElementById(s),token=location.hash.slice(1)
const languages={ko:'한국어',en:'영어',ja:'일본어',zh:'중국어',de:'독일어',fr:'프랑스어',es:'스페인어',it:'이탈리아어',pt:'포르투갈어',ru:'러시아어',vi:'베트남어'}
for(const [id,label] of Object.entries(languages))$('lang').add(new Option(label,id))
function warn(msg=''){$('warning').hidden=!msg;$('warning').textContent=msg}
window.onunhandledrejection=e=>warn(e.reason?.message||'처리 중 오류가 발생했습니다.')
async function api(path,key='',body=null,signal){
 const r=await fetch('/'+path+'?key='+key+'&model='+$('model').value+'&lang='+$('lang').value,{method:'POST',headers:{'X-Naranhi':token},body,signal})
 if(!r.ok)throw Error(r.status===401?'AI 연결에서 설치 및 로그인을 확인하세요.':r.status===502?'번역 오류 · 구독 한도와 연결을 확인하세요.':'저장하거나 불러오지 못했습니다. 파일과 디스크를 확인하세요.')
 return r
}
setInterval(()=>api('ping').catch(()=>warn('앱이 종료되었습니다. 나란히를 다시 실행하세요.')),15000)
let writes=Promise.resolve(),failed=false
function save(key,value){
 const body=JSON.stringify(value)
 const task=writes.then(()=>api('write',key,body))
 writes=task.catch(e=>{failed=true;warn(e.message);$('saved').textContent='저장 실패'})
 return task
}
async function read(key,fallback){await writes;const r=await api('read',key);return r.status===204?fallback:r.json()}
const lib=await read('library',{papers:[],model:'codex',lang:'ko'})
$('model').value=lib.model;$('lang').value=lib.lang
let session,serial=0,zoom=1,drag,paint=0,paused=false,controller,writing=0,dirty=false
const persist=()=>save('library',lib)
const el=(tag,text)=>{const e=document.createElement(tag);e.textContent=text;return e}
function list(){
 const f=$('forest'),prev=f.value;f.replaceChildren(new Option('전체 논문',''))
 for(const name of new Set(lib.papers.map(p=>p.folder).filter(Boolean)))f.add(new Option(name,name))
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
 if(c.image){const img=el('img','');img.src=c.image;const a=el('a','PNG 저장');a.download='나란히-'+c.page+'.png';a.href=c.image;box.append(img,a)}
 else box.append(el('p',c.text))
 $('clips').append(box)
 }
 overlays()
}
function storeMemo(){
 const n=++writing;dirty=true;$('saved').textContent='저장 중'
 save(session.paper.id+'-notes',session.notes).then(()=>{if(n===writing){dirty=false;$('saved').textContent='저장됨'}}).catch(()=>{})
}
$('memo').oninput=()=>{if(session){session.notes.memo=$('memo').value;storeMemo()}}
window.onbeforeunload=e=>{if(dirty||failed){e.preventDefault();e.returnValue=true}}
async function load(file){
 if(!file)return
 if(file.size>250*1024*1024)throw Error('250MB 이하의 PDF를 선택하세요.')
 const data=new Uint8Array(await file.arrayBuffer())
 const id=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),n=>n.toString(16).padStart(2,'0')).join('')
 const p=lib.papers.find(x=>x.id===id)||{id,title:file.name,page:1}
 await open(p,data)
}
async function open(p,data){
 if(failed)return
 const seq=++serial;warn()
 const bytes=data||new Uint8Array(await (await api('read',p.id)).arrayBuffer())
 const doc=await pdfjs.getDocument({data:bytes.slice(),isEvalSupported:false,useSystemFonts:true,enableXfa:false}).promise
 const notes=await read(p.id+'-notes',{memo:'',clips:[]})
 if(seq!==serial){doc.destroy();return}
 if(data)await api('write',p.id,data)
 if(seq!==serial){doc.destroy();return}
 controller?.abort();session?.doc.destroy()
 session={paper:p,doc,notes,cache:{},work:''}
 p.count=doc.numPages;lib.papers=[p,...lib.papers.filter(q=>q!==p)]
 $('start').hidden=true;$('paper').hidden=false;$('memo').disabled=false;$('memo').value=notes.memo;$('saved').textContent='자동 저장'
 $('title').textContent=p.title;$('count').textContent='/ '+p.count;$('page').max=p.count
 $('forest').value='';$('filter').value='';zoom=1;clipList();turn(p.page);start()
}
function show(){
 const s=session;if(!s)return
 $('translation').textContent=s.cache[s.paper.page]||'번역 대기 중'
 $('label').textContent=languages[lib.lang]+' 번역'
 $('status').textContent=Object.keys(s.cache).length+' / '+s.paper.count+'쪽 처리 · '+s.work
}
async function turn(num){
 const s=session;if(!s)return
 const i=++paint,n=s.paper.page=Math.min(s.paper.count,Math.max(1,Math.floor(+num)||1))
 $('page').value=n;list();persist();show();drag=null;$('overlay').replaceChildren()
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
async function start(){
 const s=session;if(!s)return
 controller?.abort();const {signal}=controller=new AbortController()
 paused=false;$('pause').textContent='일시 정지';warn()
 const prefix=s.paper.id+'-'+lib.model+'_'+lib.lang+'_'
 s.cache={};s.work='저장한 번역 확인 중';show()
 try{
 const done=await read(prefix+'pages',{})
 if(signal.aborted)return
 s.cache=done
 let verified=false
 while(!signal.aborted){
 const n=!s.cache[s.paper.page]?s.paper.page:Array.from({length:s.paper.count},(_,i)=>i+1).find(i=>!s.cache[i])
 if(!n){s.work='완료';show();return}
 s.work=n+'쪽 읽는 중';show()
 const pg=await s.doc.getPage(n),items=(await pg.getTextContent()).items
 const text=items.map(v=>(v.str||'')+(v.hasEOL?'\n':' ')).join('').trim()
 if(signal.aborted)return
 let result=''
 if(!text)result='텍스트를 추출할 수 없는 이미지 페이지입니다.'
 else if(/^(references|bibliography|참고문헌)\s*$/im.test(text.slice(0,150)))result=text
 else {
 if(!verified){await api('status','',null,signal);verified=true}
 s.work=n+'쪽 번역 중';show()
 const parts=Array.from(text)
 for(let i=0;i<parts.length;i+=6000){
 const r=await api('translate','',parts.slice(i,i+6000).join(''),signal)
 result+=(result?'\n':'')+await r.text()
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
 for(const c of session.notes.clips)if(c.image&&c.page===session.paper.page){const b=el('div','');Object.assign(b.style,c.box);o.append(b)}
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
$('excerpt').onclick=()=>{const sel=getSelection();if(!session||!$('translation').contains(sel.anchorNode)||!sel.toString().trim())return warn('번역문에서 저장할 글을 선택하세요.')
 session.notes.clips.unshift({page:session.paper.page,text:sel.toString()});storeMemo();clipList();warn()}
$('copy').onclick=()=>navigator.clipboard.writeText($('translation').textContent)
$('folder').onclick=()=>{if(session){const p=session.paper,v=prompt('폴더 이름을 입력하세요. 비워 두면 미분류로 이동합니다.',p.folder||'');if(v!==null){p.folder=v.trim();$('forest').value='';persist();list()}}}
$('remove').onclick=async()=>{if(!session||!confirm('보관함의 PDF 사본과 번역, 메모, 표시를 모두 삭제할까요? 원본 파일은 유지됩니다.'))return
 const p=session.paper;stop();serial++;paint++;session.doc.destroy();session=null;lib.papers=lib.papers.filter(x=>x!==p)
 await persist();await api('remove',p.id);location.reload()}
$('filter').oninput=$('forest').onchange=list
$('file').onchange=e=>{load(e.target.files[0]);e.target.value=''}
$('open').onclick=$('startOpen').onclick=()=>$('file').click()
window.ondragover=e=>e.preventDefault();window.ondrop=e=>{e.preventDefault();load(e.dataTransfer.files[0])}
$('prev').onclick=()=>turn(session?.paper.page-1);$('next').onclick=()=>turn(session?.paper.page+1);$('page').onchange=e=>turn(e.target.value)
$('plus').onclick=()=>{zoom=Math.min(4,zoom+.25);$('paper').style.width=zoom*100+'%'}
$('minus').onclick=()=>{zoom=Math.max(1,zoom-.25);$('paper').style.width=zoom*100+'%'}
$('model').value=lib.model;$('lang').value=lib.lang
$('model').onchange=$('lang').onchange=()=>{lib.model=$('model').value;lib.lang=$('lang').value;persist();start()}
$('connect').onclick=()=>$('help').showModal()
$('retry').onclick=async()=>{if(session)start();else{await api('status');warn();$('status').textContent='연결됨'}}
$('pause').onclick=()=>paused?start():stop()
$('left').onclick=()=>$('library').hidden=!$('library').hidden
$('right').onclick=()=>$('notes').hidden=!$('notes').hidden
$('export').onclick=()=>{if(!session)return;const a=el('a','');a.href=URL.createObjectURL(new Blob([Object.entries(session.cache).map(([k,v])=>k+'쪽\n'+v).join('\n\n')],{type:'text/plain;charset=utf-8'}));a.download=session.paper.title+'.txt';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)}
if(innerWidth<760)$('library').hidden=$('notes').hidden=true
$('paper').hidden=true;list()
$('search').onclick=()=>$('results').showModal()
$('query').onsubmit=async e=>{
 e.preventDefault();const hits=$('hits');hits.textContent='검색 중…'
 try{
 const r=await api('search','',$('keywords').value.trim()),data=await r.json()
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
 $('check').disabled=true
 try {
  const {current,next,channel}=await (await api('update')).json()
  if(channel==="store"){if(manual){$("message").textContent="Microsoft Store 라이브러리에서 업데이트를 확인하세요.";$("download").hidden=true;$("release").hidden=false}return}
  $('message').textContent=next?'나란히 '+next+' 업데이트가 있습니다.':'최신 버전 '+current+'을 사용 중입니다.'
  $('download').hidden=!next;$('release').hidden=!manual&&!next
 }catch{
  if(manual){$('message').textContent='업데이트 확인에 실패했습니다. 잠시 후 다시 시도하세요.';$('download').hidden=true;$('release').hidden=false}
 }finally{$('check').disabled=false}
}
$('later').onclick=()=>$('release').hidden=true
$('check').onclick=()=>checkRelease(true)
checkRelease()
setInterval(checkRelease,86400000)
