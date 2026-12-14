import {Children, createElement, isValidElement, memo, type ReactNode} from 'react'
import {compiler, type MarkdownToJSX} from 'markdown-to-jsx'
import './chatAnswer.css'

// Answers are untrusted. Only verified PDF citations outside the answer are interactive.
const tags=new Set('p strong em del sup sub blockquote h1 h2 h3 h4 h5 h6 ol ul li pre code table thead tbody tr th td div span'.split(' '))
const boundary='\u200a\u2009'
function format(text:string):ReactNode {
  // CommonMark misses closing punctuation followed by a Korean particle, e.g. **표본(48명)**은.
  // Give the parser a temporary word boundary, then remove it even in literal code.
  const source=text.includes(boundary)?text:text.replace(
    /(^|[^\\*_])(\*{1,3}|_{1,3})([^\s*_](?:[^\n*_]*[^\s*_])?)\2(?=[가-힣])/gu,'$&'+boundary)
  const clean=(s:string)=>source===text?s:s.replaceAll(boundary,'')
  const element=(tag:string,props:{key?:number|string,start?:number,alt?:string,checked?:boolean}|null,...children:ReactNode[])=>{
    const key=props?.key
    if(tag==='br'||tag==='hr')return createElement(tag,{key})
    if(tag==='img')return <span key={key}>{clean(props?.alt??'')}</span>
    if(tag==='input')return <span key={key}>{props?.checked?'☑ ':'☐ '}</span>
    const safe=tags.has(tag)?tag:'span'
    return createElement(safe,tag==='ol'?{key,start:props?.start}:{key},
      Children.map(children,c=>typeof c==='string'?clean(c):c))
  }
  try{
    return compiler(source,{
      forceBlock:true,disableAutoLink:true,disableFrontmatter:true,disableParsingRawHTML:true,
      createElement:element as MarkdownToJSX.CreateElement
    })
  }catch{
    return text
  }
}

export const ChatAnswer=memo(function ChatAnswer({text}:{text:string}){
  return <div className="chat-answer">{format(text)}</div>
})

// Memos are plain text. Keep list numbering, cell boundaries and code, without changing chat history.
export function answerText(text:string){
  function plain(nodes:ReactNode):string{
    return Children.toArray(nodes).map(node=>{
      if(!isValidElement<{children?:ReactNode,start?:number}>(node))return String(node)
      const {children,start=1}=node.props
      switch(node.type){
        case 'ol':case 'ul':
          return '\n'+Children.toArray(children).map((item,i)=>
            (node.type==='ol'?(start+i)+'. ':'• ')+plain(item).trim()).join('\n')+'\n'
        case 'hr':case 'br':return '\n'
        case 'tr':return Children.toArray(children).map(plain).join('\t')+'\n'
        case 'p':case 'pre':case 'h1':case 'h2':case 'h3':case 'h4':case 'h5':case 'h6':
          return plain(children)+'\n'
        default:return plain(children)
      }
    }).join('')
  }
  return plain(format(text)).trim()
}
