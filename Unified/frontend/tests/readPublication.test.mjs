import test from 'node:test'
import assert from 'node:assert/strict'
import {maskPublication} from '../src/readPublication.ts'

// A new array item represents a hard layout boundary. PDF text can contain
// both several lines in one block and a separate block for each short row.
function check(blocks,expected){
  const result=maskPublication(blocks)
  assert.deepEqual(result.map(s=>s.length),blocks.map(s=>s.length))
  assert.deepEqual(result.flatMap(s=>s.split('\n')).map(s=>s.trim()).filter(Boolean),expected)
}

test('journal, page range and DOI disappear before splitting at abbreviation periods',()=>{
  check(['Intern. J. Comput.-Support. Collab. Learn (2023) 18:67–100\nhttps://doi.org/10.1234/example-023-12345-y',
    '🧠 A Study of Learning','Abstract','Students practiced for 10 minutes.'],
    ['🧠 A Study of Learning','Abstract','Students practiced for 10 minutes.'])
  check(['국제 학술지 （2023） 18권 1호, 67~100쪽','DOI: 10.1234/abc.567',
    'Journal 20 (2020) 1–24','https://doi.\u200borg/10.1234/ab\u00adcd','실험 결과'],['실험 결과'])
})

test('publication history and copyright in both languages',()=>{
  check(['Received: 17 June 2022 / Accepted: 19 February 2023 / Published online: 27 March 2023',
    '© The Author(s) 2023','접수: 2022년 6월 17일 / 승인: 2023년 2월 19일 / 온라인 출판: 2023년 3월 27일',
    '© 저자(들) 2023','게재 확정일: 2024. 2. 10.','Published online: March 27, 2023',
    '초록\n17명이 참가했다.'],['초록','17명이 참가했다.'])
})

test('identify contact names by adjacent email across blocks, not just letter case',()=>{
  check(['Results','The task ended.','✉ Alex Example','alex.example@example.org',
    'Extended author information available on the last page of the article','Springer',
    '예시 미라\n이메일: mira@example.org','저자에 관한 자세한 정보는 논문 마지막 페이지에 있습니다.','스프링거',
    'Another Study','Sam Example','sam@example.org','New findings.'],
    ['Results','The task ended.','Another Study','New findings.'])
  check(['✉ Alex Example  a.example@example.edu','Corresponding author: Mira Example (mira@example.org)',
    'Author affiliations and contact','Additional analysis.'],['Additional analysis.'])
})

test('ordinary prose, quotations, dates, names, headings and numbers are retained',()=>{
  const body=['How Students Learn','Alex Example explored this question.','Springer published the results in 2023.',
    '저자 정보는 실험 참가자에게 제공하지 않았다.','실험은 2023년 3월 27일에 시작했다.',
    'Students received 18 points.','Accepted responses were coded in 2023.',
    'Published online resources were helpful.','Copyright and Academic Writing',
    'A DOI is an identifier.','The score was 18:67.','Journal clubs (2023) were more popular.',
    'Several years (2020–2023) were studied.','This paper discusses the last page of the article.']
  check(body,body)
})

test('split PDF runs and merged Korean captions keep title and text',()=>{
  check(['Intern. J. Comput.-Support. Collab. Learn','(2023) 18:67–100',
    'https://doi.org/','10.1234/example-023-44567-y','Practice and Recall',
    'Received:','17 June 2022','Extended author information available',
    'on the last page of the article','Short practice improved recall.'],
    ['Practice and Recall','Short practice improved recall.'])
  check(['국제 컴퓨터 지원 협력학습 저널 (2023) 18:67–100 https://doi.org/10.1234/example-2020-xyz',
    '연습과 회상','짧게 연습하자 더 잘 기억했습니다.','* 예시 미라','저자에 관한 자세한 정보는 논문 마지막 페이지에 있습니다.'],
    ['연습과 회상','짧게 연습하자 더 잘 기억했습니다.'])
  check(['https://doi.org/10.1234/example-2020-xyz Learning in Groups',
    'Copyright law changed in 2023.','Accepted 10 participants in 2023.'],
    ['Learning in Groups','Copyright law changed in 2023.','Accepted 10 participants in 2023.'])
})

test('bylines split across text runs and publication dates arriving out of order',()=>{
  const article=['Practice and Recall','Abstract','The authors recruited 34 students.']
  for(const byline of [
    ['Míra Exemplár¹,² iD · Zoë Modèle¹ · Étienne Fictif¹,³ · Léa Síntesis⁴'],
    ['Míra Exemplár 1,2','· Zoë Modèle 1','· Étienne Fictif1,3 · Léa Síntesis4'],
    ['Míra Exemplár 1,2\niD · Zoë Modèle 1\n· Étienne Fictif 1,3 · Léa Síntesis4'],
    ['김나리¹ · 박연우² · 이다영³']
  ])check(['Vol.:(0123456789)','권:(0123456789)',article[0],...byline,
    'Received: 17 June 2022 / Accepted: 19 February 2023','© 저자 2023',...article.slice(1),
    '* Alex Example','alex@example.org','자세한 저자 정보는 논문 마지막 쪽에 수록되어 있음',
    '/ 온라인 출판일: 2023년 3월 27일','/ Published online: 27 March 2023'],article)
  const keep=['Data Science · Learning Theory','Míra Exemplár and Zoë Modèle taught the class.',
    'Keywords · Learning · Computer Science','문항 1 · 문항 2를 비교했다.','1 3']
  check(keep,keep)
})
