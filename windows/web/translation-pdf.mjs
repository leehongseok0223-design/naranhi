import {readLayout,renderTranslation,imageNotice} from './page-layout.mjs'
import {createPDF} from './pdf-writer.mjs'

const $=id=>document.getElementById(id)
const maxSize=250*1024*1024
export const pageCount=(cache,count)=>Object.keys(cache).filter(k=>/^[1-9]\d*$/.test(k)&&Number(k)<=count&&typeof cache[k]==='string'&&cache[k].trim()).length

export async function pdfRevision(key,count,cache){
 // Change the version when page placement or font rendering changes. A stale
 // file must never stand in for a different language, model or page snapshot.
 const bytes=new TextEncoder().encode(JSON.stringify(['layout-2',key,count,cache]))
 const hash=await crypto.subtle.digest('SHA-256',bytes)
 return Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('')
}
export function translationName(paper,lang,model,partial,extension){
 const base=paper.title.replace(/\.pdf$/i,'').replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').trim()||'논문'
 return Array.from(base).slice(0,140).join('')+'-번역-'+lang+'-'+model+(partial?'-부분':'')+'.'+extension
}
function download(blob,name){
 const a=document.createElement('a')
 a.href=URL.createObjectURL(blob)
 a.download=name
 a.click()
 setTimeout(()=>URL.revokeObjectURL(a.href),30000)
}
function jpeg(canvas){
 return new Promise((resolve,reject)=>canvas.toBlob(blob=>{
  if(!blob||blob.type!=='image/jpeg')reject(Error('번역 쪽을 PDF에 넣지 못했습니다.'))
  else resolve(blob)
 },'image/jpeg',.94))
}
async function compose(state,cache,revision,notify){
 const {signal,session:{doc},count}=state,writer=createPDF(revision)
 let bytes=0
 for(let n=1;n<=count;n++){
  signal.throwIfAborted()
  notify(n)
  const page=await doc.getPage(n)
  const layout=await readLayout(page)
  signal.throwIfAborted()
  const {canvas,width,height,lines}=await renderTranslation(page,layout,cache[n],signal)
  try{
   const data=await jpeg(canvas)
   bytes+=data.size
   if(bytes>maxSize)throw Error('번역 PDF가 250MB를 넘습니다. 텍스트로 저장해 주세요.')
   writer.addPage({width,height,lines,pixelWidth:canvas.width,pixelHeight:canvas.height,
    jpeg:new Uint8Array(await data.arrayBuffer())})
  }finally{
   canvas.width=canvas.height=0
   if(n!==state.session.paper.page)page.cleanup()
  }
 }
 const blob=writer.finish()
 if(blob.size>maxSize)throw Error('번역 PDF가 250MB를 넘습니다. 텍스트로 저장해 주세요.')
 return blob
}

function showCanvas({canvas,width,height,lines,kind}){
 canvas.id='translatedBook'
 canvas.setAttribute('aria-hidden','true')
 $('translatedBook').replaceWith(canvas)
 const layer=$('translationLayer')
 const parts=document.createDocumentFragment()
 const measure=document.createElement('canvas').getContext('2d')
 for(const line of lines){
  if(!line.text||line.angled||line.height<=0||line.width<=0)continue
  const span=document.createElement('span')
  span.textContent=line.text
  span.style.left=line.x/width*100+'%'
  span.style.top=line.y/height*100+'%'
  span.style.fontSize=line.height/width*100+'cqw'
  measure.font='100px sans-serif'
  const advance=measure.measureText(line.text).width*line.height/100
  if(advance)span.style.transform='scaleX('+line.width/advance+')'
  parts.append(span)
 }
 layer.replaceChildren(parts)
 $('translatedBook').title=kind==='combined'?'문단 위치를 확인할 수 없어 번역문 아래에 원본을 함께 보관했습니다.':''
 $('translation').hidden=true
 $('pdfPreview').hidden=false
}

export function setupTranslationPDF({api,pdfjs,warn}){
 let active,painting
 const status=$('pdfStatus'),button=$('export'),txt=$('exportText'),mode=$('translationMode')
 function textView(){
  $('translation').hidden=false
  $('pdfPreview').hidden=true
 }
 function reset(){
  painting?.abort()
  active?.controller.abort()
  active?.savedTask?.destroy()
  active=null
  status.textContent=''
  button.disabled=txt.disabled=true
  $('translatedBook').width=0
  $('translationLayer').replaceChildren()
  textView()
 }
 function preview(){
  const s=active
  if(!s)return
  const n=s.session.paper.page,text=s.cache[n],saved=s.saved
  if(mode.value!=='pdf'||!text&&!saved){
   painting?.abort()
   s.view=null
   textView()
   return
  }
  if(s.view?.n===n&&s.view.text===text&&s.view.saved===saved)return
  painting?.abort()
  const {signal}=painting=new AbortController()
  s.view={n,text,saved}
  textView()
  ;(async()=>{
   const page=await (saved||s.session.doc).getPage(n)
   const layout=await readLayout(page)
   signal.throwIfAborted()
   const result=await renderTranslation(page,layout,saved?null:text,signal)
   if(signal.aborted)return
   showCanvas(result)
   $('pdfPreview').scrollTop=$('pdfPreview').scrollLeft=0
  })().catch(()=>{
   if(!signal.aborted){
    textView()
    warn('이 쪽의 PDF 미리보기를 표시하지 못해 번역 텍스트를 보여 드립니다.')
   }
  })
 }
 function note(s,message){
  if(s===active)status.textContent=message
 }
 function updateControls(s){
  if(s!==active)return
  button.disabled=!s.done||!!s.job
  txt.disabled=!s.done
  const partial=s.done<s.count
  const hint=!s.done?'번역한 쪽이 생기면 PDF를 저장할 수 있습니다.':partial?'번역한 쪽만 반영하고 나머지 쪽은 원문으로 저장합니다.':'전체 번역 PDF를 저장합니다.'
  button.title=hint
  button.textContent=partial&&s.done?'부분 PDF 저장':'번역 PDF 저장'
 }
 async function build(s,cache,done,manual){
  const {key,signal,model,lang,count}=s
  const revision=await pdfRevision(key,count,cache)
  signal.throwIfAborted()
  const send=(path,body=null)=>api(path,key,body,signal,model,'',{revision,lang})
  const partial=done<count
  const name=translationName(s.session.paper,lang,model,partial,'pdf')
  const skipped=Object.values(cache).filter(text=>text===imageNotice).length
  const label=(partial?'부분 PDF 보관됨':'PDF 보관됨')+(skipped?' · 이미지 '+skipped+'쪽 원문 유지':'')
  let blob
  const existing=await send('pdf-info')
  if(existing.status===200){
   const response=await send('pdf-read')
   if(response.status===200){
    blob=await response.blob()
    signal.throwIfAborted()
    if(!manual&&done===s.done){
     // Read the exact file kept in the library, including in offline mode.
     const task=pdfjs.getDocument({data:new Uint8Array(await blob.arrayBuffer()),isEvalSupported:false,enableXfa:false})
     try{
      const saved=await task.promise
      signal.throwIfAborted()
      if(saved.numPages!==count)throw Error('PDF 쪽수 불일치')
      if(done===s.done){
       s.savedTask=task;s.saved=saved
       preview()
      }else await task.destroy()
     }catch{
      await task.destroy()
      signal.throwIfAborted()
      blob=null
     }
    }
   }
  }
  if(!blob){
   if(partial&&!manual)return
   blob=await compose(s,cache,revision,n=>note(s,'PDF 만드는 중 '+n+' / '+count))
   signal.throwIfAborted()
   try{await send('pdf-write',blob)}
   catch(error){
    if(!signal.aborted&&manual)download(blob,name)
    throw error
   }
  }
  signal.throwIfAborted()
  if(manual)download(blob,name)
  note(s,s.done===done?label:'미번역 쪽은 원문으로 저장')
 }
 function ensure(s,manual=false){
  if(!s.done||s.job||s.signal.aborted)return
  const cache={...s.cache},done=s.done
  s.job=build(s,cache,done,manual).catch(error=>{
   if(s.signal.aborted)return
   note(s,'PDF 저장 실패')
   warn(error.message+' 번역 텍스트는 그대로 유지됩니다. PDF 저장 버튼으로 다시 시도하세요.')
  }).finally(()=>{
   s.job=null
   if(active!==s)return
   updateControls(s)
   if(s.done!==done)request(s)
  })
  updateControls(s)
 }
 function request(s){
  if(s.done===s.count||s.initial&&s.done)ensure(s)
  s.initial=false
 }
 function refresh(){
  const s=active
  if(!s)return
  const done=pageCount(s.cache,s.count)
  if(done!==s.done){
   s.done=done
   if(s.saved){
    s.savedTask.destroy()
    s.savedTask=s.saved=null
   }
   note(s,done&&done<s.count?'미번역 쪽은 원문으로 저장':'')
   updateControls(s)
   request(s)
  }
  preview()
 }
 function attach(session,model,lang){
  reset()
  const controller=new AbortController()
  active={session,model,lang,cache:session.cache,count:session.paper.count,done:-1,initial:true,
   key:session.paper.id+'-'+model+'_'+lang+'_pdf',controller,signal:controller.signal}
  refresh()
 }
 button.onclick=()=>{if(active)ensure(active,true)}
 txt.onclick=()=>{
  if(!active?.done)return
  const {session,cache,lang,model,done,count}=active
  const body=Object.entries(cache).map(([n,v])=>n+'쪽\n'+v).join('\n\n')
  download(new Blob([body],{type:'text/plain;charset=utf-8'}),translationName(session.paper,lang,model,done<count,'txt'))
 }
 mode.onchange=preview
 reset()
 return {attach,reset,refresh,busy:()=>!!active?.job,wait:async()=>{while(active?.job)await active.job}}
}
