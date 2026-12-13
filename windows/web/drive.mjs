const $=id=>document.getElementById(id)

export function setupDrive({drive,api,prepare,busy,privacy}){
 const modal=$('help')
 let switching=false
 $('drivePath').textContent=drive.path
 $('driveLabel').textContent=!drive.available?'보관함 연결 필요':drive.local?'이 PC':'내 드라이브'
 $('storageName').textContent=drive.available?(drive.local?'이 PC':'선택한 폴더'):'연결 필요'
 $('returnLocal').hidden=drive.local
 $('retryDrive').hidden=drive.available
 function message(text,error=false){
  $('driveStatus').textContent=text
  $('driveStatus').classList.toggle('error',error)
 }
 function lock(value){
  switching=value
  busy(value)
  for(const id of ['chooseDrive','returnLocal','retryDrive','private'])$(id).disabled=value
  $('closeSettings').disabled=$('aiTab').disabled=value||!drive.available
 }
 modal.oncancel=e=>{if(switching||!drive.available)e.preventDefault()}
 if(!drive.available){
  lock(false)
  $('connect').click()
  message('기존 드라이브를 연결하고 다시 시도하거나 이 PC에 남아 있는 보관함을 여세요.',true)
 }
 $('retryDrive').onclick=()=>location.reload()
 $('private').onchange=async e=>{
  const enabled=e.target.checked
  lock(true)
  try{
   await privacy(enabled)
   message(enabled?'개인정보 보호 모드를 켰습니다.':'보호 모드를 껐습니다. 열려 있는 문서는 계속 버튼을 눌러 번역하세요.')
  }catch(err){e.target.checked=!enabled;message(err.message,true)}
  finally{lock(false)}
 }
 async function change(local){
  lock(true)
  try{
   let destination
   if(local){
    if(!confirm('이 PC에 남아 있는 보관함을 열까요? 현재 드라이브의 자료는 그대로 남고 두 보관함은 합쳐지지 않습니다.'))return
   }else{
    message('폴더 선택 창에서 드라이브의 개인 폴더를 선택하세요.')
    const result=await api('drive','','choose')
    if(result.status===204){message('');return}
    destination=await result.json()
    const question=destination.existing?'이 위치의 기존 보관함을 열까요? 두 보관함은 합쳐지지 않습니다.':'현재 보관함을 아래 위치에 복사하고 앞으로 여기에 저장할까요?'
    if(!confirm(question+'\n\n'+destination.path+'\n\n기존 자료는 그대로 남습니다.')){message('');return}
   }
   await prepare()
   message(local||destination.existing?'보관함을 여는 중입니다.':'보관함을 복사하고 있습니다. 이 창을 열어 두세요.')
   await api('drive','',local?'local':'use',undefined,undefined,destination?.selection)
   lock(false)
   location.reload()
  }catch(err){message(err.message,true)}
  finally{lock(false)}
 }
 $('chooseDrive').onclick=()=>change(false)
 $('returnLocal').onclick=()=>change(true)
}
