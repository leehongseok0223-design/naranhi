import {test} from 'node:test'
import assert from 'node:assert/strict'
import {propose,readReferences,searchTitles} from '../src/bibliography.ts'

test('title search skips filenames, DOI records and repeated titles',()=>{
  const row=(title,doi='')=>({meta:{title,doi},filename:'My private paper.pdf'})
  assert.deepEqual(searchTitles([row('My private paper'),row('scan_001'),row('Already known','10.1234/x'),
    row('Learning and history'),row('Learning and history')]),['Learning and history'])
})
import {normalize} from '../src/researchData.ts'

test('DOI matches preserve edits and title matches require review',()=>{
  const item={id:'a',meta:normalize({title:'Study: one',authors:'Kim'})}
  const row={source:'Zotero',meta:normalize({title:'Study one',authors:'Lee',doi:'10.1234/a',year:'2024'})}
  const [candidate]=propose([item],[row])
  assert.deepEqual(candidate.fields,['year','doi'])
  assert.equal(candidate.exact,false)
  assert.equal(candidate.next.authors,'Kim')
  assert.deepEqual(propose([item],[row,row]),[])
  item.meta.year='2018'
  assert.deepEqual(propose([item],[row]),[])
  item.meta.doi='10.1234/b'
  assert.deepEqual(propose([item],[row]),[])
  item.meta.doi='10.1234/A'
  item.meta.year=''
  assert.equal(propose([item],[row])[0].exact,true)
  assert.deepEqual(propose([item],[row,row]),[])
})

test('CSL metadata is read without URL resolution and XML entities are rejected',async()=>{
  const [row]=await readReferences('paper.json','[{"title":"Reading","author":[{"family":"Kim","given":"Ji"}],"issued":{"date-parts":[[2021]]}}]')
  assert.equal(row.meta.authors,'Kim, Ji')
  assert.equal(row.meta.year,'2021')
  await assert.rejects(readReferences('unsafe.xml','<!DOCTYPE xml><xml/>'))
})
