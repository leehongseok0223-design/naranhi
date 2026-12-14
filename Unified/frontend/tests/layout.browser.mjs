// From frontend, run node tests/layout.browser.mjs DIR [800 1200 ...].
// Pair each PDFium page JSON with its same-stem translation TXT. Log only
// counts and zero-based indices (sorted pairs, then rendered paragraphs).
import {build} from 'esbuild'
import {readdir,readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {join} from 'node:path'
const {chromium}=createRequire(import.meta.url)('playwright-core')
const [dir,...args]=process.argv.slice(2)
const widths=args.length?args.map(Number):[800]
if(!dir||widths.some(w=>!Number.isInteger(w)||w<1||w>8192))
  throw Error('Usage: node tests/layout.browser.mjs DIR [width ...]')
const names=new Set(await readdir(dir))
const pairs=[...names].filter(f=>f.endsWith('.json')&&names.has(f.slice(0,-5)+'.txt')).sort()
if(!pairs.length)throw Error('No matching JSON and TXT files')

const app=await build({
  stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
    import {createRoot} from 'react-dom/client'
    import {flushSync} from 'react-dom'
    import './src/styles.css'
    import Translation from './src/Translation'
    const sheet=document.querySelector('.sheet'),root=createRoot(sheet)
    window.show=async({page,text,width})=>{
      sheet.style.width=width+'px'
      sheet.style.height=width*page.height/page.width+'px'
      flushSync(()=>root.render(<Translation page={page} text={text}/>))
      await document.fonts.ready
      window.dispatchEvent(new Event('naranhi-typography'))
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
    }
  `},
  bundle:true,jsx:'automatic',outfile:'layout.js',write:false,define:{'process.env.NODE_ENV':'"production"'}
})

function measure(pageWidth){
  const bounds=document.querySelector('.tr-page').getBoundingClientRect()
  const blocks=document.querySelectorAll('.tr-block')
  const range=document.createRange(),glyphs=[],outside=new Set(),shrunk=[]
  for(const [id,el] of blocks.entries()){
    const style=getComputedStyle(el)
    const matrix=new DOMMatrixReadOnly(style.transform==='none'?undefined:style.transform)
    const original=Number(el.dataset.font)*bounds.width/pageWidth
    if(parseFloat(style.fontSize)*Math.min(matrix.a,matrix.d)<original*.8)shrunk.push(id)
    const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT)
    for(let node;node=walker.nextNode();){
      let offset=0
      for(const char of node.data){
        offset+=char.length
        if(/\s/u.test(char))continue
        range.setStart(node,offset-char.length)
        range.setEnd(node,offset)
        const {left,right,top,bottom,width,height}=range.getBoundingClientRect()
        if(!width||!height)continue
        if(left<bounds.left-.5||right>bounds.right+.5||top<bounds.top-.5||bottom>bounds.bottom+.5)
          outside.add(id)
        glyphs.push({id,left,right,top,bottom,width,height})
      }
    }
  }
  // Actual glyph ranges include side bearings. A half-width and half-height
  // intersection flags a candidate for inspection, especially in diagrams.
  glyphs.sort((a,b)=>a.top-b.top)
  const overlaps=new Map()
  for(const [i,a] of glyphs.entries()){
    for(let j=i+1;j<glyphs.length&&glyphs[j].top<a.bottom;j++){
      const b=glyphs[j]
      if(a.id===b.id)continue
      const dx=Math.min(a.right,b.right)-Math.max(a.left,b.left)
      const dy=Math.min(a.bottom,b.bottom)-b.top
      if(dx<Math.min(a.width,b.width)*.5||dy<Math.min(a.height,b.height)*.5)continue
      const key=[Math.min(a.id,b.id),Math.max(a.id,b.id)].join(',')
      overlaps.set(key,(overlaps.get(key)??0)+1)
    }
  }
  return {blocks:blocks.length,glyphs:glyphs.length,outside:[...outside],shrunk,overlaps:Object.fromEntries(overlaps)}
}

const browser=await chromium.launch({channel:'chrome'})
try{
  const tab=await browser.newPage({offline:true,locale:'ko-KR',viewport:{width:Math.max(...widths),height:1200}})
  await tab.route('**/*',route=>route.abort())
  await tab.setContent('<!doctype html><html lang="ko"><body><div class="sheet"></div></body></html>')
  for(const file of app.outputFiles){
    if(file.path.endsWith('.css'))await tab.addStyleTag({content:file.text})
    else await tab.addScriptTag({content:file.text})
  }
  for(const [index,file] of pairs.entries()){
    try{
      const page=JSON.parse(await readFile(join(dir,file),'utf8'))
      const text=await readFile(join(dir,file.slice(0,-5)+'.txt'),'utf8')
      if(!(page.width>0&&page.height>0&&page.lines?.length&&text.trim()))throw Error()
      for(const width of widths){
        await tab.evaluate(data=>window.show(data),{page,text,width})
        const result=await tab.evaluate(measure,page.width)
        console.log(JSON.stringify({index,width,...result}))
      }
    }catch{
      // Parser and browser exceptions can contain the document contents.
      throw Error('Could not read or render input pair '+index)
    }
  }
}finally{await browser.close()}
