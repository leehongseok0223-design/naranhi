const $=id=>document.getElementById(id)

// Reads share the live record while a PDF is opening or a write is outstanding.
// Capture the ID before queuing. A newer revision supersedes an unstarted write.
export function createNoteStore({read,enqueue,notify}){
 const pending=new Map(),loading=new Map()
 function load(id){
  if(pending.has(id))return Promise.resolve(pending.get(id).notes)
  if(!loading.has(id)){
   const task=read(id+'-notes',{memo:'',clips:[]}).finally(()=>loading.delete(id))
   loading.set(id,task)
  }
  return loading.get(id)
 }
 function save(id,notes){
  const ticket={notes,state:'저장 중'}
  pending.set(id,ticket)
  notify(id,ticket.state)
  const latest=()=>pending.get(id)===ticket
  return enqueue(id+'-notes',()=>latest()?JSON.stringify(notes):null).then(()=>{
   if(!latest())return
   pending.delete(id)
   notify(id,'저장됨')
  },()=>{
   if(!latest())return
   ticket.state='저장 실패'
   notify(id,ticket.state)
  })
 }
 const failed=()=>[...pending].filter(([,ticket])=>ticket.state==='저장 실패')
 const retry=()=>Promise.all(failed().map(([id,ticket])=>save(id,ticket.notes)))
 return {load,save,retry,failed,dirty:id=>id?pending.has(id):pending.size>0,state:id=>pending.get(id)?.state||'자동 저장'}
}

export function setupMemo({read,enqueue,current}){
 const memo=$('memo'),editor=$('memoEditor'),dialog=$('memoDialog')
 let active=null,preview=null
 const showFailures=()=>{
  $('unsavedNotes').hidden=!store.failed().some(([id])=>id!==active?.id||!memo.getClientRects().length)
 }
 const notify=(id,state)=>{
  showFailures()
  if(active?.id!==id)return
  $('saved').textContent=state
  $('saved').classList.toggle('error',state==='저장 실패')
  $('memoRetry').hidden=state!=='저장 실패'
 }
 const store=createNoteStore({read,enqueue,notify})
 function load(p){
  if(active?.id===p.id)return Promise.resolve(active.notes)
  if(current()?.paper.id===p.id)return Promise.resolve(current().notes)
  return store.load(p.id)
 }
 function count(){
  $('memoCount').textContent=memo.value.length.toLocaleString('ko')+'자'
 }
 function place(host){
  if(editor.parentElement!==host){
   const scroll=memo.scrollTop
   host.append(editor)
   memo.scrollTop=scroll
  }
 }
 function clear(p){
  if(p&&p.id===active?.id)return
  active=null;preview=null
  $('unsavedNotes').hidden=!store.failed().length
  memo.value='';memo.disabled=true
  $('memoExpand').disabled=true
  $('memoRetry').hidden=true
  $('saved').textContent=p?'불러오는 중':''
  $('memoCount').textContent=''
 }
 function bind(p,notes,updatePreview){
  if(dialog.open)dialog.close()
  const same=active?.id===p.id
  active={id:p.id,notes}
  preview=updatePreview
  place($(preview?'catalogMemoHost':'readerMemoHost'))
  $('memoPaper').textContent=p.info?.title||p.title
  if(!same||memo.value!==notes.memo){
   memo.value=notes.memo||''
   memo.setSelectionRange(0,0)
   memo.scrollTop=0
  }
  memo.disabled=false
  $('memoExpand').disabled=false
  notify(p.id,store.state(p.id))
  count()
 }
 memo.oninput=()=>{
  if(!active)return
  active.notes.memo=memo.value
  count()
  store.save(active.id,active.notes)
 }
 $('memoRetry').onclick=()=>{if(active)store.save(active.id,active.notes)}
 $('retryNotes').onclick=()=>store.retry()
 function tab(showMemo,focus=false){
  $('detailsPane').hidden=showMemo
  $('catalogMemoHost').hidden=!showMemo
  for(const id of ['infoTab','memoTab']){
   const selected=(id==='memoTab')===showMemo
   $(id).setAttribute('aria-selected',String(selected))
   $(id).tabIndex=selected?0:-1
  }
  if(!showMemo)preview?.(memo.value)
  showFailures()
  $('inspector').scrollTop=0
  if(focus)memo.focus({preventScroll:true})
 }
 $('infoTab').onclick=()=>tab(false)
 $('memoTab').onclick=()=>tab(true)
 $('editMemo').onclick=()=>tab(true,true)
 $('inspectorTabs').onkeydown=e=>{
  if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return
  e.preventDefault()
  const toMemo=e.key==='End'||(e.key!=='Home'&&e.target===$('infoTab'))
  tab(toMemo)
  $(toMemo?'memoTab':'infoTab').focus()
 }
 $('memoExpand').onclick=()=>{
  if(!active)return
  if(dialog.open){dialog.close();return}
  dialog.showModal()
  place($('largeMemoHost'))
  $('memoExpand').textContent='접기'
  memo.focus({preventScroll:true})
 }
 dialog.onclose=()=>{
  place($(document.body.classList.contains('home')?'catalogMemoHost':'readerMemoHost'))
  $('memoExpand').textContent='확대'
  if(!memo.disabled)memo.focus({preventScroll:true})
 }
 const split=setupSplit()
 function home(){
  split.close()
  place($('catalogMemoHost'))
  showFailures()
 }
 return {load,clear,bind,save:store.save,dirty:store.dirty,home}
}

// The two fractions divide only the usable area, excluding the divider itself.
export function splitBounds(span,stacked){
 const min=Math.min(50,Math.max(20,Math.ceil(100*(stacked?145:285)/Math.max(1,span))))
 return [min,100-min]
}

function setupSplit(){
 const reader=$('reader'),handle=$('splitHandle'),mode=$('paperView')
 const narrow=matchMedia('(max-width: 760px)')
 let ratio=50,pointer=null,heldOffset=0,initialPosition=0
 const shown=()=>document.body.classList.contains('split')
 function geometry(){
  const stacked=narrow.matches,box=reader.getBoundingClientRect()
  const thickness=stacked?handle.offsetHeight:handle.offsetWidth
  const span=(stacked?box.height:box.width)-thickness
  return {stacked,span,origin:(stacked?box.top:box.left)+thickness/2}
 }
 function adjust(value){
  const {span,stacked}=geometry()
  if(!shown()){
   if(span>0)handle.setAttribute('aria-valuenow',Math.round(100*(handle.getBoundingClientRect().left-reader.getBoundingClientRect().left)/span))
   for(const key of ['aria-valuemin','aria-valuemax','aria-valuetext'])handle.removeAttribute(key)
   handle.setAttribute('aria-orientation','vertical')
   return
  }
  const [min,max]=splitBounds(span,stacked)
  ratio=Math.max(min,Math.min(max,Math.round(value)))
  reader.style.setProperty('--pages',ratio+'fr')
  reader.style.setProperty('--notes',(100-ratio)+'fr')
  handle.setAttribute('aria-orientation',stacked?'horizontal':'vertical')
  handle.setAttribute('aria-valuemin',min)
  handle.setAttribute('aria-valuemax',max)
  handle.setAttribute('aria-valuenow',ratio)
  handle.setAttribute('aria-valuetext','논문 '+ratio+'%, 메모 '+(100-ratio)+'%')
 }
 function toggle(on){
  if(on===shown())return
  document.body.classList.toggle('split',on)
  $('splitMemo').setAttribute('aria-pressed',String(on))
  $('splitMemo').textContent=on?'읽기 화면 복귀':'메모 반반'
  $('memoHalf').textContent=on?'50:50':'반반'
  if(on){
   mode.value=innerWidth>=1240?'both':'source'
   mode.onchange()
   adjust(50)
  }else{pointer=null;adjust(ratio)}
 }
 mode.onchange=()=>{reader.dataset.view=mode.value}
 $('splitMemo').onclick=()=>toggle(!shown())
 $('memoHalf').onclick=()=>shown()?adjust(50):toggle(true)
 handle.ondblclick=()=>shown()?adjust(50):toggle(true)
 handle.onpointerdown=e=>{
  if(!e.isPrimary||e.button!==0)return
  const {span,stacked,origin}=geometry()
  pointer=e.pointerId
  initialPosition=stacked?e.clientY:e.clientX
  heldOffset=shown()?initialPosition-origin-span*ratio/100:0
  handle.setPointerCapture(pointer)
  handle.focus({preventScroll:true})
 }
 handle.onpointermove=e=>{
  if(e.pointerId!==pointer)return
  if(!shown()){
   if(Math.abs(e.clientX-initialPosition)<4)return
   toggle(true)
  }
  const {span,stacked,origin}=geometry()
  if(span>0)adjust(100*((stacked?e.clientY:e.clientX)-origin-heldOffset)/span)
 }
 handle.onpointerup=handle.onpointercancel=handle.onlostpointercapture=()=>{pointer=null}
 handle.onkeydown=e=>{
  if(!shown()&&['ArrowLeft','ArrowRight','Home','End','Enter'].includes(e.key))toggle(true)
  const values={Home:0,End:100,ArrowLeft:ratio-5,ArrowRight:ratio+5,ArrowUp:ratio-5,ArrowDown:ratio+5,Enter:50}
  if(!Object.hasOwn(values,e.key))return
  e.preventDefault();adjust(values[e.key])
 }
 document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&!e.isComposing&&shown()&&!document.querySelector('dialog[open]'))toggle(false)
 })
 const observer=new ResizeObserver(()=>adjust(ratio))
 observer.observe(reader)
 observer.observe($('notes'))
 return {close:()=>toggle(false)}
}
