import test from 'node:test'
import assert from 'node:assert/strict'
import {layout} from '../src/layout.ts'

const line=(text,x,y,width,extra={})=>({
  text,x,y,width,height:9,size:10,color:'#000',bold:false,italic:false,...extra
})
function page(lines){
  return {width:600,height:760,lines,text:lines.map(l=>l.text).join('\n')}
}

test('A detached accent and a citation tail share the last baseline of a reflowed paragraph',()=>{
  const p=page([
    line('The first sentence continues on the next line',308,100,233),
    line('and ends with a reference to earlier work',308,111.5,234),
    line('by Fernandez and Jones',308,123,132),
    line('´',344,123,2,{height:1.7}),
    line(', 2015) on small datasets.',441,123,100),
    line('Next section',308,150,82,{bold:true})
  ])
  const boxes=layout(p,'첫 문장은\n다음 줄에 이르러\nFernández와 Jones\n´\n, 2015)의 연구로 끝난다.\n다음 절')
  assert.equal(boxes.length,2)
  assert.equal(boxes[0].rows.length,3)
  assert.equal(boxes[0].leading,11.5)
  assert.deepEqual(boxes[0].rows.at(-1).runs,p.lines.slice(2,5))
  assert.equal(boxes[0].rows.at(-1).cells,3)
  assert.match(boxes[0].translation,/2015\).*끝난다\.$/)
  assert.equal(boxes[1].translation,'다음 절')
})

test('An overprinted mark can create a false tab before a year but cannot pull in the next column',()=>{
  const p=page([
    line('In the work of Muller',45,90,155),
    line('¨',181,90.5,3,{height:1}),
    line('(2018)',204,90,26),
    line('Right column',312,90,88)
  ])
  p.text='In the work of Muller\n¨\t(2018)\tRight column'
  const boxes=layout(p,'Müller의 연구\n¨\t(2018)\t오른쪽 단')
  assert.deepEqual(boxes.map(b=>b.x),[45,312])
  assert.equal(boxes[0].rows[0].tab,false)
  assert.match(boxes[0].translation,/2018/)
  assert.equal(boxes[1].translation,'오른쪽 단')
})

test('An inline fraction keeps its lowered denominator and following prose on one baseline',()=>{
  const p=page([
    line('The text continues with a scale factor',108,100,396),
    line('of √1',108,111,21,{height:14}),
    line('dk',127,119,7,{height:6,size:7,italic:true}),
    line('. Another sentence uses the rest of the line.',137,113,367),
    line('Discussion',108,140,74,{bold:true})
  ])
  const boxes=layout(p,'문장은 계속된다\n배율 √1\ndk\n. 다음 문장이 이어진다.\n논의')
  assert.deepEqual(boxes.map(b=>b.rows.length),[2,1])
  assert.equal(boxes[0].rows[1].width,396)
  assert.match(boxes[0].translation,/dk.*이어진다\.$/)
  assert.equal(boxes[1].translation,'논의')
})

test('Clipped content, separate symbols and actual table cells stay separate',()=>{
  const p=page([
    line('Column text',40,80,100),
    line('´',62,80,2,{height:1.7,clipped:true}),
    line('Independent annotation',40,100,100),
    line('¨',72,111,3,{height:1.3}),
    line('Topic',40,160,30),
    line('Score',73,160,28)
  ])
  p.text=p.text.replace('Topic\nScore','Topic\tScore')
  const boxes=layout(p,'본문\n´\n설명\n¨\n주제\t점수')
  assert.deepEqual(boxes.map(b=>b.translation),['본문','설명','¨','주제','점수'])
})

test('A subscript below a parenthesized label stays in its cell with the closing bracket',()=>{
  const p=page([
    line('Dataset',312,86,35,{size:8.6,height:7.7}),
    line('( code',350,85.8,26,{size:7.1,height:7}),
    line('∈[a-z ]*',353,91.4,26,{size:5.7,height:4.2}),
    line(')',380,86.8,1.8,{size:7.1,height:6}),
    line('1',421,86,2.4,{size:8.6,height:5.8}),
    line('12008',439,86,30,{size:8.6,height:6})
  ])
  p.text='Dataset ( code\n∈[a-z ]*\n)\t1\t12008'
  const boxes=layout(p,'데이터셋 ( 코드\n∈[a-z ]*\n)\t1\t12008')
  assert.deepEqual(boxes.map(b=>b.translation),['데이터셋 ( 코드 ∈[a-z ]* )','1','12008'])
  assert.deepEqual(boxes.map(b=>b.x),[312,421,439])
  assert.equal(boxes[0].rows[0].tab,true)
  assert.equal(boxes[0].rows[0].cells,3)
})

test('A wide caption with an overprinted accent cannot absorb the narrower column below',()=>{
  const p=page([
    line('Results from Fernandez',55,200,270,{size:9}),
    line('´',200,200,2,{height:1.5,size:9}),
    line('(2015) across all groups.',328,200,156,{size:9}),
    line('The model converged after several iterations',55,214,233),
    line('on all datasets.',55,226,98),
    line('The next column compares the scores.',307,214,231)
  ])
  const boxes=layout(p,p.text)
  assert.deepEqual(boxes.map(b=>b.rows.length),[1,2,1])
  assert.ok(boxes[1].x+boxes[1].width<boxes[2].x)
})

test('Overlapping upper and lower index runs stay attached to surrounding prose',()=>{
  const p=page([
    line('The score is the sum Σ',108,214,260,{size:9}),
    line('n',369,212,3,{size:6,height:4}),
    line('i',369,219,2,{size:6,height:4}),
    line('=1 to estimate the variance.',372,214,130,{size:9})
  ])
  p.text='The score is the sum Σn\ni=1 to estimate the variance.'
  const boxes=layout(p,'점수는 합 Σn\ni=1로 분산을 추정한다.')
  assert.equal(boxes.length,1)
  assert.deepEqual(boxes[0].rows[0].runs,p.lines)
  assert.equal(boxes[0].rows[0].cells,2)
})

test('Consecutive superscript and subscript pairs in prose retain the paragraph type size',()=>{
  const upper={size:7,height:5},lower={size:7,height:4}
  const p=page([
    line('The weight matrices W',45,102,161),
    line('Q',206,100,5,upper),
    line('i',205,107,3,lower),
    line('∈ R',212,102,12),
    line('model',225,103,16,{size:5,height:4}),
    line('W',242,102,10),
    line('K',253,100,5,upper),
    line('j',252,107,3,lower),
    line('are learned together.',258,102,96)
  ])
  p.text='The weight matrices WQ\ni ∈ Rmodel WK\nj are learned together.'
  const boxes=layout(p,'가중치 행렬 WQ\ni ∈ Rmodel WK\nj를 함께 학습한다.')
  assert.equal(boxes.length,1)
  assert.equal(boxes[0].size,10)
  assert.deepEqual(boxes[0].rows[0].runs,p.lines)
  assert.equal(boxes[0].translation,'가중치 행렬 WQ i ∈ Rmodel WK j를 함께 학습한다.')
})

test('A detached period and footnote do not interrupt a sentence on the same baseline',()=>{
  const p=page([
    line('We calculated the index x',40,102,120),
    line('i',160,106,2,{size:7,height:4}),
    line('.',164,108,1,{height:1}),
    line('1',167,100,3,{size:7,height:5}),
    line('The next estimate follows.',176,102,144)
  ])
  p.text='We calculated the index xi\n.\n1 The next estimate follows.'
  const boxes=layout(p,p.text)
  assert.equal(boxes.length,1)
  assert.deepEqual(boxes[0].rows[0].runs,p.lines)
})

test('A small fraction flanked by prose keeps both entries without consuming the next heading',()=>{
  const p=page([
    line('The vector has length n =',40,102,160),
    line('p+1',208,100,17,{size:8,height:6}),
    line('2',214,108,4,{size:8,height:5}),
    line('and contains the values.',226,101,202),
    line('Discussion',40,125,74,{bold:true})
  ])
  const boxes=layout(p,'벡터 길이 n =\np+1\n2\n이고 값을 포함한다.\n논의')
  assert.deepEqual(boxes.map(b=>b.translation),['벡터 길이 n = p+1 2 이고 값을 포함한다.','논의'])
  assert.equal(boxes[0].rows[0].cells,4)
})

test('A standalone expression with stacked indices remains independent of prose',()=>{
  const p=page([
    line('R',220,102,8,{italic:true}),line('T',228,100,5,{size:7,height:5}),
    line('i',228,107,3,{size:7,height:5}),line(' = X + Z',233,102,52,{italic:true}),
    line('The next paragraph begins here.',40,130,250)
  ])
  p.text='RT\ni = X + Z\nThe next paragraph begins here.'
  assert.deepEqual(layout(p,p.text).map(b=>b.rows[0].cells),[1,1,1])
})
