document.querySelectorAll('.copycode').forEach(btn=>btn.onclick=async()=>{
 const code=btn.nextElementSibling;
 try{await navigator.clipboard.writeText(code.textContent);btn.textContent='복사됨'}
 catch{const r=document.createRange();r.selectNodeContents(code);getSelection().removeAllRanges();getSelection().addRange(r);btn.textContent='직접 복사하세요'}
 setTimeout(()=>btn.textContent='코드 복사',1800)
})

const packagesByHash=new Map([
  ['3d5454d4926db9cda17697654f488f75fe92303bd7b5b5896b67feb28f88747c','Naranhi-Unified-Mac.zip'],
  ['1d9edcea13d24fbbee55d18218451e64bd0a83928d1439935fd15c1c2df76265','Naranhi-Unified-Windows-x64.zip'],
  ['3dcd591755012e106b11bedb662cf0abc67a41e81108ae31ed6ec93b683a8b7e','NaranhiUnified.exe'],
])
const picker=document.querySelector('#package'),result=document.querySelector('#comparison')
let checkId=0
picker.onchange=async()=>{
 const id=++checkId,file=picker.files[0]
 result.textContent=''
 result.style.color=''
 if(!file)return
 if(file.size>32*1024*1024){result.style.color='#aa3128';result.textContent='배포 파일보다 큽니다. 실행하지 마세요.';return}
 result.textContent='확인 중…'
 try{
  const digest=await crypto.subtle.digest('SHA-256',await file.arrayBuffer())
  if(id!==checkId)return
  const hex=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('')
  const name=packagesByHash.get(hex)
  result.style.color=name?'#12685b':'#aa3128'
  result.textContent=name?name+' · 2.0.0 배포본과 일치합니다.':'2.0.0 배포본과 다릅니다. 실행하지 말고 공식 페이지에서 다시 받으세요.'
 }catch{if(id===checkId)result.textContent='확인할 수 없습니다. 아래 SHA-256 확인 방법을 이용하세요.'}
}
