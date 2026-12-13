const $=id=>document.getElementById(id)
const providers={
 codex:{
  name:'ChatGPT',tool:'Codex CLI',install:'npm으로 OpenAI의 Codex CLI를 설치합니다.',
  login:'브라우저에서 ChatGPT 구독 계정으로 로그인하세요.',
  manual:'Node.js LTS가 없으면 먼저 설치하세요. 아래 명령을 한 줄씩 실행하세요.',
  commands:'npm.cmd install -g @openai/codex\ncodex.cmd login'
 },
 claude:{
  name:'Claude',tool:'Claude Code',install:'WinGet으로 Anthropic의 Claude Code를 설치합니다.',
  login:'브라우저에서 Claude 구독 계정으로 로그인하세요.',
  manual:'WinGet이 없으면 Microsoft Store에서 앱 설치 관리자를 설치하세요. 설치 후 새 터미널에서 로그인하세요.',
  commands:'winget install --id Anthropic.ClaudeCode --exact --source winget\nclaude auth login --claudeai\nclaude auth status --json'
 }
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
  const details=find('details')
  find('h3').textContent=info.name
  find('small').textContent=info.tool
  card.setAttribute('aria-label',info.name)
  details.querySelector('p').textContent=info.manual
  details.querySelector('code').textContent=info.commands
  $('providers').append(card)
  let request,timer,method='',lastAction='',pendingCheck=false
  function selection(){
   const active=$('model').value===model
   const state=card.dataset.state||'checking'
   use.hidden=state!=='connected'
   use.disabled=active||!states[model]
   use.textContent=active?'사용 중':'사용하기'
   use.classList.toggle('strong',!active)
   if(!active)return
   badge.dataset.state=state
   badge.textContent=badges[state]
   badge.title=info.name+' · '+badges[state]+' · 구독 AI 연결 설정 열기'
  }
  function paint(state,installer=''){
   states[model]=state
   method=installer
   const hints={
    private:'개인정보 보호 모드를 해제하면 연결 상태를 확인할 수 있습니다.',
    checking:'공식 도구와 구독 계정의 연결을 확인하고 있습니다.',
    missing:method==='node'?'먼저 WinGet으로 Node.js LTS를 설치한 뒤 Codex CLI를 설치하세요.':method?info.install:'설치 도구를 찾지 못했습니다. 아래 터미널 안내를 확인하세요.',
    connected:'구독 계정으로 로그인되어 있습니다.',
    login:info.login,
    running:'열린 터미널에서 절차를 마치세요. 종료되면 연결 상태를 다시 확인합니다.',
    unavailable:'터미널을 열지 못했습니다. 아래 안내에 따라 직접 설정하세요.',
    unknown:'로그인 상태를 확인할 수 없습니다. 공식 도구를 업데이트한 뒤 연결 확인을 눌러 주세요.'
   }
   card.dataset.state=state
   find('.badge').textContent=badges[state]
   find('.toolHint').textContent=lastAction&&lastAction!=='check'&&state==='missing'&&lastAction===(method==='node'?'install-node':'install')
    ?'설치를 확인하지 못했습니다. 설치가 끝나면 연결 확인을 눌러 주세요.':hints[state]
   install.textContent=state==='missing'&&!method?'설치 안내':method==='node'?'Node.js 설치':'설치'
   install.hidden=login.hidden=state==='connected'
   install.disabled=state!=='missing'
   login.disabled=state!=='login'
   check.disabled=['private','checking','running'].includes(state)
   for(const b of [install,login,check])b.classList.toggle('strong',b===(state==='missing'?install:state==='login'?login:null))
   details.hidden=state==='private'
   if(state==='unavailable')details.open=true
   selection()
  }
  function reset(){
   request?.abort()
   request=null
   pendingCheck=false
   clearTimeout(timer)
   details.open=false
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
   if(action==='install'&&!method){
    details.open=true
    details.scrollIntoView({block:'nearest'})
    return
   }
   if(action==='install'&&method==='node')action='install-node'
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
  return {model,run,reset,selection,hide:()=>{details.open=false}}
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
 $('connect').onclick=badge.onclick=()=>{selectAI(available);dialog.showModal()}
 $('aiTab').onclick=()=>selectAI(true)
 $('driveTab').onclick=$('toolPrivacy').onclick=()=>selectAI(false)
 dialog.onclose=()=>panels.forEach(panel=>panel.hide())
 return {selectionChanged,privacyChanged,refresh}
}
