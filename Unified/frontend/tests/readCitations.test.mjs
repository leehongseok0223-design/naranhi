import test from 'node:test'
import assert from 'node:assert/strict'
import {maskCitations} from '../src/readCitations.ts'

// Only the interpolated parts should be masked. Test the exact range, not
// just the words remaining after whitespace normalization.
function check(parts,...marks){
  const input=String.raw({raw:parts},...marks)
  const expected=String.raw({raw:parts},...marks.map(m=>' '.repeat(m.length)))
  const output=maskCitations(input)
  assert.equal(output.length,input.length)
  assert.equal(output,expected)
}

test('APA markers, page locators and wrapped author lists stay aligned with PDF runs',()=>{
  check`📝 Results ${'(Kim, 2022; Smith et al., 2020)'}. Next ${'(Park & Lee 2019, pp. 1–4)'}! 🔎`
  check`Earlier work ${'(García, 1998a, 1998b;\nO’Neil et\r\nal., 2020, p. 4)'} supports this.`
  check`연구 결과${'(김철수 외, 2019)'}와 후속 연구${'(홍길동, 2020)'}가 일치한다.`
  check`논의${'(정하늘 외 2인, 2021; Smith, Jones, & Lee, 2019)'}가 이어졌다.`
  check`검토 결과 ${'（김철수 등，\n2019； Park & Lee, 2020）'}.`
})

test('narrative citations keep the subject, attribution and actual quotation',()=>{
  check`Smith ${'(2020)'} found a difference. Kim et al.\n${'(2021a)'} agreed.`
  check`홍길동${'(2020)'}은 “독서가 중요하다.”라고 말했다. 김철수 외 ${'(2019)'}도 동의했다.`
  check`“Quotes (even 2019) are part of the text” ${'(Kim, 2022)'}.`
})

test('numeric citations, superscript footnotes and adjacent punctuation',()=>{
  check`Evidence${'[1, 3–5]'} and more ${'[12-16]'}${'[24]'}. 다음${'[1,\n 2, 6–9]'}.`
  check`연구${'¹'}에 따르면 그렇다.${'²³'} “Exactly.”${'⁴'} Further work${'¹,²'} followed.`
})

test('literal years, statistics, intervals, units and exponents are spoken',()=>{
  check`2020 (2021) [2022] 2019–2024. 조사 연도 (2020) 및 기간 (2019년부터 2020년까지).`
  check`In (2020), the survey (2023) recorded (n = 40), p = .025 and 95% CI [1, 3].`
  check`0.05, [0, 1], [1.2, 3.4], x[1], n = 42, (1), (3–5), (N = 2020).`
  check`R² = .91, χ²(3), x² + y³, (a + b)², sin² x, 10⁻³, 3.14², E=mc², 2 cm², 1 m³, ¹⁴C.`
  check`The date (2020), (In 2021), (Year 2022), (가을 2023) and (2024) remain.`
  check`“A whole sentence.” (as reported by Kim, 2018) and (Lee, 2020; n = 15) remain.`
})

test('line-end hyphens in author names affect matching only',()=>{
  for(const join of ['-\n','-\r\n','‐\n','- ','\u0002','\u0002\n','\u0002 ','\u00ad','\u00ad\n']){
    const name='Had'+join+'win'
    check`Results ${'('+name+' & Oshige,2011 )'}. In this sense, they agreed.`
    check`효과가 있었다${'（'+name+' et al., 2017; Järvelä et al., 2014）'}.`
    assert.equal(maskCitations(name+' (2011) found a result.'),name+' '+' '.repeat('(2011)'.length)+' found a result.')
    const literal='A ques'+join+'tion (n = 2011) and (pre'+join+'test results, 2011).'
    assert.equal(maskCitations(literal),literal)
  }
})
