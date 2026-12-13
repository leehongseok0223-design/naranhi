import test from 'node:test'
import assert from 'node:assert/strict'
import {soleConnection,setupConnections} from './web/settings.mjs'

test('only one verified connection is eligible for selection',()=>{
 for(const off of ['missing','login']){
  assert.equal(soleConnection({codex:'connected',claude:off}),'codex')
  assert.equal(soleConnection({codex:off,claude:'connected'}),'claude')
 }
 for(const state of ['connected','private','unknown','checking','running','unavailable',undefined]){
  assert.equal(soleConnection({codex:'connected',claude:state}),null)
  assert.equal(soleConnection({codex:state,claude:'connected'}),null)
 }
})

function fixture(t,send){
 function element(){
  const children=new Map()
  function get(key){
   if(!children.has(key))children.set(key,element())
   return children.get(key)
  }
  return {dataset:{},classList:{toggle(){}},setAttribute(){},append(){},querySelector:get}
 }
 const ui=element(),cards=[]
 ui.querySelector('providers').append=card=>cards.push(card)
 ui.querySelector('providerCard').content={firstElementChild:{cloneNode:element}}
 ui.querySelector('model').value='codex'
 globalThis.document={getElementById:ui.querySelector,addEventListener(){}}
 globalThis.window={addEventListener(){}}
 t.after(()=>{delete globalThis.document;delete globalThis.window})
 let locked=false
 const choices=[],pending={codex:[],claude:[]}
 const connections=setupConnections({
  available:true,privateMode:()=>locked,
  choose(model){choices.push(model)},
  api(route,key,action,signal,model){
   assert.equal(route,'tools')
   if(send)return send(model,action)
   assert.equal(action,'check')
   return new Promise(resolve=>pending[model].push({signal,reply:state=>resolve({json:async()=>({state})})}))
  }
 })
 return {choices,pending,refresh:connections.refresh,ui,cards,
  lock(){locked=true;connections.privacyChanged()},
  state:()=>ui.querySelector('modelState').dataset.state,
  async reply(model,state){
   pending[model].shift().reply(state)
   await new Promise(resolve=>setImmediate(resolve))
  }}
}

test('an old signed-out status cannot select the faster provider after refocus',async t=>{
 const f=fixture(t)
 f.refresh()
 await f.reply('codex','login')
 await f.reply('claude','login')
 f.refresh()
 await f.reply('claude','connected')
 assert.deepEqual(f.choices,[])
 await f.reply('codex','connected')
 assert.deepEqual(f.choices,[])
 assert.equal(f.state(),'connected')
})

test('overlapping returns queue one fresh check and ignore late results',async t=>{
 const f=fixture(t)
 f.refresh();f.refresh();f.refresh()
 assert.equal(f.pending.codex.length,1)
 await f.reply('codex','login')
 await f.reply('claude','login')
 assert.equal(f.pending.codex.length,1)
 await f.reply('codex','missing')
 await f.reply('claude','connected')
 assert.deepEqual(f.choices,['claude'])
 assert.equal(f.pending.codex.length,0)
})

test('privacy cancels discovery and prevents delayed status from being applied',async t=>{
 const f=fixture(t)
 f.refresh();f.lock()
 assert(f.pending.codex[0].signal.aborted)
 await f.reply('codex','connected')
 await f.reply('claude','missing')
 f.refresh()
 assert.equal(f.state(),'private')
 assert.equal(f.pending.codex.length,0)
 assert.deepEqual(f.choices,[])
})

test('install and login require separate clicks for the selected provider',async t=>{
 const actions=[],state={codex:'missing',claude:'missing'}
 let first=true
 const f=fixture(t,async(model,action)=>{
  if(action!=='check')actions.push([model,action])
  if(action==='install'){
   if(first){first=false;return {json:async()=>({state:'unavailable'})}}
   state[model]='login'
  }
  if(action==='login')state[model]='connected'
  return {json:async()=>({state:state[model],installer:model==='codex'?'winget':'store'})}
 })
 const settle=()=>new Promise(resolve=>setImmediate(resolve))
 f.refresh();await settle()
 const [codex,claude]=f.cards
 const install=claude.querySelector('[data-action=install]')
 const login=claude.querySelector('[data-action=login]')
 install.dataset.action='install'
 login.dataset.action='login'
 assert.equal(install.textContent,'설치하기')
 assert.equal(install.hidden,false)
 assert.match(claude.querySelector('.toolHint').textContent,/Microsoft Store/)
 await install.onclick()
 f.ui.querySelector('help').open=true
 f.ui.querySelector('aiPanel').hidden=true
 await install.onclick()
 assert.deepEqual(actions,[])
 f.ui.querySelector('aiPanel').hidden=false
 await install.onclick()
 assert.equal(install.hidden,false)
 assert.equal(install.textContent,'다시 설치하기')
 await Promise.all([install.onclick(),install.onclick()])
 assert.equal(install.hidden,true)
 assert.equal(login.hidden,false)
 assert.equal(codex.dataset.state,'missing')
 assert.equal(claude.dataset.state,'login')
 await login.onclick()
 assert.equal(claude.dataset.state,'connected')
 f.lock()
 await install.onclick()
 assert.equal(install.hidden,true)
 assert.deepEqual(actions,[['claude','install'],['claude','install'],['claude','login']])
})

test('while the console is running, polling only checks status',async t=>{
 const calls=[]
 let next
 t.mock.method(globalThis,'setTimeout',(cb,ms)=>{assert.equal(ms,1800);next=cb})
 const f=fixture(t,async(model,action)=>{
  if(model==='codex')calls.push(action)
  return {json:async()=>({state:model!=='codex'||calls.length===1?'missing':calls.length===2?'running':'login',installer:'winget'})}
 })
 f.refresh()
 await new Promise(resolve=>setImmediate(resolve))
 f.ui.querySelector('help').open=true
 const install=f.cards[0].querySelector('[data-action=install]')
 install.dataset.action='install'
 await install.onclick()
 assert.equal(f.state(),'running')
 assert.equal(install.hidden,true)
 await next()
 assert.equal(f.state(),'login')
 assert.deepEqual(calls,['check','install','check'])
})
