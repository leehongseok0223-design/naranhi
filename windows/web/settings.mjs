const $=id=>document.getElementById(id)
const providers={
 codex:{name:'ChatGPT',tool:'Codex CLI'},
 claude:{name:'Claude',tool:'Claude Code'}
}
const badges={private:'보호 모드',checking:'확인 중',missing:'설치 필요',login:'로그인 필요',connected:'연결됨',running:'터미널 진행 중',unavailable:'실행 실패',unknown:'확인 실패'}

// A preference or an open paper always takes precedence over discovery.
// An unavailable or inconclusive status is not permission to switch accounts.
export function soleConnection(states){
 const inactive=value=>value==='missing'||value==='login'
 if(states.codex==='connected'&&inactive(states.claude))return 'codex'
 if(states.claude==='connected'&&inactive(states.codex))return 'claude'
 return null
}

export function setupConnections({api,privateMode,available,choose}){
 const dialog=$('help'),states={},badge=$('modelState')
 const panels=Object.entries(providers).map(([model,info])=>{
  const card=$('providerCard').content.firstElementChild.cloneNode(true)
  const find=selector=>card.querySelector(selector)
  const install=find('[data-action=install]'),login=find('[data-action=login]'),check=find('[data-action=check]'),use=find('[data-action=use]')
  find('h3').textContent=info.name
  find('small').textContent=info.tool
  card.setAttribute('aria-label',info.name)
  $('providers').append(card)
  let request,timer,lastAction='',pendingCheck=false
  function selection(){
   const active=$('model').value===model
   const state=card.dataset.state||'checking'
   use.hidden=state!=='connected'
   use.disabled=active||!states[model]
   use.textContent=active?'사용 중':'사용하기'
   use.classList.toggle('strong',!active)
   if(!active)return
   $('startSetup').hidden=!['missing','login','unknown','unavailable'].includes(state)
   $('setupHint').textContent=state==='login'?info.name+' 로그인이 필요합니다.':'자동 번역에 '+info.name+' 계정을 사용할 수 있습니다.'
   badge.dataset.state=state
   badge.textContent=badges[state]
   badge.title=info.name+' · '+badges[state]+' · 구독 AI 연결 설정 열기'
  }
  function paint(state,installer=''){
   states[model]=state
   const hints={
    private:'개인정보 보호 모드를 해제하면 연결 상태를 확인할 수 있습니다.',
    checking:'공식 도구와 구독 계정의 연결을 확인하고 있습니다.',
    missing:installer==='store'?'Microsoft Store에서 앱 설치 관리자를 설치하면 '+info.tool+' 설치가 이어집니다.':
     installer?'설치하기를 누르면 터미널에서 '+info.tool+' 설치가 시작됩니다.':
     'Microsoft Store에서 앱 설치 관리자를 설치한 뒤 연결 확인을 눌러 주세요.',
    connected:info.name+' 계정으로 로그인했습니다.',
    login:(lastAction==='install'?'설치가 끝났습니다. ':'')+'브라우저에서 '+info.name+' 구독 계정으로 로그인하세요.',
    running:lastAction==='login'?'브라우저에서 로그인을 마치면 연결을 자동으로 확인합니다.':'터미널에서 설치를 진행하세요. 설치가 끝나면 자동으로 확인합니다.',
    unavailable:'터미널을 열지 못했습니다. Windows 앱 실행 권한을 확인한 뒤 다시 시도하세요.',
    unknown:'로그인 상태를 확인할 수 없습니다. 공식 도구를 업데이트한 뒤 연결 확인을 눌러 주세요.'
   }
   const retry=state==='missing'&&lastAction==='install'
   const canInstall=state==='missing'&&!!installer||state==='unavailable'&&lastAction==='install'
   const canLogin=state==='login'||state==='unavailable'&&lastAction==='login'
   card.dataset.state=state
   find('.badge').textContent=badges[state]
   find('.toolHint').textContent=retry&&installer?'설치가 완료되지 않았습니다. Windows 설치 창과 인터넷 연결을 확인하세요.':hints[state]
   install.textContent=retry||state==='unavailable'?'다시 설치하기':'설치하기'
   install.hidden=install.disabled=!canInstall
   login.hidden=login.disabled=!canLogin
   check.disabled=['private','checking','running'].includes(state)
   check.textContent=state==='running'?(lastAction==='login'?'로그인 진행 중':'설치 진행 중'):'연결 확인'
   check.hidden=state==='private'
   selection()
  }
  function reset(){
   request?.abort()
   request=null
   pendingCheck=false
   clearTimeout(timer)
   lastAction=''
   paint('private')
  }
  async function run(action='check',follow=false){
   if(privateMode()||!available)return
   if(action!=='check'&&(!dialog.open||$('aiPanel').hidden))return
   if(request){
    if(action==='check')pendingCheck=true
    return
   }
   if(!follow)lastAction=action
   clearTimeout(timer)
   if(!follow||!card.dataset.state||card.dataset.state==='private')paint('checking')
   else install.disabled=login.disabled=check.disabled=use.disabled=true
   const current=request=new AbortController()
   const {signal}=current
   try{
    const r=await api('tools','',action,signal,model)
    const {state,installer}=await r.json()
    if(signal.aborted||privateMode())return
    if(state==='running'){
     if(!follow)lastAction=action
     timer=setTimeout(()=>run('check',true),1800)
    }
    // The user may have logged in while this process was still returning a
    // previous result. Discard it and use the pending check for selection.
    if(pendingCheck)return
    paint(state,installer)
    const only=soleConnection(states)
    if(only&&choose(only,true))selectionChanged()
   }catch{
    if(!signal.aborted&&!privateMode())paint('unknown')
   }finally{
    if(request===current){
     request=null
     if(pendingCheck){
      pendingCheck=false
      run('check',true)
     }
    }
   }
  }
  for(const b of [install,login,check])b.onclick=()=>run(b.dataset.action)
  use.onclick=()=>{
   if(privateMode()||states[model]!=='connected')return
   choose(model,false)
   selectionChanged()
   dialog.close()
  }
  return {model,run,reset,selection}
 })
 function selectionChanged(){for(const panel of panels)panel.selection()}
 let lastRefresh=0,focusTimer
 function refresh(){
  if(!available||privateMode())return
  lastRefresh=Date.now()
  // A stale result from the previous round cannot select a service. Keep
  // the last label visible while receiving both fresh results.
  for(const panel of panels)delete states[panel.model]
  for(const panel of panels)panel.run('check',true)
 }
 function privacyChanged(){
  clearTimeout(focusTimer)
  if(privateMode()){
   for(const panel of panels)panel.reset()
  }else refresh()
  $('toolLock').hidden=!privateMode()
 }
 function onReturn(){
  if(document.hidden||privateMode()||!available)return
  clearTimeout(focusTimer)
  focusTimer=setTimeout(refresh,220)
 }
 window.addEventListener('focus',onReturn)
 document.addEventListener('visibilitychange',onReturn)
 function selectAI(active){
  $('drivePanel').hidden=active
  $('aiPanel').hidden=!active
  $('driveTab').setAttribute('aria-pressed',String(!active))
  $('aiTab').setAttribute('aria-pressed',String(active))
  if(active&&Date.now()-lastRefresh>1200)refresh()
 }
 $('connect').onclick=badge.onclick=$('startSetup').onclick=()=>{selectAI(available);dialog.showModal()}
 $('storage').onclick=()=>{selectAI(false);dialog.showModal()}
 $('aiTab').onclick=()=>selectAI(true)
 $('driveTab').onclick=$('toolPrivacy').onclick=()=>selectAI(false)
 return {selectionChanged,privacyChanged,refresh}
}
