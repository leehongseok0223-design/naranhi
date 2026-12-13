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

function fixture(t){
 function element(){
  const children=new Map()
  function get(key){
   if(!children.has(key))children.set(key,element())
   return children.get(key)
  }
  return {dataset:{},classList:{toggle(){}},setAttribute(){},append(){},querySelector:get}
 }
 const ui=element()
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
   assert.equal(action,'check')
   return new Promise(resolve=>pending[model].push({signal,reply:state=>resolve({json:async()=>({state})})}))
  }
 })
 return {choices,pending,refresh:connections.refresh,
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
