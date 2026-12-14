import test from 'node:test'
import assert from 'node:assert/strict'
import {conflictingLines,uniqueLinks} from '../src/fit.ts'
import {pdfPoint,pdfRect,rotatedSheet} from '../src/rotation.ts'
import {layout} from '../src/layout.ts'

test('Screen selections map to the same PDF coordinates at all four orientations',()=>{
  const frame={left:50,top:15,width:180,height:240}
  for(const [i,[x,y]] of [[.25,.5],[.5,.25],[.75,.5],[.5,.75]].entries()){
    assert.deepEqual(pdfPoint(i*90,x,y),{x:.25,y:.5})
    assert.equal(rotatedSheet(i*90,400,800).aspectRatio,i%2?'800/400':'400/800')
  }
  assert.deepEqual(pdfRect(90,frame,{left:95,right:140,top:75,bottom:135}),
    {left:.25,right:.5,top:.5,bottom:.75})
})

test('Ignore whitespace and adjacent lines but catch collisions or ink off the sheet',()=>{
  const a={id:0,left:10,right:120,top:15,bottom:25}
  assert.equal(conflictingLines([a,{...a,id:1,left:130,right:240}],300,150),false)
  assert.equal(conflictingLines([a,{...a,id:1,top:23,bottom:33}],300,150),false)
  assert.equal(conflictingLines([a,{...a,id:1,top:16,bottom:26}],300,150),true)
  assert.equal(conflictingLines([a],100,150),true)
  assert.equal(conflictingLines([a,{...a,id:1,left:117,right:121,top:20,bottom:30}],300,150),true)
  assert.equal(conflictingLines([a,{...a,id:1,left:119.6,right:123}],300,150),false)
  assert.equal(conflictingLines([{...a,left:-.61}],300,150),true)
})

test('A DOI printed twice is painted once at the same coordinates only',()=>{
  const entry=(text,y)=>({text,translation:text,x:15,y,width:155,size:10,rows:[{text,x:15,y,width:125,size:10}]})
  const a=entry('https://doi.org/10.1234/title',120),b=entry('DOI: 10.1234/title',119)
  const c=entry(b.text,142)
  assert.deepEqual(uniqueLinks([a,b,c]),[a,c])
  assert.equal(uniqueLinks([a,{...b,translation:'다른 문장'}]).length,2)
})

test('A drop capital anchors to the first line instead of the line below',()=>{
  const run=(text,x,width,height,size)=>({text,x,width,height,size,y:40,color:'#111',italic:false,bold:false})
  const p={width:600,height:800,text:'In the classroom',lines:[run('I',45,13,33,38),run('n the classroom',60,140,10,10)]}
  const [box]=layout(p,'교실에서')
  assert.equal(box.height,10)
  assert.equal(box.translation,'교실에서')
})

test('Dense tables respect the next column even when drawn hundreds of runs later',()=>{
  const col=x=>Array.from({length:410},(_,i)=>({x,y:i*12,text:String(i),width:50,height:10,size:10,color:'#111'}))
  const lines=[...col(40),...col(96)]
  const p={width:600,height:5000,lines,text:lines.map(l=>l.text).join('\n')}
  assert.ok(layout(p,p.text)[0].width<56)
})

test('Preserve a signature rule above a name without hiding ordinary underscores',()=>{
  const lines=['___________________','Chair_Name'].map((text,i)=>({text,size:12,width:132,x:60,
    y:120+4*i,height:i?10:.6,color:'#111'}))
  const p={width:600,height:800,lines,text:lines.map(l=>l.text).join('\n')}
  assert.deepEqual(layout(p,p.text).map(b=>b.rows[0].preserve),[true,false])
})
