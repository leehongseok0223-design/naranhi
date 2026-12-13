export function memoEntries(notes){
 return [notes,...(Array.isArray(notes.notebooks)?notes.notebooks.filter(n=>typeof n?.memo==='string'&&typeof n.title==='string'):[])]
}
export function collectedMemos(notes){
 return memoEntries(notes).map((n,i)=>i?'## '+n.title+'\n'+n.memo:n.memo).filter(Boolean).join('\n\n')
}
export function markQuote(c){
 return '['+c.page+'쪽] '+c.text.trim()
}
export function renderMemo(host,text,jump){
 host.replaceChildren()
 for(const line of text.split('\n')){
  const row=document.createElement(line.startsWith('## ')?'h3':'div')
  const content=line.replace(/^## /,'').replace(/^\* /,'• ').replace(/^- \[ \] /,'☐ ').replace(/^- \[x\] /i,'☑ ')
  for(const token of content.split(/(\*\*[^*]+\*\*|\[\d+쪽\])/g)){
   if(token.startsWith('**')&&token.endsWith('**')&&token.length>4){
    const bold=document.createElement('strong');bold.textContent=token.slice(2,-2);row.append(bold)
   }else if(jump&&/^\[\d+쪽\]$/.test(token)){
    const btn=document.createElement('button')
    btn.textContent=token;btn.title='해당 쪽 열기'
    btn.onclick=()=>jump(parseInt(token.slice(1)),line)
    row.append(btn)
   }else row.append(token)
  }
  if(!content)row.append(document.createElement('br'))
  host.append(row)
 }
 if(!text)host.textContent='작성한 메모가 없습니다.'
}

export function findNotes(notes,query){
 const term=query.trim().toLowerCase(),hits=[]
 if(!term)return hits
 function match(label,text,details){
  const pos=text.toLowerCase().indexOf(term)
  if(pos<0&&!label.toLowerCase().includes(term))return
  hits.push({label,...details,snippet:(pos>30?'…':'')+text.slice(Math.max(0,pos-30),Math.max(0,pos)+90)})
 }
 memoEntries(notes).forEach((n,index)=>match(index?n.title:'기본 메모',n.memo||'',{index}))
 for(const c of notes.clips||[])if(c.text)match(c.page+'쪽 발췌',c.text,{page:c.page})
 return hits
}
