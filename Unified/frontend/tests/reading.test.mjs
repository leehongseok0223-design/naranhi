import test from 'node:test'
import assert from 'node:assert/strict'
import {readingDocument,exportReading} from '../src/reading.ts'
import {layout,previewParagraphs} from '../src/layout.ts'

const line=(text,y,size=10,bold=false)=>({text,y,size,bold,x:60,width:320,height:size,color:'#111',italic:false})
const sheet=(lines,originalRows=[])=>({lines,originalRows,number:1,text:lines.map(l=>l.text).join('\n'),width:600,height:800})

test('Korean clauses continue across columns in reading, TXT and Markdown',()=>{
  const p=sheet([line('significant impact',690),{...line('on teaching.',80),x:340},{...line('What next?',120),x:340}])
  const t='고등교육의 미래 교수·학습에 중대한 영향을\n미치고 있다고 간주한다.\n그렇다면 어떻게 할까?'
  const doc=readingDocument(p,t,layout)
  assert.equal(doc.blocks.length,2)
  for(const md of [true,false])assert.equal(exportReading(doc,md),t.replace('\n',' ').replace('.\n','.\n\n'))
})

test('Long OCR lines keep unfinished sentences and explicit blank lines',()=>{
  const s='학습 '.repeat(75)+'중대한 영향을\n미치고 있다.\n\n새 문단'
  assert.equal(exportReading(readingDocument({...sheet([]),scanned:true},s,layout),true),s.replace('\n',' '))
})

test('Preview joins wrapped PDF lines until a paragraph, column or heading starts',()=>{
  const p=sheet([line('We applied the method of Worsley et al.',85),line('[41] and compared the results.',97),
    line('4.2 Technical Challenges',119,11,true),line('The next paragraph begins.',139),
    {...line('New column',85),x:350}])
  const lines=['Worsley et al.','[41]의 방법을 적용하고 결과를 비교했다.','4.2 기술적 과제','다음 문단이 시작된다.','다른 단']
  const first=lines[0]+' '+lines[1]
  assert.deepEqual(previewParagraphs(p,lines.slice(0,2).join('\n')),[first])
  assert.deepEqual(previewParagraphs(p,lines.join('\n')),[first,...lines.slice(2)])
  assert.deepEqual(previewParagraphs({...p,scanned:true},'첫 줄을\n이어 읽는다.\n\n키워드: 가, 나\nA\tB\nC\tD'),
    ['첫 줄을 이어 읽는다.','키워드: 가, 나','A\tB','C\tD'])
})

test('Detached OCR and text without reliable positions keep a keyword list on its own line',()=>{
  const p=sheet([line('We observed learning.',85),line('Keywords: analysis, education',99)])
  for(const label of ['키워드','핵심어','핵심 단어','주제어','주요어','Index Terms']){
    const terms=label+'：학습 분석, 교육'
    for(const text of ['학습을 관찰했다.'+terms,'학습을 관찰했다. '+terms,'학습을 관찰했다.\n'+terms]){
      assert.deepEqual(readingDocument({...p,scanned:true},text,layout).blocks,[
        {kind:'body',text:'학습을 관찰했다.'},{kind:'keywords',text:terms}])
    }
  }
})

test('Boxed abstracts painted after the introduction keep translated labels and masthead separate',()=>{
  const p=sheet([line('A title',100,22,true),line('Introduction',490,11,true),line('This is the main text.',508),
    line('Journal of Learning',32,12),line('Abstract',220,11,true),line('An overview of the study.',235),
    line('Keywords Schools, games',300)])
  const text='논문 제목\n서론\n본문입니다.\nJournal of Learning\n초록\n연구 요약입니다.\n키워드 학교, 게임'
  const d=readingDocument(p,text,layout)
  assert.equal(d.title,'논문 제목')
  assert.deepEqual(d.info,['Journal of Learning'])
  assert.deepEqual(d.blocks.map(b=>b.text),['초록','연구 요약입니다.','키워드 학교, 게임','서론','본문입니다.'])
  assert.equal(d.blocks[2].kind,'keywords')
  const printed=sheet([line('Introduction',100,11,true),line('A special issue.',117),line('Abstract',200,11,true)])
  assert.equal(readingDocument(printed,printed.text,layout).blocks[0].text,'Introduction')
})

test('Dissertation contents keep Roman and Arabic page numbers outside tables',()=>{
  const p=sheet([line('Contents',80),line('Preface……………\tiv',100),line('Chapter 1 ....... 14',120)])
  for(const text of ['목차\n서문………………\tiv\n1장 ........14','목차\n서문 iv\n1장 14']){
    assert.deepEqual(readingDocument(p,text,layout).blocks,[
      {kind:'heading',text:'목차'},{kind:'contents',text:'서문',number:'iv'},{kind:'contents',text:'1장',number:'14'}])
  }
})
const sample=sheet([line('Example Journal',760,7),line('Edited by:',75,8,true),line('Sample Editor',86,8),
  line('A study of learning',115,22,true),line('across classrooms',140,22,true),
  line('A. Scholar and B. Reader',170,10),line('Department of Education',190,8),
  line('Students used their own devices',228),line('to read a passage.',240),
  line('Introduction',280,14,true),line('We examined students',300),line('over several weeks.',312)],
  [true,true,true,false,false,true,true,false,false,false,false,false])

test('A keyword list in text view keeps one concept per line',()=>{
  const p=sheet([line('Key words:',180),line('Human-AI interaction',192),line('Agentic AI',204),line('Abstract',216,10,true)])
  const result=readingDocument(p,'키워드:\n인간-AI 상호작용\n에이전트형 AI\n초록',layout)
  assert.deepEqual(result.blocks,[{kind:'keywords',text:'키워드:\n인간-AI 상호작용\n에이전트형 AI'},{kind:'heading',text:'초록'}])
})

test('Keywords keep their own lines even in text fallback and before tables',()=>{
  const terms='키워드:\n인간-AI 상호작용\n에이전트형 AI'
  const doc=readingDocument(sheet([]),terms+'\n초록\n실험 결과입니다.\n유형\t횟수\nA\t2',layout)
  assert.deepEqual(doc.blocks.map(b=>b.kind),['keywords','heading','body','table'])
  assert.equal(doc.blocks[0].text,terms)
  const data=readingDocument(sample,terms+'\n유형\t횟수\nA\t2',layout)
  assert.deepEqual(data.blocks.map(b=>b.kind),['keywords','table'])
  assert.equal(data.blocks[0].text,terms)
})

test('Publication details remain accessible while title and paragraphs use the PDF hierarchy',()=>{
  const d=readingDocument(sample,sample.text,layout)
  assert.equal(d.title,'A study of learning across classrooms')
  assert.equal(d.author,'A. Scholar and B. Reader')
  assert.deepEqual(d.info,['Example Journal','Edited by:','Sample Editor','Department of Education'])
  assert.deepEqual(d.blocks.map(x=>x.kind),['body','heading','body'])
  assert.equal(d.blocks[0].text,'Students used their own devices to read a passage.')
})

test('A translated paragraph can replace multiple physical lines without losing text',()=>{
  const text=['예시 저널','편집자:','예시 편집자','교실에서의 학습 연구','A. Scholar and B. Reader','교육학과',
    '학생들은 각자의 기기로 글을 읽었다.','서론','수 주에 걸쳐 학생들을 관찰했다.'].join('\n')
  const d=readingDocument(sample,text,layout)
  assert.equal(d.title,'교실에서의 학습 연구')
  assert.equal(d.blocks[1].text,'서론')
  const compact=t=>t.replace(/\s/g,'').split('').sort().join('')
  assert.equal(compact([d.title,d.author,...d.info,...d.blocks.map(x=>x.text)].join('')),compact(text))
})

test('Table cells, long labels and heading structure survive a geometry mismatch',()=>{
  const d=readingDocument(sample,'초록\n학생들이 참여했다.\n점수\t그룹\n12.45\tA\n연구 방법\n선택한 문장',layout)
  assert.deepEqual(d.blocks.map(x=>x.kind),['heading','body','table','heading','body'])
  assert.deepEqual(d.blocks[2].rows,[['점수','그룹'],['12.45','A']])
  const body='This is a full sentence showing 24.1 participants per lesson. '.repeat(40).trim()
  const split=readingDocument({...sample,lines:[]},body,layout)
  assert.ok(split.blocks.length>1)
  assert.equal(split.blocks.map(p=>p.text).join(' '),body)
})

test('Justified words in two columns are prose even when successive rows have the same tab count',()=>{
  const rows=['learning\tmaterials\tand\tother\tr','the\tparticipants,\tand\tdiscussed\tthei']
  const p=sheet(rows.flatMap((s,i)=>s.split('\t').map((word,j)=>({
    ...line(word,120+i*12),x:[[40,104,170,210,261],[40,73,149,182,246]][i][j],width:word.length*5
  }))))
  p.lines.push({...line('In the second column.',120),x:310,width:215})
  p.text=[...rows,'In the second column.'].join('\n')
  const original=structuredClone(p)
  const d=readingDocument(p,p.text,layout)
  assert.deepEqual(d.blocks,[
    {kind:'body',text:'learning materials and other r the participants, and discussed thei'},
    {kind:'body',text:'In the second column.'}
  ])
  const translation='수업\t방식과\t그\t의미를\t살폈고\n교실에서\t무슨\t일이\t일어나는지\t조사했다.\n다음 단이다.'
  assert.deepEqual(readingDocument(p,translation,layout).blocks,[
    {kind:'body',text:'수업 방식과 그 의미를 살폈고 교실에서 무슨 일이 일어나는지 조사했다.'},
    {kind:'body',text:'다음 단이다.'}
  ])
  assert.deepEqual(p,original)
})

test('A stretched OCR layer cannot turn words or adjacent citations into a table',()=>{
  const rows=['Reading\tseveral\tbooks','Writing\tseveral\tnotes.',
    'Kim,\t1998,\tLee,\t2002','Park,\t2002,\tYu,\t2004']
  const p={...sheet(rows.flatMap((s,i)=>s.split('\t').map((word,j)=>({
    ...line(word,120+i*12),x:40+j*135,width:word.length*11
  })))),scanned:true,text:rows.join('\n')}
  const doc=readingDocument(p,p.text,layout)
  assert.ok(doc.blocks.every(b=>b.kind==='body'))
  assert.equal(doc.blocks.map(b=>b.text).join(' '),rows.join(' ').replaceAll('\t',' '))
  const table=readingDocument(p,'표 2. 실험 결과\n분류\t평균\n집단 A\t42',layout)
  assert.equal(table.blocks.at(-1).kind,'table')
})

test('Broken prose in provider output does not swallow or create a table',()=>{
  const text='Students   wrote   notes\nand   compared   answers.\n유형\t횟수\nA\t2\n수업\t방식을\n함께\t검토했다.'
  assert.deepEqual(readingDocument(sheet([]),text,layout).blocks,[
    {kind:'body',text:'Students wrote notes and compared answers.'},
    {kind:'table',rows:[['유형','횟수'],['A','2']]},
    {kind:'body',text:'수업 방식을 함께 검토했다.'}
  ])
})

test('Aligned text-only PDF tables, Markdown and numeric data preserve cells',()=>{
  const p=sheet(['Topic','Method','Memory','Recall'].map((s,i)=>({
    ...line(s,100+Math.floor(i/2)*14),x:60+(i%2)*120,width:s.length*5
  })))
  p.text='Topic\tMethod\nMemory\tRecall'
  const rows=[['주제','방법'],['기억','회상']]
  assert.deepEqual(readingDocument(p,'주제\t방법\n기억\t회상',layout).blocks,[{kind:'table',rows}])
  const text='| 주제 | 방법 |\n| --- | --- |\n| 기억 | 회상 |\n\n항목   평균\n검사   3.4'
  assert.deepEqual(readingDocument(sheet([]),text,layout).blocks,[
    {kind:'table',rows},{kind:'table',rows:[['항목','평균'],['검사','3.4']]}
  ])
  const captioned='표 1. 항목별 구분\n주제\t방법\n기억\t회상'
  assert.deepEqual(readingDocument(sheet([]),captioned,layout).blocks.at(-1),{kind:'table',rows})
  const wide='Name\tType\tStatus\tN\nA\tPilot\tDone\t12\nB\tTrial\tActive\t25'
  assert.deepEqual(readingDocument(sheet([]),wide,layout).blocks,
    [{kind:'table',rows:wide.split('\n').map(s=>s.split('\t'))}])
})

test('Two full columns of prose and an isolated number inside a sentence are not tabular evidence',()=>{
  const rows=['Teachers discussed ways to adapt the handout\tStudents read the lesson at their own pace.',
    'to the needs of each of their classes.\tThey wrote down their questions afterwards.']
  const p=sheet(rows.flatMap((s,i)=>s.split('\t').map((word,j)=>({
    ...line(word,120+i*12),x:j?310:40,width:244
  }))))
  p.text=rows.join('\n')
  const before=structuredClone(p)
  assert.deepEqual(readingDocument(p,p.text,layout).blocks,[
    {kind:'body',text:'Teachers discussed ways to adapt the handout to the needs of each of their classes.'},
    {kind:'body',text:'Students read the lesson at their own pace. They wrote down their questions afterwards.'}
  ])
  const translated='교사들은 수업 자료를\t학생들은 자기 속도에 맞춰 읽었다.\n각 학급에 맞게 바꿨다.\t그런 다음 질문을 적었다.'
  assert.deepEqual(readingDocument(p,translated,layout).blocks,[
    {kind:'body',text:'교사들은 수업 자료를 각 학급에 맞게 바꿨다.'},
    {kind:'body',text:'학생들은 자기 속도에 맞춰 읽었다. 그런 다음 질문을 적었다.'}
  ])
  assert.deepEqual(p,before)
  const broken='In\tthe\tfirst\tstudy\nwe\tobserved\t24\tparticipants.'
  assert.deepEqual(readingDocument(sheet([]),broken,layout).blocks,
    [{kind:'body',text:'In the first study we observed 24 participants.'}])
})

const column=(s,y,right=false,width=236)=>({...line(s,y),x:right?312:48,width})
const passage=y=>[
  column('Each teacher prepared a short task',y),column('The students completed each task',y+2,true),
  column('and shared it with a small group.',y+12),column('before meeting with the teacher.',y+14,true)
]

test('Row-major lines form independent columns around full-width headings, captions and a table',()=>{
  const p=sheet([line('Exploring science tasks in schools',74,20,true),line('A. Author',103),
    line('Abstract',134,11,true),line('We followed two groups over a term.',152),line('Introduction',178,12,true),
    ...passage(200),line('Figure 1. The sample task.',258,9),line('Table 1. Number of tasks.',287,9),
    column('Group',310,false,60),column('Count',310,true,60),column('Primary',322,false,60),column('21',322,true,20),
    ...passage(360),line('42',765,7)],[false,true])
  p.text=p.text.replace('Group\nCount\nPrimary\n21','Group\tCount\nPrimary\t21')
  const d=readingDocument(p,p.text,layout)
  const prose=[
    {kind:'body',text:'Each teacher prepared a short task and shared it with a small group.'},
    {kind:'body',text:'The students completed each task before meeting with the teacher.'}
  ]
  assert.equal(d.title,'Exploring science tasks in schools')
  assert.equal(d.author,'A. Author')
  assert.deepEqual(d.info,['42'])
  assert.deepEqual(d.blocks,[
    {kind:'heading',text:'Abstract'},{kind:'body',text:'We followed two groups over a term.'},
    {kind:'heading',text:'Introduction'},...prose,
    {kind:'caption',text:'Figure 1. The sample task.'},{kind:'caption',text:'Table 1. Number of tasks.'},
    {kind:'table',rows:[['Group','Count'],['Primary','21']]},...prose
  ])
})

test('Styled runs stay with their own column, and references keep their supplied order',()=>{
  const p=sheet([...passage(200),line('References',245,12,true),...passage(275)])
  p.lines.splice(0,1,column('Each teacher',200,false,72),{...column('prepared a short task',200,false,162),x:122,italic:true})
  const pair='교사들은 짧은 과제를\n학생들은 각 과제를\n준비해 나눠 줬다.\n면담 전에 마쳤다.'
  const translated=pair+'\n참고문헌\n'+pair
  const result=readingDocument(p,translated,layout)
  assert.deepEqual(result.blocks.map(b=>b.text),[
    '교사들은 짧은 과제를 준비해 나눠 줬다.','학생들은 각 과제를 면담 전에 마쳤다.',
    '참고문헌',...pair.split('\n')
  ])
})

test('Wide text cells under a table caption stay together above a new two-column section',()=>{
  const p=sheet([line('Table 1. Two approaches',130,11,true),...passage(150),...passage(234)])
  p.text=p.lines.map((l,i)=>l.text+(i%2?'\t':'\n')).join('').trim()
  const translated='표 1. 두 접근법\n설명 A\t설명 B\n조건 A\t조건 B\n교사들은 과제를\t학생들은 과제를\n준비했다.\t마쳤다.'
  assert.deepEqual(readingDocument(p,translated,layout).blocks,[
    {kind:'caption',text:'표 1. 두 접근법'},
    {kind:'table',rows:[['설명 A','설명 B'],['조건 A','조건 B']]},
    {kind:'body',text:'교사들은 과제를 준비했다.'},
    {kind:'body',text:'학생들은 과제를 마쳤다.'}
  ])
})

test('Missing cells, unmatched runs and scanned coordinates never authorize a change of order',()=>{
  const p=sheet(passage(200))
  const values=doc=>doc.blocks.map(b=>b.text).join('').replace(/\s/g,'')
  const translated='첫 단 시작\t둘째 단 시작\n첫 단 끝\n둘째 단 끝'
  assert.equal(values(readingDocument(p,translated,layout)),translated.replace(/\s/g,''))
  const missing='첫 단 시작\n둘째 단 시작\n첫 단 끝'
  assert.equal(values(readingDocument(p,missing,layout)),missing.replace(/\s/g,''))
  for(const page of [{...p,scanned:true},{...p,lines:[...p.lines,line('Unmatched line',300)]}]){
    assert.equal(values(readingDocument(page,page.text,layout)),p.text.replace(/\s/g,''))
  }
})

test('Two columns after a mid-page bibliography resume in reading order',()=>{
  const p=sheet([line('References',90,12,true),line('[1] A cited paper.',112),
    line('Chapter 2: Recall',155,12,true),...passage(200)],
    [true,true,false,false,false,false,false])
  const text='References\n[1] A cited paper.\n제2장 회상\n교사들은 짧은 과제를\n학생들은 각 과제를\n준비해 나눠 줬다.\n면담 전에 마쳤다.'
  assert.deepEqual(readingDocument(p,text,layout).blocks.slice(-2).map(b=>b.text),[
    '교사들은 짧은 과제를 준비해 나눠 줬다.','학생들은 각 과제를 면담 전에 마쳤다.'
  ])
})

import {figureArea,figureSlots} from '../src/figure.ts'
test('figure uses clear space above its own caption only',()=>{
  const p={...sheet([line('Some text',100),line('Figure 1. Test',420)]),image:'data:'}
  const area=figureArea(p,'그림 1. 결과')
  assert.ok(area.y>110 && area.y+area.height<420)
  assert.equal(figureArea(p,'그림 2. 결과'),undefined)
  assert.equal(figureArea(p,'표 1. 결과'),undefined)
  p.lines.push(line('more text',380))
  assert.equal(figureArea(p,'Figure 1. Test'),undefined)
})

test('captioned table keeps continuation lines in cells and escapes pipes',()=>{
  const rows=['Table 1','Diary prompts','Stage\tActivity\tQuestions','Problem\tGenerate','questions','What is','needed?','Design\tEvaluate\tCriteria']
  const coords=[[60],[60],[60,180,310],[60,180],[190],[310],[320],[60,180,310]]
  const lines=rows.flatMap((r,i)=>r.split('\t').map((t,j)=>({...line(t,50+i*12),x:coords[i][j],width:70})))
  const p={...sheet(lines),text:rows.join('\n')}
  const d=readingDocument(p,'표 1\n안내 문항\n단계\t활동\t질문\n문제\t안내\n생성\n무엇이\n필요한가?\n설계\t평가\tA|B',layout)
  assert.deepEqual(d.blocks[1].rows,[['단계','활동','질문'],['문제','안내 생성','무엇이 필요한가?'],['설계','평가','A|B']])
  assert.ok(exportReading(d,true).includes('| --- | --- | --- |\n| 문제 | 안내 생성 | 무엇이 필요한가? |\n| 설계 | 평가 | A\\|B |'))
})

test('only the source-aligned figure caption gets a graph, never repeated mentions',()=>{
  const p={...sheet([line('Figure 1 shows results.',100),line('Figure 1. Results',420)]),image:'data:'}
  const blocks=['그림 1. 본문 언급','그림 1에서 볼 수 있다.','그림 1. 결과'].map(text=>({kind:'caption',text}))
  const t='그림 1. 본문 언급\n그림 1. 결과'
  assert.deepEqual([...figureSlots(p,t,blocks)],[2])
  assert.equal(figureSlots(p,t,[...blocks,blocks[2]]).size,0)
  assert.equal(figureSlots(p,t+'\nmore',blocks).size,0)
  assert.equal(figureSlots(p,t,[blocks[1]]).size,0)
  assert.equal(figureSlots(p,t,[blocks[0]]).size,0)
  p.lines.push(line('Figure 1. Duplicate',680))
  assert.equal(figureSlots(p,t,blocks).size,0)
})

test('Wiley publisher strip and numbered running head stay out of caption and exports',()=>{
  const title='A STUDY OF LEARNING',notice='10982736, 2005, 2, Downloaded from https://onlinelibrary.wiley.com/doi/10.1002/example by Wiley Online Library. Terms and Conditions'
  const lines=[line('Figure 1. Results.',640),line(title,60),{...line('195',60),x:510,width:20},{...line(notice,12),vertical:true}]
  const page={...sheet(lines),number:11,text:['Figure 1. Results.',title+'\t195',notice].join('\n')}
  const text='그림 1. 연구 결과.\n학습 연구\t195\n다운로드 안내 및 약관'
  for(const md of [false,true]){
    assert.equal(exportReading(readingDocument(page,text,layout),md),'그림 1. 연구 결과.')
    assert.equal(exportReading(readingDocument(page,page.text,layout),md),'Figure 1. Results.')
  }
  assert.ok(exportReading(readingDocument(sheet([line('See Wiley Online Library for details.',350)]),'Wiley Online Library를 참고하세요.',layout),true).includes('Wiley'))
})
