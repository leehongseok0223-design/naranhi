import test from 'node:test'
import assert from 'node:assert/strict'
import {layout,equations,visibleText,keywordBreak,headingTag} from '../src/layout.ts'
import {readingDocument} from '../src/reading.ts'
import {readingTurn,uprightGeometry} from '../src/sideways.ts'

const line=(text,x,y,width,extra={})=>({text,x,y,width,size:10,color:'#000',height:10,italic:false,bold:false,...extra})

test('sideways tables allow long translations up to the next cell and keep axes intact',()=>{
  const lines=['Prompt','Sample answer','Question one','Question two'].map((s,i)=>
    line(s,50+Math.floor(i/2)*40,i%2?230:430,9,{height:i%2?120:30,vertical:true}))
  const source={width:400,height:500,lines,text:lines.map(l=>l.text).join('\n')}
  assert.equal(readingTurn(source),90)
  assert.equal(readingTurn({...source,lines:lines.slice(0,1)}),0)
  const view=uprightGeometry(source,90)
  const [first,next]=layout(view,'상세해서는 안 됩니다.\n대답\n질문 하나\n질문 둘')
  assert.ok(first.width>=100 && first.x+first.width<=next.x)
  assert.equal(first.rows[0].preserve,false)
  assert.equal(source.lines[0].vertical,true)
})

test('a translated sentence starting one row early moves to its own paragraph',()=>{
  const p=page([
    line('We asked the teachers for their views',40,60,230),
    line('on the proposed plan.',40,72,132),
    line('One example of a policy was found',40,88,222),
    line('at a European university.',40,100,175)
  ])
  const boxes=layout(p,'교사들에게 계획에 대한 의견을 물었다.\n대학의 학습 분석\n정책 사례는 유럽의 한 대학에서\n찾을 수 있었다.')
  assert.deepEqual(boxes.map(b=>b.translation),['교사들에게 계획에 대한 의견을 물었다.','대학의 학습 분석 정책 사례는 유럽의 한 대학에서 찾을 수 있었다.'])
})

test('inline numbered steps can wrap, but a separate list keeps its boundaries',()=>{
  const p=page([line('The steps are 1) plan, 2) design,',40,60,215),
    line('3) analyse and 4) assess.',40,72,184),
    line('1) First separate item',40,84,169),line('2) Second separate item',40,96,171)])
  assert.deepEqual(layout(p,'단계는 1) 계획, 2) 설계, 3) 역량\n분석, 4) 평가다.\n1) 첫째 항목\n2) 둘째 항목').map(b=>b.rows.length),[2,1,1])
})
function page(lines,originalRows=[]){
  return {lines,originalRows,text:lines.map(l=>l.text).join('\n'),width:600,height:760}
}

test('a split note does not push a numbered heading into the preceding column',()=>{
  assert.deepEqual(['3 정책 사례','3.1 연구 설계','3.1.2 자료 분석'].map(headingTag),['h2','h3','h4'])
  const p=page([
    line('The final result.',40,600,180),
    line('1',40,630,5,{size:7}),
    line('Notes about the survey',50,630,125,{size:8}),
    line('3 SCHOOL POLICY IN HIGHER',320,55,180),
    line('EDUCATION',320,68,65),
    line('A review in 2016 identified four schools.',320,95,225),
    line('3.1 Research Design',320,124,150),
    line('The researchers presented the design.',320,137,214)
  ])
  const text='최종 결과다.\n1 설문에 관한 각주\n3 고등교육의 학교 정책\n사례\n2016년 조사에서는 학교 네 곳을 확인했다.\n3.1 연구 설계\n연구자들이 설계를 제시했다.'
  const boxes=layout(p,text)
  assert.deepEqual(boxes.filter(b=>b.rows[0].bold).map(b=>b.translation),['3 고등교육의 학교 정책 사례','3.1 연구 설계'])
  assert.equal(boxes.find(b=>b.y===95).translation,'2016년 조사에서는 학교 네 곳을 확인했다.')
  assert.equal(boxes.map(b=>b.translation).join('').replace(/\s/g,''),text.replace(/\s/g,''))
})

test('plain CONCLUSION is isolated from both paragraphs in page and reading views',()=>{
  const p=page([line('The previous paragraph ends here.',40,100,180),
    line('CONCLUSION',40,113,80),line('Looking back at the study.',40,126,190)])
  const text='앞 문단의 끝이다.\n결론\n연구를 돌아보면 여러 변화가 있었다.'
  const boxes=layout(p,text)
  assert.deepEqual(boxes.map(b=>b.translation),text.split('\n'))
  assert.equal(boxes[1].rows[0].bold,true)
  assert.equal(p.lines[1].bold,false)
  assert.deepEqual(readingDocument(p,text,layout).blocks.map(b=>b.kind),['body','heading','body'])
  const normal=page([line('3.1 percent of students participated',40,50,210),line('in the survey.',40,63,80)])
  assert.equal(layout(normal,'학생의 3.1%가\n설문에 참여했다.')[0].rows[0].bold,false)
})

test('A keyword label in mixed bold and body type starts on its own baseline after the abstract',()=>{
  const p=page([line('We studied learning in the classroom.',65,130,334),
    line('Students revised a diagram.',65,142,300),line('Keywords:',65,154,45,{bold:true}),
    line('analysis, education',115,154,180)])
  p.text='We studied learning in the classroom.\nStudents revised a diagram.\nKeywords: analysis, education'
  for(const separator of [' ','\n','','\u00a0']){
    const t='교실에서 학습을 조사했다.\n학생들은 그림을 고쳤다.'+separator+'키워드: 학습 분석, 교육'
    const b=layout(p,t)
    assert.deepEqual(b.map(x=>x.translation),['교실에서 학습을 조사했다. 학생들은 그림을 고쳤다.','키워드: 학습 분석, 교육'])
    assert.equal(b[1].y,154)
  }
  assert.equal(keywordBreak('A discussion of keywords: subject','본문 키워드: 내용'),'본문 키워드: 내용')
  const intact='메모에 쓴 키워드: 내용\n키워드: 교육, 분석'
  assert.equal(keywordBreak(p.text,intact),intact)
})

test('A bold term between two regular runs does not split or embolden the paragraph',()=>{
  const p=page([
    line('We found',40,60,40),line('self-efficacy',82,60,60,{bold:true}),line('predicted',144,60,40),
    line('better reading outcomes.',40,73,125)
  ])
  p.text='We found self-efficacy predicted\nbetter reading outcomes.'
  p.lines.forEach(Object.freeze)
  const result=layout(p,'자기효능감은\n더 나은 읽기 결과를 예측했다.')
  assert.equal(result.length,1)
  assert.deepEqual(result[0].rows.map(r=>r.bold),[false,false])
  assert.deepEqual(result[0].rows[0].runs.map(l=>l.bold),[false,true,false])
  assert.equal(result[0].translation,'자기효능감은 더 나은 읽기 결과를 예측했다.')
})

test('Mixed titles keep their predominant bold face while table and preserved rows retain their style',()=>{
  const bold={bold:true}
  const p=page([
    line('Learning',40,60,45,bold),line('and memory',87,60,52),line('outcomes',141,60,46,bold),
    line('Test',40,105,22),line('reading',64,105,32,bold),line('score',98,105,25),line('Mean',240,105,26,bold),
    line('First',40,150,26),line('Author',68,150,32,bold),line('Last',102,150,26)
  ],[false,false,true])
  p.text='Learning and memory outcomes\nTest reading score\tMean\nFirst Author Last'
  const result=layout(p,'학습과 기억 결과\n읽기 점수\t평균\nFirst Author Last')
  assert.deepEqual(result.map(b=>b.rows[0].bold),[true,true,true,true])
  assert.equal(result[3].rows[0].preserve,true)
})

test('Separate keyword entries stay on their own baselines beside the abstract',()=>{
  const terms=['Keywords:','Learning theory','Human-AI interaction','Agentic AI','Generative AI','Agency']
  const korean=['키워드:','학습 이론','인간-AI 상호작용','에이전트형 AI','생성형 AI','행위주체성']
  const p=page([...terms.map((s,i)=>line(s,38,269+i*8.5,[27,45,61,29,38,21][i],{size:6.4,height:6,italic:!i})),
    line('Abstract',203,249,90,{bold:true}),line('A sample paragraph about',203,269,214),
    line('how students learn.',203,282,115)])
  const boxes=layout(p,[...korean,'초록','학습자가 어떻게','배우는지 살펴본다.'].join('\n'))
  assert.deepEqual(boxes.slice(0,terms.length).map(b=>b.translation),korean)
  assert.deepEqual(boxes.slice(0,terms.length).map(b=>b.y),p.lines.slice(0,terms.length).map(l=>l.y))
  assert.equal(boxes.at(-1).rows.length,2)
})

test('A cached first page keeps original byline and affiliation separate from the translated title and abstract',()=>{
  const p=page([line('An article on learning',45,85,300,{size:20,bold:true}),
    line('A. Kim and B. Shin',45,140,140),line('Department of Learning',45,152,140),
    line('Participants read the first passage',45,200,220),line('together in small groups.',45,213,180)],
    [false,true,true,false,false])
  const boxes=layout(p,'학습 연구\n김과 신\n학습학과\n연구 참여자는 소그룹에서 함께 첫 문단을 읽었다.')
  assert.deepEqual(boxes.map(b=>b.rows[0].preserve),[false,true,false])
  assert.equal(boxes[0].translation,'학습 연구')
  assert.match(boxes.at(-1).translation,/읽었다/)
})

test('Two columns keep independent headings and a stacked formula retains its original region',()=>{
  const p=page([line('Data Coding',34,340,114,{bold:true}),line('Changes in scores',34,353,110,{bold:true}),
    line('The score was calculated',34,368,200),line('from responses.',34,381,133),
    line('Change was recorded.',310,80,170),
    line('x',394,138,5,{italic:true}),line('= 2',404,139,13),line('SD',408,150,12,{size:8}),
    line('Other results',310,180,80,{bold:true})])
  const boxes=layout(p,'데이터 코딩\n점수 변화\n점수는 응답에서\n계산했다.\n변화를 기록했다.\nx\n= 2\nSD\n나머지 결과')
  const {rects,seen}=equations(boxes)
  assert.equal(rects.length,1)
  assert.equal([...seen].flatMap(i=>boxes[i].rows.flatMap(row=>row.runs)).length,3)
  assert.equal(boxes[1].translation,'점수 변화')
  assert.equal(boxes.at(-1).translation,'나머지 결과')
  assert.equal(boxes.at(-1).rows[0].bold,true)
  assert.equal(boxes.at(-1).x,310)
})

test('Tabs and numerals stay in their own table cells',()=>{
  const p=page([line('Test',40,40,50),line('N',260,40,14),line('Final',40,58,40),line('24',260,58,18)])
  p.text='Test\tN\nFinal\t24'
  assert.deepEqual(layout(p,'검사\t인원\n사후\t24').map(b=>b.translation),['검사','인원','사후','24'])
})

test('Merged runs keep the translation index of each source line',()=>{
  const p=page([line('A text with',40,60,63),line('a link',104,60,30),
    line('More text follows.',40,72,94),line('Analysis',40,100,70,{bold:true}),
    line('Results after the intervention.',40,116,180)])
  const boxes=layout(p,'본문과\n연결된 링크\n다음 문장입니다.\n분석\n개입 후 결과입니다.')
  assert.equal(boxes[0].translation,'본문과 연결된 링크 다음 문장입니다.')
  assert.equal(boxes[1].translation,'분석')
  assert.equal(boxes[2].translation,'개입 후 결과입니다.')
})

test('Missing and extra translated lines in long columns stay out of headings',()=>{
  const rows=(n,x,y)=>Array.from({length:n},(_,i)=>line(
    i===n-1?'the end of a paragraph.':'We observed the study group during class',x,y+12*i,228))
  const p=page([line('Analysis 1: Introduction',40,45,168,{bold:true,italic:true}),...rows(19,40,60),
    line('Analysis 2: Observations',40,310,179,{bold:true,italic:true}),...rows(4,40,325),
    ...rows(26,315,45),line('A',320,400,8,{bold:true})])
  const a='수업 중 연구 집단을 관찰한 내용',end='문단이 끝났다.'
  for(const delta of [-1,1]){
    const labels=['분석 1: 서론',...Array(18+delta).fill(a),end,'분석 2: 관찰',...Array(3).fill(a),end,...Array(25).fill(a),end,'A']
    const boxes=layout(p,labels.join('\n'))
    assert.deepEqual(boxes.filter(b=>b.rows[0].bold).map(b=>b.translation),['분석 1: 서론','분석 2: 관찰','A'])
    assert.equal(boxes[1].translation.split(a).length-1,18+delta)
    assert.equal(boxes[4].translation.split(a).length-1,25)
    assert.equal(boxes.map(b=>b.translation).join(' '),labels.join(' '))
  }
})

test('A multi-line bold title uses the whole column but excludes the smaller heading',()=>{
  const heading={bold:true,size:12}
  const p=page([line('Question 2: How Does',40,100,212,heading),
    line('Learning Change',40,113,167,heading),line('Over a Semester?',40,126,201,heading),
    line('Learning strategies',40,139,122,{bold:true}),
    line('The participants',302,101,154)])
  const boxes=layout(p,'연구 질문 2: 학습은\n한 학기 동안\n어떻게 변화하는가?\n학습 전략\n참가자')
  assert.equal(boxes[0].translation,'연구 질문 2: 학습은 한 학기 동안 어떻게 변화하는가?')
  assert.equal(boxes[1].translation,'학습 전략')
  assert.ok(boxes[0].width>212 && boxes[0].x+boxes[0].width<302)
})

test('Clipped cells consume their cached translation without moving captions or limiting width',()=>{
  const hidden={clipped:true}
  const lines=[
    line('12 2006',20,40,55),line('3582',130,40,35),
    line('13 2007',20,55,55,hidden),line('3373.9',130,55,40,hidden),
    line('Figure 1.',20,55,100),line('caption',120,55,50,hidden),
    line('Body',20,82,40),
  ]
  const p={...page(lines),text:'12 2006\t3582\n13 2007\t3373.9\nFigure 1.\ncaption\nBody'}
  const result=layout(p,'12 2006\t3582\n13 2007\t3373.9\n그림 1.\n숨은 글\n본문')
  assert.deepEqual(result.map(b=>b.translation),['12 2006','3582','그림 1.','본문'])
  assert.ok(result[2].width>125)
  assert.equal(p.lines.length,7)
})

test('Vertical axis text is kept inside the plot while captions still translate',()=>{
  const p=page([line('training error (%)',40,105,6,{size:6.5,height:46}),
    line('0.0 0.2 0.4',200,85,5,{size:7,height:66}),line('Figure 1. Training',40,170,116)])
  const result=layout(p,'훈련 오류 (%)\n0.0 0.2 0.4\n그림 1. 훈련')
  assert.deepEqual(result.map(b=>b.rows[0].preserve),[true,true,false])
  assert.equal(result[2].translation,'그림 1. 훈련')
})

test('Dense scatter labels keep their original pixels without disabling small table cells',()=>{
  const labels=['fra','eng','afr','ger','spa','ita','jpn','nor','por','dan','swe','nld']
  const markers=labels.map((t,i)=>line(t,30+[0,2,1,3][i%4]*10,40+(i%5)*2,9,{size:6,height:4}))
  const table=labels.map((t,i)=>line(t,230+(i%4)*30,80+Math.floor(i/4)*8,9,{size:6,height:4}))
  const p=page([...markers,line('Figure 3. Language',30,63,120),...table])
  const result=layout(p,p.text)
  assert.equal(result.filter(b=>b.rows[0].preserve).flatMap(b=>b.rows).length,12)
  assert.ok(result.every(b=>!b.rows[0].preserve || b.y<60))
})

test('Copy and reading omit hidden cells only with an unambiguous mapping',()=>{
  const p=page([line('Value',40,70,50),line('Old',100,70,20,{clipped:true}),
    line('12',135,70,12),line('More',40,88,30,{clipped:true}),line('Caption',40,88,80)])
  p.text='Value\tOld\t12\nMore\nCaption'
  assert.equal(visibleText(p,p.text),'Value\t12\nCaption')
  assert.equal(visibleText(p,'값\t예전\t12\n기타\n그림'),'값\t12\n그림')
  assert.equal(visibleText(p,'문단으로 합친 번역문'),'문단으로 합친 번역문')
  assert.deepEqual(layout(p,'값\t12\n그림').map(b=>b.translation),['값','12','그림'])
})

test('Overprinted chart numbers, plot points and bracketed matrices use the PDF glyphs',()=>{
  const tiny={size:6,height:5}
  const p=page([
    line('1',50,60,4,tiny),line('0 1 2',42,60,22,tiny),line('●',70,92,4,tiny),
    line('\u00023×3, 64',130,82,32,tiny),line('3×3, 64\u0003',136,87,26,tiny),
    line('Figure 1. Details',30,110,120)
  ])
  const result=layout(p,p.text)
  assert.ok(result.slice(0,-1).every(b=>b.rows.every(r=>r.preserve)))
  assert.equal(result.at(-1).rows[0].preserve,false)
})

test('A wide table line does not expand across the gap reserved for the next column',()=>{
  const small={size:6.4,height:6}
  const p=page([line('Theory',70,152,42,small),line('The first row explains',124,152,162,small),
    line('in a long discussion.',124,161,166,small),line('Adjacent cell',310,152,193,small)])
  p.text=p.text.replace('Theory\n','Theory\t')
  const cells=layout(p,'이론\t첫 행에 긴 설명\n두 번째 줄\n다른 칸')
  assert.ok(cells[1].x+cells[1].width<=292)
  assert.ok(cells[1].width>=162)
  assert.equal(cells.at(-1).x,310)
})

test('Numbers in adjacent columns of a matrix never reflow as a paragraph',()=>{
  const cells=[[341,72],[341,81],[350,72],[350,81],[341,90],[341,99]]
  const p=page(cells.map(([x,y])=>line('1',x,y,2.4,{size:6,height:4})))
  const boxes=layout(p,p.text)
  assert.deepEqual(boxes.map(b=>[b.x,b.y]),cells)
})

test('Stacked norms and tensors use the math crop without covering nearby translated prose',()=>{
  const p=page([line('||mi||2',318,421,23),line('2',341,427,3,{size:7,height:5}),
    line('with prior length scale',346,421,116),
    line('J>',326,150,12),line('i1 ⊗ X>',333,151,30),line('i1',365,157,6,{size:8,height:5})])
  const boxes=layout(p,'||mi||2\n2\n사전 길이 척도\nJ>\ni1 ⊗ X>\ni1')
  const {seen,rects}=equations(boxes)
  assert.equal([...seen].flatMap(i=>boxes[i].rows.flatMap(r=>r.runs)).length,5)
  assert.ok([...seen].every(i=>!boxes[i].translation.includes('사전')))
  assert.equal(rects.length,2)
  assert.ok(rects.every(r=>r.y<400 || r.x+r.width<=346))
})

test('A translated label inside the bounds of a formula is never covered by a rectangular image',()=>{
  const p=page([line('x =',50,50,18),line('y',77,50,8),line('z',48,65,9),
    line('Label',65,66,25,{size:9,height:7})])
  const boxes=layout(p,'x =\ny\nz\n번역')
  const {seen,rects}=equations(boxes)
  assert.ok(seen.has(0) && !seen.has(3))
  assert.equal(rects.length,0)
})

test('A long table description wraps with its own following line, leaving the next cell independent',()=>{
  const small={size:6.4,height:6}
  const p=page([line('P1',68,93,6,small),line('Compare conditions that preserve the decision',116,93,190,small),
    line('criteria and keep the learner in charge.',116,101,196,small),
    line('Broader delegation produces',340,93,185,small)])
  p.text=p.text.replace('P1\n','P1\t')
  const result=layout(p,'P1\t의사 결정에 대한 책임을 학습자에게 남겨 두는 조건을 비교한다.\n여기에는 기준 설정이 포함된다.\n더 넓은 위임')
  assert.equal(result.length,3)
  assert.equal(result[1].rows.length,2)
  assert.equal(result[2].x,340)
  assert.equal(result[2].translation,'더 넓은 위임')
})

test('Short bold headings can use spare space but never enter an adjacent heading',()=>{
  const p=page([line('4. Method',37,250,52,{size:8,bold:true}),
    line('5. Results',134,250,65,{size:8,bold:true})])
  const b=layout(p,'4. 분석 방법(Method)\n5. 결과')[0]
  assert.ok(b.width>=85&&b.x+b.width<134)
})

test('A symbol with its own lowered index stays intact while words in the figure translate',()=>{
  const p=page([line('T',330,120,4,{size:6,height:4}),line('1',334,123,2,{size:4,height:3}),
    line('E',400,120,4,{size:6,height:4}),line('M',404,123,3,{size:4,height:3}),
    line('Question',330,154,29,{size:6,height:5})])
  p.text='T1\tEM\nQuestion'
  const result=layout(p,'의미가 잘못 바뀐 기호\t다른 잘못된 표기\n질문')
  assert.deepEqual(result.map(b=>b.rows[0].preserve),[true,true,false])
  assert.equal(result[2].translation,'질문')
})

test('A displayed function and its denominator stay mathematical when the provider translates variables',()=>{
  const p=page([
    line('Score(X, Y) = normalize(XY',220,400,158,{height:17}),
    line('√d',359,414,16),line(')V',381,407,11),line('(1)',492,408,11),
    line('We use score(X,Y) = normalize(XY) in our analysis.',108,448,380)])
  const boxes=layout(p,'점수(X, Y) = 정규화(XY\n√ 잘못 번역된 변수\n)V\n(1)\n분석에 사용했다.')
  const {seen,rects}=equations(boxes)
  assert.deepEqual([...seen].sort(),[0,1,2])
  assert.equal(rects.length,1)
})

test('A displayed matrix with stacked indices cannot absorb the preceding paragraph',()=>{
  const p=page([line('We estimate the result:',42,80,190),
    line('E',42,93,7),line('q(x∗)',50,96,26,{size:7,height:6}),
    line('(x∗)T(x∗)≈Y',82,93,75),
    line('M',42,166,9),line('j',52,164,4,{size:7,height:4}),line('i',52,171,3,{size:7,height:4}),line(')',58,166,3)])
  p.text='We estimate the result:\nEq(x∗)\n(x∗)T(x∗)≈Y\nMj\ni)'
  const result=layout(p,p.text)
  assert.equal(result[0].rows.length,1)
  assert.ok(result.slice(-2).every(b=>b.rows[0].preserve))
})

test('An indexed denominator in a sentence remains part of that sentence',()=>{
  const p=page([line('of √',40,39,19),line('1',61,36,3,{size:7,height:5}),
    line('d',61,44,4,{size:7,height:5}),line('k',65,46,3,{size:5,height:3}),
    line('. This is a fraction',71,38,110)])
  p.text='of √1\ndk\n. This is a fraction'
  const boxes=layout(p,p.text)
  assert.equal(boxes.length,1)
  assert.equal(boxes[0].rows[0].preserve,false)
})

test('A multi-character exponent and lower index can share the same starting point',()=>{
  const p=page([
    line('rate = x',160,566,42,{height:8}),line('−',203,565,5,{size:7,height:1}),
    line('0',209,565,3,{size:7,height:5}),line('.',213,568,1,{size:7,height:1}),
    line('5',216,565,3,{size:7,height:5}),line('model',203,572,17,{size:7,height:5}),
    line('· min(t, s)',224,565,78)
  ])
  p.text='rate = x−0.5\nmodel · min(t, s)'
  const boxes=layout(p,p.text)
  assert.ok(boxes.every(b=>b.rows[0].preserve))
})

test('Tiny language codes scattered around a plot stay codes even if they barely touch',()=>{
  const codes=['bg','cs','da','de','el','en','et','fi','fr','hu']
  const points=codes.map((s,i)=>line(s,40+i*12,i%2?84:119,5,{size:4,height:3}))
  const p=page([...points,line('Observation',20,144,100)])
  const boxes=layout(p,p.text)
  assert.ok(boxes.slice(0,-1).every(b=>b.rows[0].preserve))
  assert.equal(boxes.at(-1).rows[0].preserve,false)
})

test('An uneven right column does not donate its indentation to the end of a left column line',()=>{
  const lines=[]
  for(let i=0;i<5;i++)lines.push(line('Bibliography entry.',72,80+i*25,218))
  for(let i=0;i<5;i++)lines.push(line('An indented citation.',i?307:324,80+i*25,201))
  const p=page(lines)
  const first=layout(p,p.text)[0]
  assert.ok(first.x+first.width<=292)
})

test('translated titles, subtitles and affiliations retain their centre',()=>{
  const source={...page([
    line('Teaching and Learning',160,60,270,{bold:true}),
    line('In the classroom',190,73,210,{bold:true}),
    line('University of Wisconsin',155,125,280,{italic:true}),
    line('How useful was the support?',200,350,190),
    line('Comparing two studies',165,363,260),
    line('The students answered questions about the topic.',42,400,495)
  ]),number:1}
  const boxes=layout(source,'수업과 학습\n교실에서\n위스콘신대학교\n지원의 효과\n두 연구의 결과 비교\n학생들이 질문에 답했다.')
  assert.equal(boxes.length,6)
  for(const b of boxes.slice(0,5)){
    assert.ok(b.centered)
    assert.equal(b.x+b.width/2,295)
  }
  assert.equal(boxes[5].centered,false)
})

test('sideways table caption, headings and bullets stay distinct',()=>{
  const p={...page([line('Title of the comparison',40,40,125),line('Design phase',40,53,60),
    line('Activity',160,53,50),line('\x01 First question',160,70,100),line('\x01 Second question',160,82,105)]),sidewaysTable:true}
  const boxes=layout(p,'비교표\n설계 단계\n지원 활동\n\x01 첫 질문\n\x01 둘째 질문')
  assert.deepEqual(boxes.map(b=>b.translation),['비교표','설계 단계','지원 활동','• 첫 질문','• 둘째 질문'])
})
