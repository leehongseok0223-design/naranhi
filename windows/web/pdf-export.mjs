// One JPEG per page. Keep only the compressed blobs between renders.
export async function imagePDF(numbers,render){
 const parts=[],offsets=[0],kids=[]
 let length=0
 function append(data){parts.push(data);length+=typeof data==='string'?data.length:data.size}
 function object(id,header,body){
  offsets[id]=length
  append(id+' 0 obj\n<< '+header)
  if(body){
   append(' /Length '+(body.size??body.length)+' >>\nstream\n')
   append(body);append('\nendstream')
  }else append(' >>')
  append('\nendobj\n')
 }
 append('%PDF-1.4\n')
 object(1,'/Type /Catalog /Pages 2 0 R')
 for(const n of numbers){
  const {canvas,width,height}=await render(n)
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.94))
  if(!blob)throw Error('PDF에 넣을 이미지를 만들지 못했습니다.')
  const id=3+kids.length*3
  kids.push(id+' 0 R')
  object(id,'/Type /Page /Parent 2 0 R /MediaBox [0 0 '+width+' '+height+'] /Resources << /XObject << /PageImage '+(id+1)+' 0 R >> >> /Contents '+(id+2)+' 0 R')
  object(id+1,'/Type /XObject /Subtype /Image /Width '+canvas.width+' /Height '+canvas.height+' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode',blob)
  object(id+2,'','q '+width+' 0 0 '+height+' 0 0 cm /PageImage Do Q')
  canvas.width=0
 }
 object(2,'/Type /Pages /Count '+kids.length+' /Kids ['+kids.join(' ')+']')
 const start=length
 append('xref\n0 '+offsets.length+'\n0000000000 65535 f \n')
 for(const offset of offsets.slice(1))append(String(offset).padStart(10,'0')+' 00000 n \n')
 append('trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+start+'\n%%EOF\n')
 return new Blob(parts,{type:'application/pdf'})
}