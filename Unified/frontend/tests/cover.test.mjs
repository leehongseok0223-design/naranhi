import test from 'node:test'
import assert from 'node:assert/strict'
import {isScannedCover} from '../src/cover.ts'

const page={number:1,image:'scan',lines:[],text:'Handbook of Assessment\nSecond Edition\nEdited by A. R. Smith and M. J. Lee'}
const translation='제2판\n평가 핸드북\n편집자 A. R. Smith'

test('retains a cover with hidden OCR or a translation stored separately from the page',()=>{
  assert.equal(isScannedCover({...page,scanned:true,lines:[{}]},'garbled'),true)
  assert.equal(isScannedCover({...page,text:''},translation),true)
  assert.equal(isScannedCover({...page,text:'Workbook\nUniversity Press'},''),true)
})

test('requires an image, a scanned first page and independent book cues',()=>{
  for(const patch of [{image:''},{number:2},{lines:[{}]},{text:'Handbook Handbook'},{text:'Edited by the editors'},{text:''}])
    assert.equal(isScannedCover({...page,...patch},''),false)
})

test('article front matter, body text and extended OCR stay in the regular reader',()=>{
  for(const excerpt of ['Abstract','Keywords','Introduction','This study examines a handbook.','초록','본 연구','Chapter 1',
    'Students shared their work. They reviewed each response.','word '.repeat(105),'data\n'.repeat(25)])
    assert.equal(isScannedCover({...page,text:page.text+'\n'+excerpt},translation),false,excerpt)
})
