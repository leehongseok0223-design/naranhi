import test from 'node:test'
import assert from 'node:assert/strict'
import {edgeDelta,WheelPaging} from '../src/wheel.ts'

test('a small gap before the edge does not consume a whole wheel notch',()=>{
  assert.equal(edgeDelta(100,8),92)
  assert.equal(edgeDelta(-64,12),-52)
  assert.equal(edgeDelta(60,42),0)
  assert.equal(edgeDelta(12,8),0)
  assert.equal(edgeDelta(1500,6),0)
  assert.equal(edgeDelta(-1500,.5),-1500)
})

test('steady wheel ticks can repeat without waiting for a gap',()=>{
  for (const step of [100,-100]) {
    const wheel=new WheelPaging()
    const times=[0,60,120,180,240,300,360,420,480,540,600]
    assert.deepEqual(times.filter(t=>wheel.shouldTurn(step,true,t)),[0,300,600])
  }
})

test('a trackpad flick and its fading tail turn only once, with immediate reverse',()=>{
  const wheel=new WheelPaging()
  const steps=[20,67,89,80,76,65,53,42,35,28,20,12,8,5,4,3,2,2,1,1,1]
  assert.deepEqual(steps.filter((dy,i)=>wheel.shouldTurn(dy,true,i*40)),[20])
  assert.equal(wheel.shouldTurn(-18,true,820),true)
})

test('brief reverse noise cannot reactivate the same flick, but a new gesture can',()=>{
  const wheel=new WheelPaging()
  assert.equal(wheel.shouldTurn(32,true,0),true)
  assert.equal(wheel.shouldTurn(-1,true,10),false)
  assert.equal(wheel.shouldTurn(32,true,20),false)
  assert.equal(wheel.shouldTurn(16,true,200),true)
})

test('only consecutive deltas at an available edge accumulate',()=>{
  const wheel=new WheelPaging()
  assert.equal(wheel.shouldTurn(12,true,0),false)
  assert.equal(wheel.shouldTurn(80,false,25),false)
  assert.equal(wheel.shouldTurn(8,true,50),false)
  assert.equal(wheel.shouldTurn(9,true,350),false)
  assert.equal(wheel.shouldTurn(-9,true,375),false)
  assert.equal(wheel.shouldTurn(-7,true,390),true)
})

test('tiny trackpad burst followed by a slow paint does not skip a fitted page',()=>{
  const wheel=new WheelPaging()
  const burst=Array.from({length:20},(_,i)=>wheel.shouldTurn(1,true,i))
  assert.equal(burst.filter(Boolean).length,1)
  assert.equal(wheel.shouldTurn(40,true,220),false)
  assert.equal(wheel.shouldTurn(12,true,240),false)
  assert.equal(wheel.shouldTurn(5,true,260),false)
  assert.equal(wheel.shouldTurn(-100,true,280),true)
})
