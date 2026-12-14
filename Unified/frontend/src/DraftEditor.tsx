import {useLayoutEffect, useRef, useState, type RefObject} from 'react'
import {Schema} from 'prosemirror-model'
import {EditorState} from 'prosemirror-state'
import {EditorView} from 'prosemirror-view'
import {baseKeymap, toggleMark} from 'prosemirror-commands'
import {history, redo, undo} from 'prosemirror-history'
import {keymap} from 'prosemirror-keymap'
import {ObjectDialog} from './DraftObject'
import type {ObjectData} from './researchData'
import {Bold, Italic, ImagePlus, Table2} from 'lucide-react'
import {sectionRuns, type Section, type Run} from './researchData'
import 'prosemirror-view/style/prosemirror.css'

const schema = new Schema({
  nodes: {doc: {content:'(text|object)*', marks:'_', whitespace:'pre'}, text:{},
    object:{inline:true,atom:true,attrs:{data:{}},leafText:()=>'\uFFFC',
      toDOM(node){
        const {image,cells,caption}=node.attrs.data as ObjectData
        const figure=document.createElement('figure')
        figure.className='rs-object'
        figure.title='클릭하여 편집'
        if(image){const img=document.createElement('img');img.src=image;img.alt=caption||'그림';figure.append(img)}
        if(cells){
          const table=document.createElement('table')
          for(const row of cells){
            const tr=table.insertRow()
            for(const text of row)tr.insertCell().textContent=text
          }
          figure.append(table)
        }
        if(caption){const label=document.createElement('figcaption');label.textContent=caption;figure.append(label)}
        return figure
      }
    }},
  marks: {
    bold: {toDOM:()=>['strong',0]},
    italic: {toDOM:()=>['em',0]},
  }
})
function documentFor(section:Section) {
  return schema.node('doc',null,sectionRuns(section).filter(r=>r.text).map(r=>
    r.object?schema.node("object",{data:r.object}):schema.text(r.text, Object.keys(schema.marks).filter(k=>r[k as 'bold'|'italic']).map(k=>schema.mark(k)))))
}
export type Insert = (text:string,citation:boolean,image?:string)=>void
export default function DraftEditor({section,size,insert,change}:{
  section:Section;size:number;insert:RefObject<Insert|null>;change:(s:Section,cite:boolean)=>void
}){
  const [modal,setModal]=useState<{initial:ObjectData;pos?:number;file?:File}>()
  const host=useRef<HTMLDivElement>(null)
  const view=useRef<EditorView|null>(null)
  const current=useRef({section,change})
  current.current={section,change}
  const [active,setActive]=useState<string[]>([])
  useLayoutEffect(()=>{
    const newline=()=>{const v=view.current!;v.dispatch(v.state.tr.insertText('\n').scrollIntoView());return true}
    const state=EditorState.create({doc:documentFor(section), plugins:[history(),keymap({
      'Mod-b':toggleMark(schema.marks.bold),'Mod-i':toggleMark(schema.marks.italic),
      'Mod-z':undo,'Mod-y':redo,'Mod-Shift-z':redo,Enter:newline,'Shift-Enter':newline,
    }),keymap(baseKeymap)]})
    const v=new EditorView(host.current!,{state,
      attributes:{role:'textbox','aria-multiline':'true','aria-label':'원고 본문'},
      handleClickOn(_,__,node,pos){
        if(node.type!==schema.nodes.object)return false
        setModal({initial:node.attrs.data,pos});return true
      },
      handlePaste(v,e){
        const file=e.clipboardData?.files[0]
        if(file?.type.startsWith('image/')){setModal({initial:{caption:''},file});return true}
        const text=e.clipboardData?.getData('text/plain')
        if(text)v.dispatch(v.state.tr.insertText(text.replace(/\r\n?/g,'\n')).scrollIntoView())
        return true
      },
      dispatchTransaction(tr){
        const next=view.current!.state.apply(tr)
        view.current!.updateState(next)
        const {from,to,empty,$from}=next.selection
        setActive(empty ? (next.storedMarks??$from.marks()).map(m=>m.type.name)
          : Object.keys(schema.marks).filter(k=>next.doc.rangeHasMark(from,to,schema.marks[k])))
        if(!tr.docChanged)return
        const runs:Run[]=[]
        next.doc.forEach(n=>runs.push(n.type===schema.nodes.object?{text:'\uFFFC',object:n.attrs.data}:{text:n.text!,bold:!!schema.marks.bold.isInSet(n.marks),italic:!!schema.marks.italic.isInSet(n.marks)}))
        current.current.change({...current.current.section,body:next.doc.textContent,
          runs:runs.some(r=>r.object||r.bold||r.italic)?runs:undefined},!!tr.getMeta('citation'))
      }
    })
    view.current=v
    insert.current=(text,citation,image)=>{
      if(image){setModal({initial:{image,caption:text}});return}
      const {from,to}=v.state.selection
      const body=v.state.doc.textContent
      const prefix=!citation&&from&&body[from-1]!=='\n'?'\n':''
      const suffix=!citation&&to<body.length&&body[to]!=='\n'?'\n':''
      v.dispatch(v.state.tr.insertText(prefix+text+suffix).setMeta('citation',citation).scrollIntoView())
      v.focus()
    }
    return ()=>{v.destroy();view.current=null;insert.current=null}
  },[])
  useLayoutEffect(()=>{
    const v=view.current!, doc=documentFor(section)
    if(!v.state.doc.eq(doc))v.updateState(EditorState.create({doc,plugins:v.state.plugins}))
  },[section.body,section.runs])
  return <>
    <div className="rs-format" role="group" aria-label="글자 서식">
      {(['bold','italic'] as const).map(k=>{
        const bold=k==='bold', label=bold?'굵게':'기울임'
        return <button key={k} type="button" title={label+(bold?' (Ctrl+B)':' (Ctrl+I)')} aria-label={label}
          aria-pressed={active.includes(k)} onMouseDown={e=>e.preventDefault()} onClick={()=>{
            const v=view.current!
            toggleMark(schema.marks[k])(v.state,v.dispatch)
            v.focus()
          }}>{bold?<Bold/>:<Italic/>}{label}</button>
      })}
      <button onClick={()=>setModal({initial:{caption:''}})}><ImagePlus/>그림</button>
      <button onClick={()=>setModal({initial:{caption:'',cells:Array.from({length:3},()=>['','',''])}})}><Table2/>표</button>
    </div>
    {modal&&<ObjectDialog {...modal} editing={modal.pos!==undefined} close={()=>{setModal(undefined);view.current?.focus()}} apply={data=>{
      const v=view.current!, tr=v.state.tr
      const from=modal.pos??tr.selection.from, to=modal.pos===undefined?tr.selection.to:from+1
      if(data)tr.replaceWith(from,to,schema.node('object',{data}))
      else tr.delete(from,to)
      v.dispatch(tr.scrollIntoView())
      setModal(undefined);v.focus()
    }}/>}
    <div ref={host} className="rs-rich" style={{fontSize:size}}/>
  </>
}
