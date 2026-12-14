import test from 'node:test'
import assert from 'node:assert/strict'
import {appendContinuation,readingDocument,exportReading,markdownPage} from '../src/reading.ts'
import {layout,previewParagraphs} from '../src/layout.ts'
import {paperColumns} from '../src/paperColumns.ts'
import {paperContent,stripDownloadNotice} from '../src/publisherNotice.ts'

const line=(text,y,size=10,bold=false)=>({text,y,size,bold,x:60,width:320,height:size,color:'#111',italic:false})
const sheet=(lines,originalRows=[])=>({lines,originalRows,number:1,text:lines.map(l=>l.text).join('\n'),width:600,height:800})

test('flattened scan byline and abstract survive both text view and Markdown',()=>{
  const page={...sheet([]),scanned:true}
  const title='인간의 행위주체성에서 자기효능감의 기제'
  const body='이 논문에서는 자기효능감을 다룬다.'
  const text=title+' ALBERT BANDURA Stanford University 초록: '+body
  const doc=readingDocument(page,text,layout)
  assert.equal(doc.title,title)
  assert.equal(doc.author,'ALBERT BANDURA')
  assert.deepEqual(doc.affiliations,['Stanford University'])
  assert.equal(exportReading(doc,true),['# '+title,'**ALBERT BANDURA**','*Stanford University*','## 초록',body].join('\n\n'))
  assert.equal(readingDocument({...page,number:2},text,layout).title,'')
  assert.equal(readingDocument(page,text.replace('Stanford University ',''),layout).title,'')
})
test('finished page Markdown keeps captions, numeric alignment, literal pipes and page order',()=>{
  const doc=readingDocument({...sheet([]),scanned:true},'표 1. 측정값\n집단\t평균\t비율\nA|B\t−0.12*\t28%\nC\t.42\t—',layout)
  const md=markdownPage(7,exportReading(doc,true))
  assert.equal(md,'**표 1. 측정값**\n\n| 집단 | 평균 | 비율 |\n| --- | ---: | ---: |\n| A\\|B | −0.12* | 28% |\n| C | .42 | — |\n\n*— 7쪽 —*')
  assert.ok(exportReading(doc,false).includes('A|B\t−0.12*\t28%'))
})
test('scan layout distinguishes sustained columns from isolated labels without changing reading order',()=>{
  for(const n of [1,2,3]){
    const lines=Array.from({length:n},(_,j)=>Array.from({length:16},(_,i)=>({
      ...line('본문을 읽습니다.',100+i*24),x:25+j*600/n,width:600/n-50
    }))).flat()
    assert.equal(paperColumns(sheet(lines)),n)
    assert.equal(paperColumns(sheet(lines.slice(0,3))),1)
  }
  const text='수업 참여와 학습 경험\n김지연\n한국대학교 교육학과\n초록\n연구 내용입니다.'
  const d=readingDocument({...sheet([]),scanned:true},text,layout)
  assert.equal(d.title,'수업 참여와 학습 경험')
  assert.equal(d.author,'김지연')
  assert.deepEqual(d.affiliations,['한국대학교 교육학과'])
  assert.deepEqual(d.blocks.map(b=>b.text),['초록','연구 내용입니다.'])
})

test('supplementary image reference stays attached to its unique caption',()=>{
  const p={...sheet([line('Fig. S1a. Scores',430)]),image:'data:',scanned:true}
  const text='그림 S1a. 측정 결과\n그림 S1a에서 두 집단을 비교한다.'
  const doc=readingDocument(p,text,layout)
  assert.deepEqual([...figureSlots(p,text,doc.blocks)],[0])
  const md=exportReading(doc,true,new Map([[0,'naranhi-figure-1']]))
  assert.equal(md,'![그림 S1a. 측정 결과][naranhi-figure-1]\n\n**그림 S1a.** 측정 결과\n\n그림 S1a에서 두 집단을 비교한다.')
  assert.ok(!exportReading(doc,true).includes('!['))
})

test('Annual Reviews marginal downloads are excluded even across changed OCR breaks',()=>{
  const cite='Annu. Rev. Psychol. 2001.52:1-26.'
  const host='arjournals.annualreviews.org'
  const source=cite+' Downloaded from '+host+'\nby Example University on 01/25/09. For personal use only.'
  const notice=cite+' '+host+'에서 다운로드함\n다운로드 기관: Example University, 01/25/09. 개인적 용도로만 사용 가능.'
  const p={...sheet([line('Thus people',500),...source.split('\n').map(s=>({...line(s,20),vertical:true})),line('choose.',520)]),
    number:10,originalRows:[false,true,true,false]}
  const text='따라서 사람들은\n'+notice+'\n선택한다.'
  const clean=paperContent(p,text)
  assert.equal(clean.page.text,'Thus people\nchoose.')
  assert.equal(clean.text,'따라서 사람들은\n선택한다.')
  assert.deepEqual(clean.page.lines,[p.lines[0],p.lines[3]])
  assert.deepEqual(clean.page.originalRows,[false,false])
  assert.ok(p.text.includes(host))
  for(const target of [notice,notice.replace('\n',' '),source]){
    const doc=readingDocument({...p,scanned:true},'따라서 사람들은\n'+target,layout)
    for(const md of [true,false])assert.equal(exportReading(doc,md),'따라서 사람들은')
  }
  assert.equal(stripDownloadNotice('앞 문장. '+notice+' 다음 문장.').trim().replace(/ +/g,' '),'앞 문장. 다음 문장.')
  for(const value of [cite,'논문 자료는 '+host+'에서 다운로드할 수 있다.',cite+' https://www.annualreviews.org/doi/10.1/example','개인적 용도로만 사용 가능.'])
    assert.equal(stripDownloadNotice(value),value)
})

test('APA entries retain one paragraph per work and join split DOIs across rows',()=>{
  const rows=['References','Lee, A., & Jones, B. (2025). Learning','with AI. Learning Research, 12(3), 21–32. https://doi.org/10.1234/x-','123','박지영 (2024). 학습 이론. 교육연구, 4(2), 12–20.','Appendix A','Supplementary text.']
  const page={...sheet(rows.map((s,i)=>line(s,80+i*25))),number:9}
  const doc=readingDocument(page,page.text,layout)
  assert.deepEqual(doc.blocks.filter(b=>b.kind==='reference').map(b=>b.text),[rows[1]+' '+rows[2]+rows[3],rows[4]])
  assert.match(exportReading(doc,true),/\*Learning Research, 12\*\(3\)/)
  assert.match(exportReading(doc,false),/Appendix A/)
})
test('continuing an APA list hides only a running author header and keeps the opening fragment',()=>{
  const rows=['L. Yan and D. Gasevic','and motivation (Vol. 2, pp. 89–195). Academic Press. https://doi.org/10.1016/S0079-','7421(08)60422-3','Smith, B. (2024). Learning assessment.']
  const page={...sheet(rows.map((s,i)=>line(s,i?70+i*20:22))),number:10}
  const doc=readingDocument(page,page.text,layout)
  assert.equal(doc.blocks[0].kind,'continuation')
  assert.equal(doc.blocks[0].text,rows[1]+rows[2])
  assert.equal(doc.blocks[1].kind,'reference')
  const previous={title:'',author:'',info:[],blocks:[{kind:'reference',text:'Atkinson, R. (1968). Learning'}]}
  appendContinuation(previous,doc)
  assert.match(exportReading(previous,true),/Learning and motivation/)
  assert.equal(doc.blocks[0].kind,'reference')
})

test('first page separates the publisher strip, byline, affiliations and keyword list',()=>{
  const rows=['Contents lists available at ScienceDirect','Journal of Learning','journal homepage: www.example.org/journal','인공지능 시대의 학습 이론','Jane Leea iD, John Smithb,*','a 서울대학교 b 한국대학교','논문 정보','키워드:','학습 이론','인간-AI 상호작용','초록','연구 내용을 설명한다.']
  const page=sheet(rows.map((s,i)=>line(s,75+i*24)))
  const doc=readingDocument(page,page.text,layout)
  assert.equal(doc.title,rows[3])
  assert.equal(doc.journal,rows[1])
  assert.equal(doc.author,rows[4])
  assert.equal(doc.blocks[0].text,'주제어')
  assert.doesNotMatch(exportReading(doc,true),/논문 정보|키워드:/)
  assert.deepEqual(doc.affiliations,['a 서울대학교','b 한국대학교'])
  assert.ok(doc.info.includes(rows[2]))
  assert.equal(doc.blocks.find(b=>b.kind==='keywords')?.text,'키워드:\n학습 이론\n인간-AI 상호작용')
  assert.match(exportReading(doc,true),/^# 인공지능 시대의 학습 이론/)
  assert.match(exportReading(doc,true),/연구 내용을 설명한다/)
  assert.equal(readingDocument({...page,number:2},page.text,layout).journal,undefined)
})

test('running header separates journal, author and printed page without removing body numbers',()=>{
  const lines=[line('L. Yan and D. Gaševic´',12,8),line('Computers and Education: Artificial Intelligence 11 (2026) 100684',28,8),
    line('학습자는 다양한 전략을 선택한다.',130,12),line('2',787,8)]
  const page={...sheet(lines),number:2}
  const doc=readingDocument(page,page.text,layout)
  assert.equal(doc.running?.author,'L. Yan and D. Gašević'.normalize('NFC'))
  assert.equal(doc.running?.page,'2')
  assert.equal(doc.running?.journal,lines[1].text)
  assert.equal(doc.blocks.length,1)
  assert.equal(doc.blocks[0].text,lines[2].text)
  const normal=sheet([line('논문 정보',120,14,true),line('연구 방법을 설명한다.',210)])
  assert.match(exportReading(readingDocument(normal,normal.text,layout),true),/논문 정보/)
})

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
