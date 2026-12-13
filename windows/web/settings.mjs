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

export function setupConnections({api,privateMode}){
 const dialog=$('help')
 const panels=Object.entries(providers).map(([model,info])=>{
  const card=$('providerCard').content.firstElementChild.cloneNode(true)
  const find=selector=>card.querySelector(selector)
  const install=find('[data-action=install]'),login=find('[data-action=login]'),check=find('[data-action=check]')
  const details=find('details')
  find('h3').textContent=info.name
  find('small').textContent=info.tool
  card.setAttribute('aria-label',info.name)
  details.querySelector('p').textContent=info.manual
  details.querySelector('code').textContent=info.commands
  $('providers').append(card)
  let request,timer,method='',lastAction=''
  function paint(state,installer=''){
   method=installer
   const hints={
    private:'개인정보 보호 모드를 해제하면 연결 상태를 확인할 수 있습니다.',
    checking:'공식 도구와 구독 계정의 연결을 확인하고 있습니다.',
    missing:method==='node'?'먼저 WinGet으로 Node.js LTS를 설치한 뒤 Codex CLI를 설치하세요.':method?info.install:'설치 도구를 찾지 못했습니다. 아래 터미널 안내를 확인하세요.',
    connected:'구독 계정으로 로그인되어 있습니다.',
    login:info.login,
    running:'열린 터미널에서 절차를 마치세요. 종료되면 연결 상태를 다시 확인합니다.',
    unavailable:'터미널을 열지 못했습니다. 아래 안내에 따라 직접 설정하세요.',
    unknown:'공식 도구가 응답하지 않았습니다. 터미널에서 설치 상태를 확인하세요.'
   }
   card.dataset.state=state
   find('.badge').textContent=badges[state]
   find('.toolHint').textContent=lastAction&&lastAction!=='check'&&state==='missing'&&lastAction===(method==='node'?'install-node':'install')
    ?'설치를 확인하지 못했습니다. 설치가 끝나면 나란히를 다시 열어 주세요.':hints[state]
   install.textContent=state==='missing'&&!method?'설치 안내':method==='node'?'Node.js 설치':'설치'
   install.disabled=state!=='missing'
   login.disabled=state!=='login'
   check.disabled=['private','checking','running'].includes(state)
   for(const b of [install,login,check])b.classList.toggle('strong',b===(state==='missing'?install:state==='login'?login:null))
   details.hidden=state==='private'
   if(state==='unavailable')details.open=true
  }
  function close(){
   request?.abort()
   clearTimeout(timer)
   details.open=false
   lastAction=''
  }
  async function run(action,follow=false){
   if(!dialog.open||privateMode()){paint('private');return}
   if(!follow)lastAction=action
   if(action==='install'&&!method){
    details.open=true
    details.scrollIntoView({block:'nearest'})
    return
   }
   if(action==='install'&&method==='node')action='install-node'
   if(!follow)paint('checking')
   const {signal}=request=new AbortController()
   try{
    const r=await api('tools','',action,signal,model)
    const {state,installer}=await r.json()
    if(signal.aborted||!dialog.open||privateMode())return
    if(state==='running'){
     if(!follow)lastAction=action
     timer=setTimeout(()=>run('check',true),1800)
    }
    paint(state,installer)
   }catch{
    if(!signal.aborted&&dialog.open)paint('unknown')
   }
  }
  for(const b of [install,login,check])b.onclick=()=>run(b.dataset.action)
  return {open:()=>{close();run('check')},close}
 })
 function selectAI(active){
  $('drivePanel').hidden=active
  $('aiPanel').hidden=!active
  $('driveTab').setAttribute('aria-pressed',String(!active))
  $('aiTab').setAttribute('aria-pressed',String(active))
  $('toolLock').hidden=!privateMode()
  for(const panel of panels)active?panel.open():panel.close()
 }
 $('connect').onclick=()=>{dialog.showModal();selectAI(false)}
 $('aiTab').onclick=()=>selectAI(true)
 $('driveTab').onclick=$('toolPrivacy').onclick=()=>selectAI(false)
 dialog.onclose=()=>panels.forEach(panel=>panel.close())
}
