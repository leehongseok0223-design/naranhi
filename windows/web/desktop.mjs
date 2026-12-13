const $=id=>document.getElementById(id)

export function setupDesktop({load}){
 const small=matchMedia('(max-width: 940px)')
 const medium=matchMedia('(max-width: 1160px)')
 const left={button:$('left'),pane:$('library')}
 const right={button:$('right'),pane:$('notes')}
 function reveal(side,show){
  // Collapsing a sidebar must not hide its contents in split memo mode.
  side.pane.toggleAttribute('data-collapsed',!show)
  side.button.setAttribute('aria-expanded',String(show))
 }
 function toggle(side,other){
  if(small.matches)reveal(other,false)
  const show=side.pane.hasAttribute('data-collapsed')
  if(!small.matches&&(side===right||!medium.matches))side.preferred=show
  reveal(side,show)
 }
 left.button.onclick=()=>toggle(left,right)
 right.button.onclick=()=>toggle(right,left)
 function fit(){
  reveal(left,!medium.matches&&left.preferred!==false)
  reveal(right,!small.matches&&right.preferred!==false)
 }
 fit()
 small.addEventListener('change',fit)
 medium.addEventListener('change',fit)

 const modal=()=>document.querySelector('dialog[open]')
 const card=$('dropHint')
 const hasFiles=e=>e.dataTransfer?.types.includes('Files')
 window.addEventListener('dragover',e=>{
  if(!hasFiles(e))return
  e.preventDefault()
  e.dataTransfer.dropEffect=modal()?'none':'copy'
  card.hidden=!!modal()
 })
 window.addEventListener('dragleave',e=>{
  if(!e.relatedTarget)card.hidden=true
 })
 window.addEventListener('dragend',()=>{card.hidden=true})
 window.addEventListener('drop',e=>{
  card.hidden=true
  if(!hasFiles(e))return
  e.preventDefault()
  if(!modal())load(e.dataTransfer.files[0])
 })
 document.addEventListener('keydown',e=>{
  if(e.defaultPrevented||e.isComposing||modal())return
  if(e.key==='Escape'&&small.matches&&!document.body.matches('.home,.split')){
   for(const side of [left,right])if(!side.pane.hasAttribute('data-collapsed')){
    reveal(side,false)
    side.button.focus()
   }
  }
  if(!e.ctrlKey||e.altKey||e.shiftKey)return
  if(e.key.toLowerCase()==='o'){
   e.preventDefault()
   if(!e.repeat)$('file').click()
  }else if(e.key.toLowerCase()==='f'&&$('catalogQuery').getClientRects().length){
   e.preventDefault()
   $('catalogQuery').focus()
   $('catalogQuery').select()
  }
 })
}
