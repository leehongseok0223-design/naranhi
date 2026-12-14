import test from 'node:test'
import assert from 'node:assert/strict'
import {
  bibtex, duplicateIds, formatAPA, inspect, link, newDraft, normalize,
  parseDrafts, parseEvidence, renderDraft, ris, sourceFor, verified,
} from '../src/researchData.ts'
import { ResearchQueue } from '../src/researchQueue.ts'

const meta = { title: 'Reading time?', authors: 'Kim, Ji-Min\n이정민', year: '2026', journal: 'Education & AI',
  volume: '24', issue: '2', pages: '1 - 8', doi: 'https://doi.org/10.1001/example' }
const paper = { id: 'abc123', meta, evidence: { verified: inspect(meta).fingerprint, result: '첫 결과' }, memo: '메모' }

test('APA names, abbreviations, article links and review invalidation', () => {
  assert.deepEqual(formatAPA(meta), {
    citation: '(Kim & 이정민, 2026)',
    reference: 'Kim, J.-M., & 이정민. (2026). Reading time? Education & AI, 24(2), 1–8. https://doi.org/10.1001/example',
  })
  assert.equal(formatAPA({...meta, authors:'Kim, J.; 박가영; Lee, J.'}).citation, '(Kim et al., 2026)')
  assert.equal(verified(paper), true)
  assert.equal(verified({...paper, meta:{...meta, year:'2024'}}), false)
  assert.deepEqual(inspect({...meta, title:'', year:'26', doi:'https://doi.org/foo'}).missing, ['논문 제목', '발행 연도', 'DOI'])
  assert.equal(normalize(meta).authors,'Kim, Ji-Min; 이정민')
  assert.deepEqual(duplicateIds([paper, {...paper, id:'copy', meta:{...meta, doi:'10.1001/EXAMPLE'}}]), new Set(['abc123','copy']))
})

test('RIS/BibTeX escape pasted content and export bibliographic fields only', () => {
  const mixed = {...meta, title: 'Title\nER  - injected {A} \\ \u0025a & b', memo:'private memo'}
  const records = ris([mixed])
  assert.equal((records.match(/^ER  -/gm) ?? []).length, 1)
  assert.equal((records.match(/^AU  -/gm) ?? []).length, 2)
  assert.match(records,/SP  - 1\r\nEP  - 8/)
  const bib = bibtex([mixed,meta])
  assert.ok(bib.includes('\\textbraceleft{}A\\textbraceright{}'))
  assert.ok(bib.includes('pages = {1--8}'))
  assert.ok(bib.includes('@article{Kim2026v2,'))
  assert.ok(!records.includes('private memo') && !bib.includes('private memo'))
  assert.ok(bibtex([{...meta,pages:'Article 123'}]).includes('eid = {123}'))
})

test('legacy fields survive verification and older generated manuscripts still open', () => {
  const stored = parseEvidence(JSON.stringify({ result:'첫 결과',custom:'추가 기록',verified:'' }))
  const next = { ...stored, verified:inspect(meta).fingerprint }
  assert.equal(next.result,'첫 결과')
  assert.equal(next.custom,'추가 기록')
  const source = sourceFor({...paper,evidence:next})
  const previous = link(newDraft('문헌 고찰'),source)
  previous.title = '선행 연구 비교'
  previous.sections[3].body = source.marker + '\n저장한 표시　[PDF 3쪽] 발췌\n연구 메모　메모'
  const [draft] = parseDrafts(JSON.stringify([previous]))
  assert.deepEqual(draft,previous)
  const output = renderDraft(draft).output
  assert.ok(output.includes('메모') && output.includes('[PDF 3쪽] 발췌') && output.includes('참고문헌'))
  assert.ok(!output.includes('첫 결과') && !output.includes('추가 기록'))
})

test('draft citations resolve by ID, update, deduplicate and disappear when removed', () => {
  const source = sourceFor(paper)
  const draft = link(newDraft('연구 논문'), source)
  draft.sections[1].body = source.marker + ' ' + source.marker
  const reopened = parseDrafts(JSON.stringify([draft]))[0]
  assert.deepEqual(renderDraft(reopened).refs, [source])
  assert.ok(renderDraft(reopened, true).output.includes('## 참고문헌'))
  assert.ok(!renderDraft(reopened).invalid)
  const updated = sourceFor({...paper, meta:{...meta,year:'2025'}})
  const changed = link(reopened, updated)
  assert.ok(!renderDraft(changed).output.includes('2026'))
  changed.sections[1].body = ''
  assert.equal(renderDraft(changed).refs.length, 0)
  changed.sections[1].body = '⟦broken⟧'
  assert.ok(renderDraft(changed).invalid)
})

test('invalid storage fails closed instead of being overwritten', () => {
  for (const raw of ['{}','null','[]','bad','[{"title":""}]']) assert.throws(() => parseDrafts(raw))
  for (const raw of ['[]','null','bad','{"result":{}}']) assert.throws(() => parseEvidence(raw))
})

test('slow saves coalesce by paper and retain failed edits for retry', async () => {
  const queue = new ResearchQueue()
  let release
  const wait = new Promise(resolve => {release = resolve})
  const writes = []
  const first = queue.put('A', async () => {await wait; writes.push(1)})
  queue.put('B', async () => writes.push('other'))
  queue.put('A', async () => writes.push(2))
  queue.put('A', async () => writes.push(3))
  release()
  await first
  assert.deepEqual(writes,[1,3,'other'])
  let attempted = 0
  await assert.rejects(queue.put('C',async () => {if (!attempted++) throw Error('full')}))
  await queue.flush()
  assert.equal(attempted,2)
})

test('a bad title does not block another draft; immediate edits after a flush are kept', async () => {
  const queue = new ResearchQueue()
  const saved = []
  queue.flush()
  const failure = queue.put('bad-title', async () => { throw Error('title') })
  queue.put('writing', async () => saved.push('latest draft'))
  await assert.rejects(failure)
  await queue.put('bad-title', async () => saved.push('fixed title'))
  assert.deepEqual(saved, ['latest draft', 'fixed title'])
})
