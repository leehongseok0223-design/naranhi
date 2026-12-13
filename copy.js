document.querySelectorAll('.copycode').forEach(btn=>btn.onclick=async()=>{
 const code=btn.nextElementSibling;
 try{await navigator.clipboard.writeText(code.textContent);btn.textContent='복사됨'}
 catch{const r=document.createRange();r.selectNodeContents(code);getSelection().removeAllRanges();getSelection().addRange(r);btn.textContent='직접 복사하세요'}
 setTimeout(()=>btn.textContent='코드 복사',1800)
})
