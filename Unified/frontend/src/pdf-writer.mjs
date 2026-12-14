// All PDF syntax is ASCII. User text appears only as UTF-16BE hex in ToUnicode.
// Keeping binary streams as Blob parts avoids converting page images to strings.
function number(value){
 if(!Number.isFinite(value)||Math.abs(value)>1e15)throw RangeError('PDF 좌표가 잘못되었습니다.')
 return String(Number(value.toFixed(6)))
}
const hex=code=>code.toString(16).padStart(2,'0')
function unicode(char){
 let result=''
 for(let i=0;i<char.length;i++)result+=char.charCodeAt(i).toString(16).padStart(4,'0')
 return result
}

function cmap(font){
 const pairs=Array.from(font.codes,([char,code])=>'<'+hex(code)+'> <'+unicode(char)+'>')
 let data='/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n'+
  '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n'+
  '/CMapName /Naranhi'+font.id+' def\n/CMapType 2 def\n'+
  '1 begincodespacerange\n<00> <ff>\nendcodespacerange\n'
 // PDF permits at most 100 mappings per bfchar section.
 for(let i=0;i<pairs.length;i+=100){
  const group=pairs.slice(i,i+100)
  data+=group.length+' beginbfchar\n'+group.join('\n')+'\nendbfchar\n'
 }
 return data+'endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend'
}

export function createPDF(revision){
 if(typeof revision!=='string'||!/^[0-9a-f]{64}$/.test(revision))throw TypeError('PDF 버전 정보가 잘못되었습니다.')
 const offsets=[0],parts=[],pages=[]
 let size=0,result,font,blank,encoding,widths
 function append(part){
  parts.push(part)
  size+=typeof part==='string'?part.length:part.size
 }
 function reserve(){return offsets.push(0)-1}
 function object(id,body,data){
  offsets[id]=size
  const header=id+' 0 obj\n'
  if(data===undefined)return append(header+body+'\nendobj\n')
  const stream=typeof data==='string'?new Blob([data]):data
  append(header+'<< '+body+' /Length '+stream.size+' >>\nstream\n')
  append(stream)
  append('\nendstream\nendobj\n')
 }
 const catalog=reserve(),tree=reserve()
 append('%PDF-1.7\n%Naranhi-Revision: '+revision+'\n')
 append(new Blob([new Uint8Array([37,226,227,207,211,10])]))

 // Each Type 3 glyph advances one em without painting. Share the shape and
 // metrics across all fonts, keeping just the current 255 mappings in memory.
 function writeFont(){
  if(!blank){
   blank=reserve()
   encoding=reserve()
   widths=reserve()
   object(blank,'','1000 0 d0')
   object(encoding,'<< /Type /Encoding /Differences [1'+' /blank'.repeat(255)+'] >>')
   object(widths,'['+'1000 '.repeat(255)+']')
  }
  const map=reserve()
  object(map,'',cmap(font))
  // Explicit ascent and descent let PDFKit compute selection bounds.
  object(font.id,'<< /Type /Font /Subtype /Type3 /FontBBox [0 -200 1000 800] '+
   '/FontMatrix [0.001 0 0 0.001 0 0] /FirstChar 1 /LastChar 255 '+
   '/FontDescriptor << /Type /FontDescriptor /FontName /Naranhi'+font.id+
   ' /Flags 4 /FontBBox [0 -200 1000 800] /ItalicAngle 0 /Ascent 800 /Descent -200 /CapHeight 750 /StemV 80 >> '+
   '/Widths '+widths+' 0 R /Encoding '+encoding+' 0 R /Resources << >> '+
   '/CharProcs << /blank '+blank+' 0 R >> /ToUnicode '+map+' 0 R >>')
 }

 // Keep runs contiguous across pages, switching only when a new character
 // needs a slot. Tz fits the text to the supplied line rectangle.
 function textLayer(lines,pageHeight,resources){
  let data=''
  for(const {text,x,y,width,height} of lines){
   if(!text||!text.trim()||width<=0||height<=0)continue
   const chars=Array.from(text.toWellFormed?.() ?? text)
   const scale=number(100*width/(height*chars.length))
   const baseline=number(pageHeight-y-height*0.8)
   data+='BT 3 Tr '+scale+' Tz 1 0 0 1 '+number(x)+' '+baseline+' Tm\n'
   let run='',current
   for(const char of chars){
    if(!font||(font.codes.size===255&&!font.codes.has(char))){
     if(font)writeFont()
     font={id:reserve(),codes:new Map()}
    }
    if(font!==current){
     if(run)data+='<'+run+'> Tj\n'
     resources.add(font.id)
     data+='/F'+font.id+' '+number(height)+' Tf\n'
     current=font
     run=''
    }
    if(!font.codes.has(char))font.codes.set(char,font.codes.size+1)
    run+=hex(font.codes.get(char))
    if(run.length>=8192){
     data+='<'+run+'> Tj\n'
     run=''
    }
   }
   if(run)data+='<'+run+'> Tj\n'
   data+='ET\n'
  }
  return data
 }
 function addPage({width,height,pixelWidth,pixelHeight,jpeg,lines=[]}){
  if(result)throw Error('이미 저장된 PDF입니다.')
  if(!(width>0&&height>0&&[pixelWidth,pixelHeight].every(v=>Number.isSafeInteger(v)&&v>0))){
   throw RangeError('PDF 페이지 크기가 잘못되었습니다.')
  }
  if(!(jpeg instanceof Uint8Array)||!jpeg.byteLength)throw TypeError('JPEG 이미지가 필요합니다.')
  const w=number(width),h=number(height),resources=new Set()
  const commands='q '+w+' 0 0 '+h+' 0 0 cm /Im0 Do Q\n'+textLayer(lines,height,resources)
  const image=reserve(),content=reserve(),page=reserve()
  object(image,'/Type /XObject /Subtype /Image /Width '+pixelWidth+' /Height '+pixelHeight+
   ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode',new Blob([jpeg]))
  object(content,'',commands)
  const names=Array.from(resources,id=>'/F'+id+' '+id+' 0 R').join(' ')
  object(page,'<< /Type /Page /Parent '+tree+' 0 R /MediaBox [0 0 '+w+' '+h+'] '+
   '/Resources << /XObject << /Im0 '+image+' 0 R >> /Font << '+names+' >> >> /Contents '+content+' 0 R >>')
  pages.push(page+' 0 R')
 }
 function finish(){
  if(result)return result
  if(!pages.length)throw Error('저장할 PDF 페이지가 없습니다.')
  if(font)writeFont()
  object(tree,'<< /Type /Pages /Count '+pages.length+' /Kids ['+pages.join(' ')+'] >>')
  object(catalog,'<< /Type /Catalog /Pages '+tree+' 0 R >>')
  const start=size
  if(start>=1e10)throw RangeError('PDF 파일이 너무 큽니다.')
  append('xref\n0 '+offsets.length+'\n0000000000 65535 f \n')
  for(let i=1;i<offsets.length;i++)append(String(offsets[i]).padStart(10,'0')+' 00000 n \n')
  append('trailer\n<< /Size '+offsets.length+' /Root '+catalog+' 0 R >>\nstartxref\n'+start+'\n%%EOF\n')
  result=new Blob(parts,{type:'application/pdf'})
  parts.length=0
  return result
 }
 return {addPage,finish}
}
