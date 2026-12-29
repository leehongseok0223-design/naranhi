export type TextSection={body:string,pdfPage?:number}
export type OpenText={name:string,sections:TextSection[]}

// Preserve the page markers written by Naranhi's TXT/Markdown export.
// Ordinary files may not have any page correspondence with the PDF.
export function textSections(input:string){
  const sections:TextSection[]=[]
  const source=input.replace(/\r\n?/g,'\n')
  const marker=/^(?:\[(\d{1,6})쪽\]|<!-- (\d{1,6})쪽 -->)[ \t]*$/gm
  let from=0,pdfPage:number|undefined
  function add(end:number){
    while(from<end){
      let stop=Math.min(from+8000,end)
      if(stop<end){
        const part=source.slice(from,stop)
        const at=Math.max(part.lastIndexOf('\n'),part.lastIndexOf('. '),part.lastIndexOf('。'),part.lastIndexOf('? '),part.lastIndexOf('! '))
        if(at>3000)stop=from+at+1
        else if(/[\ud800-\udbff]/.test(source[stop-1]))stop--
      }
      const body=source.slice(from,stop).trim()
      if(body)sections.push({body,pdfPage})
      from=stop
    }
  }
  for(const match of source.matchAll(marker)){
    add(match.index)
    pdfPage=Number(match[1]||match[2])||undefined
    from=match.index+match[0].length
  }
  add(source.length)
  return sections
}
