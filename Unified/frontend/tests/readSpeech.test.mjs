import {test} from 'node:test'
import assert from 'node:assert/strict'
import {continuedSentence,pronunciation,speechText,spokenParts} from '../src/readSpeech.ts'

test('finish a sentence across pages without joining a new sentence, heading or list',()=>{
  assert.equal(continuedSentence('The teams learned','from each other.'),'The teams learned from each other.')
  assert.equal(continuedSentence('These ques-','tions matter.'),'These questions matter.')
  assert.equal(continuedSentence('Students inter','acted in groups.',true),'Students interacted in groups.')
  assert.equal(continuedSentence('They studied self-','regulation.'),'They studied self-regulation.')
  assert.equal(continuedSentence('연구에 참여한 학생들은 모두','협력했다.'),'연구에 참여한 학생들은 모두 협력했다.')
  assert.equal(continuedSentence('이','이 프로그램은 사용하기 쉽다.'),'이 프로그램은 사용하기 쉽다.')
  for(const [a,b] of [['A complete sentence.','from here.'],['They worked','Results'],['The question','RQ2) How?'],
      ['Results','iii) practice.'],['우리는','1) 정리했다.'],['Methods','The method was simple.']]){
    assert.equal(continuedSentence(a,b),undefined)
  }
})

test('PDFium, reflowed text and soft hyphens join words in the speech copy',()=>{
  for(const join of ['-\n','-\r\n','‐\n','- ','\u00ad','\u00ad\n','\u0002','\u0002\n','\u0002 ']){
    assert.equal(speechText('Two research ques'+join+'tions guided this investigation.'),'Two research questions guided this investigation.')
    assert.equal(speechText('com'+join+'puter-supported learn'+join+'ing'),'computer-supported learning')
  }
  assert.equal(speechText('self-regulation and self-\nregulation, Computer\u0002 Supported, co-\nregulation.'),'self-regulation and self-regulation, Computer-Supported, co-regulation.')
  assert.equal(speechText('pre- and post-test measurements'),'pre- and post-test measurements')
  assert.equal(speechText('The results    . 왜일까    ?'),'The results. 왜일까?')
})

test('speak research questions and list numbers in the reading language',()=>{
  for(const [text,expected] of [
    ['Questions: RQ1) What changed? and RQ2) When?','Questions: research question one, What changed? and research question two, When?'],
    ['The contributions are: i) design; ii) results; and iii) a description.','The contributions are: first, design; second, results; and third, a description.'],
    ['Groups: 1) support, 2) practice, and 3) no support.','Groups: first, support, second, practice, and third, no support.'],
    ['RQ1) 무엇인가? RQ2) 언제인가?','첫 번째 연구 질문, 무엇인가? 두 번째 연구 질문, 언제인가?'],
    ['i) 수업, ii) 연구 및 iii) 평가','첫째, 수업, 둘째, 연구 및 셋째, 평가'],
    ['(1) 읽기, (2) 쓰기, (3) 말하기','첫째, 읽기, 둘째, 쓰기, 셋째, 말하기'],
    ['1. Introduction\n2. Methods','First, Introduction\nsecond, Methods'],
    ['① 확장 ② 점검','첫째, 확장 둘째, 점검']
  ]){
    assert.equal(pronunciation(text,'auto'),expected)
  }
})
test('statistics, dates, quantities and ordinary Roman letters remain intact',()=>{
  for(const s of ['Students (n = 71) enrolled in 2023.','등록한 학생들(n=71)을 대상으로 했다.',
    'At 3.14 meters, 12 students stopped.','See Equation (1) for details.','Table 1. New results.',
    'The intervention group (n = 3) scored 2.5.','Students (group 2) took the test.','Section IV follows.']){
    assert.equal(pronunciation(s,'auto'),s)
  }
})

test('spell uppercase abbreviations, leaving ordinary titles intact',()=>{
  assert.equal(pronunciation('The result (RESPE) was clear.','en'),'The result (R E S P E) was clear.')
  assert.equal(pronunciation('학생들은 (RESPE)와 SRL을 비교했다.','ko'),'학생들은 (알 이 에스 피 이)와 에스 알 엘을 비교했다.')
  assert.equal(pronunciation('（RESPE）','ko'),'（알 이 에스 피 이）')
  assert.equal(pronunciation('RESULTS AND DISCUSSION','en'),'RESULTS AND DISCUSSION')
  assert.equal(pronunciation('ABSTRACT','en'),'ABSTRACT')
})

test('split only the expanded audio copy, keeping the last word and all letters',()=>{
  for(const lang of ['en','ko']){
    const text='students '.repeat(30)+'(RESPE) '+'more SRL '.repeat(35)+'finished.'
    const parts=spokenParts(text,lang)
    assert.ok(parts.length>=3&&parts.every(p=>p.length<=280))
    assert.equal(parts.join(' '),pronunciation(text,lang))
    assert.ok(parts.some(p=>p.includes(lang==='en'?'(R E S P E)':'(알 이 에스 피 이)')))
    assert.ok(parts.at(-1).endsWith('finished.'))
  }
  const long='가'.repeat(279)+'𠮷'+'a'.repeat(820)
  const parts=spokenParts(long,'ko')
  assert.equal(parts.join(''),long)
  assert.ok(parts.every(p=>p.length<=280&&p.isWellFormed()))
})
