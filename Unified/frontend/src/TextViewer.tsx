import {useLayoutEffect,useMemo,useState} from 'react'
import type {ReactNode} from 'react'
import {ChevronLeft,ChevronRight,Minus,Plus,X} from 'lucide-react'
import {reader} from './bridge'
import {textSections,type OpenText} from './textFile'
import ReadAloud,{ReadButton} from './ReadAloud'

declare module './bridge' {
  interface Reader { PickReadingText():Promise<{name:string,body:string}|null> }
}

export async function openText(){
  const file=await reader.PickReadingText()
  if(!file)return
  const sections=textSections(file.body)
  if(!sections.length)throw Error('파일에 읽을 내용이 없습니다.')
  return {name:file.name,sections}
}

export default function TextViewer({file,pdf,pdfPage,pdfPages,turnPDF,close}:{
  file:OpenText,pdf?:ReactNode,pdfPage:number,pdfPages:number,turnPDF:(n:number)=>void,close:()=>void
}){
  const [reading,listen]=useState(false)
  const [page,setPage]=useState(1)
  const [size,resize]=useState(19)
  const section=file.sections[page-1]
  const pages=file.sections.length
  const pair=!!pdf
  const number=section.pdfPage
  // Only a one-to-one sequence of explicit page labels can drive both
  // panes. A long text split into arbitrary chunks is still readable alone.
  const marked=useMemo(()=>file.sections.every((part,i)=>!!part.pdfPage&&part.pdfPage<=pdfPages&&
    (i===0||part.pdfPage>(file.sections[i-1].pdfPage??0))),[file,pdfPages])
  const linkedPDF=pair&&marked?number:undefined
  function turn(n:number){
    if(n>=1&&n<=pages&&Number.isInteger(n))setPage(n)
  }
  useLayoutEffect(()=>{
    if(pair&&number&&number<=pdfPages&&pdfPage!==number)turnPDF(number)
  },[pair,number,page])
  return <>
    <div className="ra-split">
      {pdf}
      <div className="ra-text">
        <div className="ra-text-head">
          <span className="ra-text-tag">TXT</span><strong title={file.name}>{file.name}</strong>
          <button aria-label="글자 작게" title="글자 작게" disabled={size<=13} onClick={()=>resize(size-2)}><Minus/></button>
          <button title="기본 크기" onClick={()=>resize(19)}>{size}px</button>
          <button aria-label="글자 크게" title="글자 크게" disabled={size>=35} onClick={()=>resize(size+2)}><Plus/></button>
          <button aria-label="텍스트 파일 닫기" title="텍스트 파일 닫기" onClick={close}><X/></button>
        </div>
        <div key={page} className="scroll ra-text-scroll">
          <article className="ra-text-page" data-read-side={linkedPDF?'translated':undefined} style={{fontSize:size}} aria-label="텍스트 본문">
            {section.body.split(/\n[ \t]*\n+/).map((p,i)=><p key={i}>{p}</p>)}
          </article>
          {reading&&!linkedPDF&&page<pages&&<div className="ra-ahead" aria-hidden="true" inert>
            <article className="ra-text-page">
              {file.sections[page].body.split(/\n[ \t]*\n+/).map((p,i)=><p key={i}>{p}</p>)}
            </article>
          </div>}
        </div>
      </div>
    </div>
    {reading&&<ReadAloud page={page} pages={pages} mode={linkedPDF?'both':'text'} linkedPDF={linkedPDF}
      target="auto" translated={!!linkedPDF} turn={turn} close={()=>listen(false)}/>}
    <div className="ra-text-paging">
      {pair&&<>
        <button disabled={pdfPage<=1} aria-label="PDF 이전 쪽" onClick={()=>turnPDF(pdfPage-1)}><ChevronLeft/></button>
        <span>PDF {pdfPage} / {pdfPages}</span>
        <button disabled={pdfPage>=pdfPages} aria-label="PDF 다음 쪽" onClick={()=>turnPDF(pdfPage+1)}><ChevronRight/></button>
      </>}
      <span className="ra-file-info">{pair?(number?pdfPage===number?'쪽 번호로 연결':'TXT에 표시된 PDF '+number+'쪽':'쪽 번호 없는 TXT'):'이 창에서만 열림'}</span>
      <div className="grow"/>
      <button disabled={page<=1} aria-label="텍스트 이전 쪽" onClick={()=>turn(page-1)}><ChevronLeft/></button>
      <span>TXT</span>
      <input key={page} aria-label="텍스트 쪽 번호" defaultValue={page} inputMode="numeric"
        onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur()}}
        onBlur={e=>{turn(Number(e.target.value));e.target.value=String(page)}}/>
      <span>/ {pages}</span>
      <button disabled={page>=pages} aria-label="텍스트 다음 쪽" onClick={()=>turn(page+1)}><ChevronRight/></button>
      <div className="grow"/>
      <ReadButton active={reading} page={page} begin={()=>{turn(1);listen(true)}} onClick={()=>listen(!reading)}/>
    </div>
  </>
}
