import {memoEntries,collectedMemos,renderMemo} from './notebook.mjs'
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

export function setupMemo({read,enqueue,current,jump}){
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
 const choice=$('noteChoice'),rendered=$('noteRendered'),selected=new Map()
 function entry(){
  const entries=memoEntries(active.notes)
  return entries[selected.get(active.id)]||active.notes
 }
 function previewMode(on){
  $('notePreview').textContent=on?'편집':'미리보기'
  $('notePreview').setAttribute('aria-pressed',String(on))
  rendered.hidden=!on;memo.hidden=on
  if(on&&active)renderMemo(rendered,memo.value,(page,line)=>{
   if(dialog.open)dialog.close()
   jump(active.id,page,line)
  })
 }
 function selectEntry(index){
  const entries=memoEntries(active.notes)
  if(!entries[index])index=0
  selected.set(active.id,index)
  choice.replaceChildren(...entries.map((n,i)=>new Option(i?n.title:'기본 메모',String(i))))
  choice.value=String(index)
  choice.title=choice.selectedOptions[0].textContent
  if(memo.value!==(entry().memo||''))memo.value=entry().memo||''
  previewMode(false);count()
 }
 choice.onchange=()=>{if(active)selectEntry(Number(choice.value))}
 $('noteNew').onclick=()=>{
  if(!active)return
  $('noteName').value=''
  $('newNote').showModal();$('noteName').focus()
 }
 $('cancelNote').onclick=()=>$('newNote').close()
 $('newNote').querySelector('form').onsubmit=e=>{
  e.preventDefault()
  const title=$('noteName').value.trim()
  if(!active||!title)return
  const entries=memoEntries(active.notes)
  const found=entries.findIndex((n,i)=>(i?n.title:'기본 메모')===title)
  if(found<0){
   active.notes.notebooks=[...entries.slice(1),{title,memo:''}]
   store.save(active.id,active.notes)
  }
  selectEntry(found<0?entries.length:found)
  $('newNote').close();memo.focus()
 }
 $('notePreview').onclick=()=>previewMode(rendered.hidden)
 $('noteDownload').onclick=()=>{
  if(!active)return
  const a=document.createElement('a')
  a.download=($('memoPaper').textContent+' - '+choice.title).replace(/[\\/:*?"<>|]/g,'_').slice(0,150)+'.md'
  a.href=URL.createObjectURL(new Blob([memo.value],{type:'text/markdown;charset=utf-8'}))
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),10000)
 }
 for(const btn of editor.querySelectorAll('[data-wrap]')){
  btn.onmousedown=e=>e.preventDefault()
  btn.onclick=()=>{
   if(!active)return
   previewMode(false)
   const prefix=btn.dataset.wrap,bold=prefix==='**'
   const from=bold?memo.selectionStart:memo.value.lastIndexOf('\n',memo.selectionStart-1)+1
   const to=memo.selectionEnd,part=memo.value.slice(from,to)
   memo.setRangeText(bold?'**'+part+'**':prefix+part.replaceAll('\n','\n'+prefix),from,to,'end')
   if(bold)memo.setSelectionRange(from+2,to+2)
   memo.dispatchEvent(new Event('input'));memo.focus()
  }
 }
 function append(id,text){
  if(!active||active.id!==id||!text.trim())return false
  previewMode(false)
  memo.setRangeText((memo.value.trim()?'\n\n':'')+text,memo.value.length,memo.value.length,'end')
  memo.dispatchEvent(new Event('input'));memo.focus();memo.scrollTop=memo.scrollHeight
  return true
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
  active=null;preview=null;previewMode(false);choice.replaceChildren()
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
  selectEntry(selected.get(p.id)||0)
  if(!same){memo.setSelectionRange(0,0);memo.scrollTop=0}
  memo.disabled=false
  $('memoExpand').disabled=false
  notify(p.id,store.state(p.id))
  count()
 }
 memo.oninput=()=>{
  if(!active)return
  entry().memo=memo.value
  count()
  store.save(active.id,active.notes)
 }
 $('memoRetry').onclick=()=>{if(active)store.save(active.id,active.notes)}
 $('retryNotes').onclick=()=>store.retry()
 function setupTabs(id,change){
  const tabs=Array.from($(id).children)
  tabs.forEach((tab,i)=>{
   tab.onclick=()=>{
    for(const button of tabs){
     button.tabIndex=button===tab?0:-1
     button.setAttribute('aria-selected',String(button===tab))
    }
    change(tab)
   }
   tab.onkeydown=e=>{
    const next={ArrowRight:(i+1)%tabs.length,ArrowLeft:(i+tabs.length-1)%tabs.length,Home:0,End:tabs.length-1}[e.key]
    if(next===undefined)return
    e.preventDefault();tabs[next].click();tabs[next].focus()
   }
  })
 }
 setupTabs('inspectorTabs',tab=>{
  for(const button of $('inspectorTabs').children)$(button.getAttribute('aria-controls')).hidden=button!==tab
  if(tab!==$('memoTab')&&active)preview?.(collectedMemos(active.notes))
  showFailures()
  $('inspector').scrollTop=0
 })
 $('editMemo').onclick=()=>{$('memoTab').click();memo.focus()}
 setupTabs('readerTabs',tab=>{
  $('notes').dataset.tab=tab.id==='readerMemo'?'memo':tab.id==='readerInfo'?'info':'chat'
  $('notes').scrollTop=0
 })
 $('memoExpand').onclick=()=>{
  if(!active)return
  if(dialog.open){dialog.close();return}
  dialog.showModal()
  place($('largeMemoHost'))
  $('memoExpand').querySelector('span').textContent='접기'
  $('memoExpand').title='메모 접기'
  memo.focus({preventScroll:true})
 }
 dialog.onclose=()=>{
  place($(document.body.classList.contains('home')?'catalogMemoHost':'readerMemoHost'))
  $('memoExpand').querySelector('span').textContent='확대'
  $('memoExpand').title='메모 확대'
  if(!memo.disabled)memo.focus({preventScroll:true})
 }
 const split=setupSplit()
 function home(){
  split.close()
  place($('catalogMemoHost'))
  showFailures()
 }
 return {load,clear,bind,append,selectEntry,save:store.save,dirty:store.dirty,home}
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
 function changeView(update){
  const panes=[$('source'),$('translation')]
  const current=panes.find(p=>p.clientWidth)
  const progress=current?current.scrollTop/Math.max(1,current.scrollHeight-current.clientHeight):0
  update()
  for(const pane of panes)if(pane.clientWidth)pane.scrollTop=progress*(pane.scrollHeight-pane.clientHeight)
 }
 function toggle(on){
  if(on===shown())return
  changeView(()=>{
   reader.dataset.view=mode.value
   document.body.classList.toggle('split',on)
   if(on)adjust(50)
   else{pointer=null;adjust(ratio)}
  })
  $('splitMemo').setAttribute('aria-pressed',String(on))
  $('splitMemo').textContent=on?'읽기 화면 복귀':'메모 반반'
 }
 mode.onchange=()=>changeView(()=>{reader.dataset.view=mode.value})
 $('splitMemo').onclick=()=>toggle(!shown())
 $('memoHalf').onclick=()=>toggle(true)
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
