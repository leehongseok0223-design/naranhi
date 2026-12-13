const $=id=>document.getElementById(id)

export function setupChat({api,read,current,pdfjs,privateMode,saveAnswer}){
 const history=new Map(),drafts=new Map()
 return (host,p)=>{
  const form=document.createElement('form'),input=document.createElement('textarea'),send=document.createElement('button'),log=document.createElement('div'),hint=document.createElement('small')
  const messages=history.get(p.id)||[]
  history.set(p.id,messages)
  hint.textContent='질문과 관련 쪽의 본문을 선택한 AI로 전송합니다. 대화는 앱을 닫으면 사라집니다.'
  input.placeholder='이 논문에 대해 질문하세요.'
  input.setAttribute('aria-label','논문에 질문하기')
  input.value=drafts.get(p.id)||''
  input.oninput=()=>drafts.set(p.id,input.value)
  input.maxLength=1500;input.required=true
  send.textContent='질문하기';send.className='strong'
  form.className='paperChat'
  form.append(log,input,send,hint)
  host.replaceChildren(form)
  log.className='chatLog'
  log.setAttribute('aria-live','polite')
  const refresh=()=>{
   log.replaceChildren()
   for(const [i,message] of messages.entries()){
    const item=document.createElement('p')
    item.className=i%2?'chatAnswer':'chatQuestion'
    item.textContent=message
    log.append(item)
    if(i%2){
     const add=document.createElement('button')
     add.type='button';add.className='answerToMemo';add.textContent='메모에 추가'
     add.onclick=()=>{
      const question=messages[i-1].replace(/^나  ·  /,'')
      if(!saveAnswer(p.id,'## '+question+'\n'+message,host))hint.textContent='메모를 불러온 뒤 다시 시도하세요.'
     }
     log.append(add)
    }
   }
   if(!messages.length)log.textContent='연구 방법이나 주요 결과를 질문해 보세요. 답변은 메모에 추가할 수 있습니다.'
   log.scrollTop=log.scrollHeight
  }
  refresh()
  form.onsubmit=async e=>{
   e.preventDefault()
   if(privateMode()){hint.textContent='개인정보 보호 모드입니다.';return}
   const question=input.value.trim()
   if(!question||send.disabled)return
   send.disabled=true;send.textContent='근거 찾는 중…'
   let task
   try{
    const active=current(),terms=question.toLowerCase().split(/\s+/).filter(w=>w.length>1)
    const cache=await read(p.id+'-'+$('model').value+'_'+$('lang').value+'_pages',{})
    const pages=Object.entries(cache).map(([n,text])=>({page:+n,text,score:terms.filter(w=>text.toLowerCase().includes(w)).length}))
    if(!pages.length){
     if(active?.paper!==p){
      const bytes=new Uint8Array(await (await api('read',p.id)).arrayBuffer())
      task=pdfjs.getDocument({data:bytes,isEvalSupported:false,enableXfa:false})
     }
     const doc=task?await task.promise:active.doc
     for(const page of new Set([p.page,1,p.count])){
      const pg=await doc.getPage(page)
      const text=(await pg.getTextContent()).items.map(t=>t.str).join(' ')
      if(text.trim())pages.push({page,text,score:0})
     }
    }
    if(!pages.length)throw Error('먼저 스캔 인식과 번역을 진행하세요.')
    const excerpts=pages.sort((a,b)=>b.score-a.score||Number(b.page===p.page)-Number(a.page===p.page)).slice(0,5).map(({page,text})=>({page,text:text.slice(0,3000)}))
    if(privateMode()||host.firstChild!==form)return
    const response=await api('ask','',JSON.stringify({question,history:messages.slice(-4).join('\n').slice(-2000),excerpts}))
    messages.push('나  ·  '+question,await response.text())
    refresh()
    if(input.value.trim()===question){
     if(drafts.get(p.id)===input.value)drafts.delete(p.id)
     input.value=''
    }
   }catch(err){hint.textContent=err.message}
   finally{send.disabled=false;send.textContent='질문하기';task?.destroy()}
  }
 }
}

export function setupMarks({current,save,refresh}){
 let mode='hand',color='#ffda33',pan
 const paper=$('paper'),source=$('source')
 const modes=['hand','selectText','highlight','underline','strike']
 for(const id of modes)$(id).onclick=()=>{
  mode=id
  getSelection()?.removeAllRanges()
  $('readingPages').dataset.tool=id
  if($('overlay').classList.contains('pick'))$('area').click()
  paper.classList.toggle('selectable',mode!=='hand')
  for(const key of modes)$(key).setAttribute('aria-pressed',String(key===mode))
 }
 for(const [name,hex] of Object.entries({'노랑':'#ffda33','초록':'#66c567','파랑':'#3196ed','빨강':'#ed503e','분홍':'#ea69aa','보라':'#9d7bef'})){
  const b=document.createElement('button')
  b.title=name;b.style.backgroundColor=hex
  b.setAttribute('aria-pressed',String(color===hex))
  b.onclick=()=>{
   color=hex
   $('highlight').click()
   for(const other of $('colors').children)other.setAttribute('aria-pressed',String(b===other))
  }
  $('colors').append(b)
 }
 $('pickArea').onclick=$('markArea').onclick=()=>$('area').click()
 $('hand').click()
 for(const pane of [source,$('translation')]){
  pane.addEventListener('pointerdown',e=>{
   if(mode!=='hand'||$('overlay').classList.contains('pick')||e.button!==0)return
   const r=pane.getBoundingClientRect()
   if(e.clientX-r.left>=pane.clientWidth||e.clientY-r.top>=pane.clientHeight)return
   e.preventDefault()
   pan={pane,x:e.clientX+pane.scrollLeft,y:e.clientY+pane.scrollTop}
   pane.setPointerCapture(e.pointerId)
   pane.classList.add('panning')
  })
  pane.onpointermove=e=>{if(pan?.pane===pane)pane.scrollTo(pan.x-e.clientX,pan.y-e.clientY)}
  pane.onlostpointercapture=()=>{pan=null;pane.classList.remove('panning')}
 }
 document.addEventListener('pointerup',()=>{
  if($('overlay').classList.contains('pick')||!['highlight','underline','strike'].includes(mode))return
  const sel=getSelection(),s=current()
  if(!s||!sel.rangeCount||!sel.toString().trim())return
  const right=$('translation').contains(sel.anchorNode)
  const host=right?$('translation').querySelector('.sheet,.plainPage'):paper
  if(!host||!host.contains(sel.anchorNode)||!host.contains(sel.focusNode))return
  const box=host.getBoundingClientRect(),range=sel.getRangeAt(0)
  const rects=Array.from(range.getClientRects()).filter(r=>r.width&&r.height).map(r=>[(r.left-box.left)/box.width,(r.top-box.top)/box.height,r.width/box.width,r.height/box.height])
  if(!rects.length)return
  const clip={text:sel.toString(),page:s.paper.page,mode,color,rects}
  if(right){
   Object.assign(clip,{side:$('format').value,model:$('model').value,lang:$('lang').value})
   if(clip.side==='text'){
    clip.start=range.startOffset;clip.end=range.endOffset
   }
  }
  s.notes.clips.unshift(clip)
  sel.removeAllRanges();save();refresh(true)
 })
 $('undoMark').onclick=()=>{
  const s=current(),clip=s?.notes.clips[0]
  if(!clip)return
  s.notes.clips.shift();save();refresh()
 }
}

export function paintMark(overlay,clip,host){
 if(!Array.isArray(clip.rects)||!/^#[0-9a-f]{6}$/i.test(clip.color))return
 let rects=clip.rects
 if(clip.side==='text'&&host?.firstChild?.nodeType===3&&Number.isInteger(clip.start)&&Number.isInteger(clip.end)){
  const text=host.firstChild
  if(text.data.slice(clip.start,clip.end)!==clip.text||clip.start<0||clip.end>text.length)return
  const range=document.createRange(),box=host.getBoundingClientRect()
  range.setStart(text,clip.start);range.setEnd(text,clip.end)
  rects=Array.from(range.getClientRects()).map(r=>[(r.left-box.left)/box.width,(r.top-box.top)/box.height,r.width/box.width,r.height/box.height])
 }
 for(const rect of rects){
  if(!Array.isArray(rect)||rect.length!==4||!rect.every(n=>Number.isFinite(n)&&Math.abs(n)<=2))continue
  const [x,y,w,h]=rect,b=document.createElement('div')
  const fill=clip.mode==='highlight'
  Object.assign(b.style,{left:x*100+'%',width:w*100+'%',top:(y+(fill?0:clip.mode==='strike'?h/2:h))*100+'%',height:fill?h*100+'%':'2px',background:clip.color,opacity:fill?.4:1})
  overlay.append(b)
 }
}
