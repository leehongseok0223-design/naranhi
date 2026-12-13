// All worker code, WASM and language models are served by the embedded Go FS.
let engine,language
async function create(lang){
 const {default:Tesseract}=await import('./ocr/tesseract.esm.min.js')
 const base=new URL('./ocr/',import.meta.url).href
 return Tesseract.createWorker(lang,1,{
  workerPath:base+'worker.min.js',workerBlobURL:false,corePath:base+'tesseract-core-lstm.wasm.js',
  langPath:base.slice(0,-1),cacheMethod:'none',gzip:true,errorHandler:()=>{}
 })
}
export async function recognize(canvas,diagram=false,signal){
 const lang=diagram?'eng':'eng+kor'
 signal?.throwIfAborted()
 if(language!==lang){
  engine?.then(w=>w.terminate(),()=>{})
  engine=create(lang)
  language=lang
 }
 const task=engine
 const stop=()=>{
  if(task===engine){engine=language=null;task.then(w=>w.terminate(),()=>{})}
 }
 try{
  const worker=await task
  signal?.throwIfAborted()
  const {data}=await worker.recognize(canvas,{tessedit_pageseg_mode:diagram?'11':'3'},{blocks:true})
  signal?.throwIfAborted()
  const lines=[]
  for(const block of data.blocks||[])for(const p of block.paragraphs)for(const l of p.lines){
   const {x0,y0,x1,y1}=l.bbox,text=l.text.trim()
   if(!text||x1<=x0||y1<=y0||diagram&&(l.confidence<40||!/[a-z]{2}|[가-힣]/i.test(text)))continue
   lines.push({text,x:x0,y:y0,w:x1-x0,h:y1-y0})
  }
  return lines
 }catch(e){stop();throw e}
}

// Link only vertically consecutive lines in the same diagram node.
export function diagramLabels(lines,width,height){
 const typical=lines.map(l=>l.h).sort((a,b)=>a-b)[Math.floor(lines.length/2)]
 const ai=lines.some(l=>/\b(?:agentic|generative|AI|machine learning)\b/i.test(l.text))
 const labels=[]
 for(const line of [...lines].sort((a,b)=>a.y-b.y)){
  if(line.h>typical*2.3||line.w<line.h*.85)continue
  const text=ai?line.text.replace(/\bAl\b/g,'AI'):line.text
  const mask=[line.x/width,line.y/height,line.w/width,line.h/height]
  const prev=labels.findLast(p=>{
   const gap=line.y-p.y-p.h
   return gap>=-2&&gap<typical*.78&&Math.abs(line.x+line.w/2-p.x-p.w/2)<typical*1.2
  })
  if(prev){
   prev.text+=' '+text
   prev.w=Math.max(prev.x+prev.w,line.x+line.w)-Math.min(prev.x,line.x)
   prev.x=Math.min(prev.x,line.x)
   prev.h=line.y+line.h-prev.y
   prev.masks.push(mask)
   prev.rows++
  }else labels.push({...line,text,font:line.h,rows:1,masks:[mask]})
 }
 return labels
}
