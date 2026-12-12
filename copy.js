document.querySelectorAll('.copycode').forEach(btn=>btn.onclick=async()=>{
 const code=btn.nextElementSibling;
 try{await navigator.clipboard.writeText(code.textContent);btn.textContent='복사됨'}
 catch{const r=document.createRange();r.selectNodeContents(code);getSelection().removeAllRanges();getSelection().addRange(r);btn.textContent='직접 복사하세요'}
 setTimeout(()=>btn.textContent='코드 복사',1800)
})

const packagesByHash=new Map([
  ['29453d7c4c9686fbf595bb13ef3bc8cd610a8fb9e52d536f71cbdac3fba5dd96','Naranhi-Mac.zip'],
  ['6e91501922a017e41aada9d5debbe974dc1d470b9fbc86cf4bb2cc0a6640b9e5','Naranhi-Windows-x64.zip'],
  ['f2856c6b27403a62a2c54e79b4f34682c9a211321c76d6c87206b4994c6dd370','Naranhi.exe'],
])
const picker=document.querySelector('#package'),result=document.querySelector('#comparison')
let checkId=0
picker.onchange=async()=>{
 const id=++checkId,file=picker.files[0]
 result.textContent=''
 if(!file)return
 if(file.size>32*1024*1024){result.textContent='배포 파일보다 큽니다. 실행하지 마세요.';return}
 result.textContent='확인 중…'
 try{
  const digest=await crypto.subtle.digest('SHA-256',await file.arrayBuffer())
  if(id!==checkId)return
  const hex=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('')
  const name=packagesByHash.get(hex)
  result.style.color=name?'#12685b':'#aa3128'
  result.textContent=name?name+' · 1.15 배포본과 일치합니다.':'1.15 배포본과 다릅니다. 실행하지 말고 공식 페이지에서 다시 받으세요.'
 }catch{if(id===checkId)result.textContent='확인할 수 없습니다. 아래 SHA-256 확인 방법을 이용하세요.'}
}
