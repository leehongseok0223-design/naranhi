// PDF text runs may use ordinary digits for the superscript and may put
// the note number in a separate span. Work in unrotated page coordinates.
export type PrintedRun={
  el:HTMLElement,text:string,top:number,bottom:number,left:number,right:number,size:number
}
const number=/^(?:[1-9]\d{0,2}|[*†‡])$/
const noteLine=/^([1-9]\d{0,2}|[*†‡])\s+(?=\p{L})/u
const raised=/[¹²³⁰⁴-⁹]+/g

export function printedNotes(rows:PrintedRun[],omit:Set<Element>,aspect:number){
  const notes=new Set<string>()
  const callouts:PrintedRun[]=[]
  for(let i=0;i<rows.length;i++){
    const row=rows[i],next=rows[i+1],prior=rows[i-1]
    const label=row.text.normalize('NFKC')
    const separate=number.test(label)
    if(separate&&prior&&row.size<prior.size*.8&&row.top<prior.top&&
       prior.top-row.top<prior.size*.65&&Math.abs(row.left-prior.right)<prior.size*aspect&&
       /(?:\p{Ll}{3,}|[가-힣.!?。！？])$/u.test(prior.text)){
      callouts.push(row)
      continue
    }
    // A detached marker near the bottom may already be hidden as a folio.
    // Still look to its right for a related line of text.
    if(row.top<.68||row.el.hasAttribute('data-body')||(!separate&&omit.has(row.el)))continue
    const marker=separate?label:noteLine.exec(label)?.[1]
    if(!marker)continue
    const body=separate?next:row
    if(!body||!/\p{L}/u.test(body.text)||body.el.hasAttribute('data-body'))continue
    if(separate&&(row.size>body.size*.83||Math.abs(row.top-body.top)>body.size*.65||
      Math.abs(body.left-row.right)>body.size*aspect*1.6))continue
    // A normal numbered paragraph can also be last on the page. Require
    // smaller type and whitespace below prose in the same column.
    let above:PrintedRun|undefined
    for(const other of rows){
      if(other.bottom>row.top||other.right<row.left||other.left>body.right||
         !/\p{L}{2}/u.test(other.text)||omit.has(other.el))continue
      if(!above||other.bottom>above.bottom)above=other
    }
    if(!above||body.size>above.size*.94||row.top-above.bottom<above.size*.7)continue
    notes.add(marker)
    omit.add(row.el);omit.add(body.el)
    // Follow wrapped lines only within this note's column and type size.
    let last=body
    for(let j=i+(separate?2:1);j<rows.length;j++){
      const line=rows[j]
      if(line.top<last.top||line.top-last.bottom>body.size*1.3||!/\p{L}/u.test(line.text)||
         Math.abs(line.size-body.size)>body.size*.14||
         Math.abs(line.left-body.left)>body.size*aspect*2.5||line.el.hasAttribute('data-body'))break
      omit.add(line.el)
      last=line
    }
  }
  for(const row of callouts)if(notes.has(row.text.normalize('NFKC')))omit.add(row.el)
}

// Reflow removes geometric evidence. Only skip a trailing note when its
// number also appears as a callout earlier in this same document page.
const callout=/(?<=[a-z]{3}|[가-힣]|\p{L}[.!?。！？])([1-9]\d{0,2})(?=[(（,.;:!?。！？]|$)/gu
export function reflowNotes(sheet:HTMLElement,omit:Set<Element>){
  const blocks=Array.from(sheet.querySelectorAll<HTMLElement>('.doc-reading > .doc-body,.ra-text-page > p'))
  const notes=new Set<string>()
  for(let i=blocks.length-1;i>0&&i>=blocks.length-12;i--){
    const label=noteLine.exec(blocks[i].textContent?.trim().normalize('NFKC')??'')?.[1]
    if(!label)break
    const linked=blocks.slice(0,i).some(el=>{
      const s=el.textContent??''
      return s.match(raised)?.some(n=>n.normalize('NFKC')===label)||
        (!sheet.classList.contains('ra-text-page')&&s.match(callout)?.includes(label))
    })
    if(!linked)break
    notes.add(label)
    omit.add(blocks[i])
  }
  return (text:string)=>notes.size&&!sheet.classList.contains('ra-text-page')?
    text.replace(callout,n=>notes.has(n)?' '.repeat(n.length):n):text
}
