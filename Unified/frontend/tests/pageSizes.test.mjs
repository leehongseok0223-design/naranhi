import test from 'node:test'
import assert from 'node:assert/strict'
import {PageSizes,pageGap} from '../src/pageSizes.ts'

test('continuous sheets reserve their own height with a gap only between pages',()=>{
  const sizes=new PageSizes(3,850)
  assert.equal(sizes.start(1),0)
  assert.equal(sizes.start(2),850+pageGap)
  assert.equal(sizes.start(4),3*850+2*pageGap)
  assert.equal(sizes.pageAt(-8),1)
  assert.equal(sizes.pageAt(850+pageGap-.25),1)
  assert.equal(sizes.pageAt(850+pageGap),2)
  assert.equal(sizes.pageAt(sizes.start(4)+20),3)
})

test('measuring an earlier translation preserves the page-relative scroll coordinate',()=>{
  const sizes=new PageSizes(450,700)
  const offset=123.5
  const before=sizes.start(201)+offset
  sizes.measure(200,3200)
  assert.equal(sizes.start(201)+offset,before+2500)
  assert.equal(sizes.pageAt(before+2500),201)
  sizes.measure(202,1300)
  assert.equal(sizes.start(201)+offset,before+2500)
  sizes.measure(200,0)
  assert.equal(sizes.span(200),3200+pageGap)
  sizes.measure(200,700)
  assert.equal(sizes.start(201)+offset,before)
  assert.equal(sizes.start(451),450*700+449*pageGap+600)
})
