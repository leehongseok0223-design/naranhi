import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {folderRows,includesPaper} from '../src/catalogData.ts'

// Node needs the .ts extension for the two imports Vite resolves at runtime.
const hooks=registerHooks({resolve(path,context,next){
  return next(['./catalogData','./researchData'].includes(path)?path+'.ts':path,context)
}})
const {preview,differences,inverse}=await import('../src/organize.ts')
hooks.deregister()

const paper=(id,folderIDs=[])=>({
  id,meta:{title:'연구 '+id,authors:'Kim',year:'2025',journal:'Learning',doi:''},
  organization:{folderIDs,tags:['읽을 것']},memo:'보관 중인 메모'
})
const plan=(...changes)=>({summary:'폴더 정리',changes})
const path=['교육·학습 연구','독서 시간과 기억 회상']

test('chat builds nested folders once and only files selected papers in the leaves',()=>{
  const papers=[paper('a'),paper('b'),paper('c')]
  const folders=[]
  const batch=preview(plan({id:'a',folderPath:path},{id:'b',folderPath:path},
    {id:'c',folderPath:[path[0],'문해력']}),papers,folders,true)
  const [root,leaf,other]=batch.after
  assert.equal(batch.after.length,3)
  assert.equal(root.name,path[0])
  assert.equal(leaf.name,path[1])
  assert.equal(leaf.parentID,root.id)
  assert.equal(other.parentID,root.id)
  assert.deepEqual(batch.edits.map(e=>e.after.organization.folderIDs),[[leaf.id],[leaf.id],[other.id]])
  assert.deepEqual(differences(batch.edits[0],batch.after),['폴더  없음 → 교육·학습 연구 / 독서 시간과 기억 회상'])
  const rows=folderRows(batch.after)
  assert.ok(includesPaper(batch.edits[0].after,rows.find(f=>f.id===root.id)))
  assert.equal(includesPaper(batch.edits[0].after,null),false)
  assert.deepEqual(folders,[])
  assert.deepEqual(papers,[paper('a'),paper('b'),paper('c')])
  const undo=inverse(batch)
  assert.deepEqual(undo.after,[])
  assert.deepEqual(undo.edits[0].after.organization,papers[0].organization)
  assert.deepEqual(inverse(undo),batch)
})

test('chat reuses normalized paths, keeps current memberships and is idempotent',()=>{
  const folders=[{name:'기존',id:'prior'},{name:'AI',id:'root'},{name:'연구',id:'leaf',parentID:'root'}]
  const p=paper('a',['prior'])
  const proposal=plan({id:'a',folderPath:['ａｉ','연구'.normalize('NFD')]})
  const batch=preview(proposal,[p],folders,true)
  const {after}=batch.edits[0]
  assert.deepEqual(batch.after,folders)
  assert.deepEqual(after,{meta:p.meta,memo:p.memo,organization:{tags:p.organization.tags,folderIDs:['prior','leaf']}})
  assert.deepEqual(preview(proposal,[{...p,...after}],batch.after,true).edits,[])
  assert.deepEqual(preview(plan({id:'a',folderIDs:['leaf']}),[p],folders,true).edits,batch.edits)
  assert.deepEqual(preview(plan(),[p],folders,true),{before:folders,after:folders,edits:[]})
  const created=preview(plan({id:'a',newFolder:'추가'}),[p],folders,true)
  assert.deepEqual(created.edits[0].after.organization.folderIDs,['prior',created.after.at(-1).id])
})

test('folder requests reject unrelated edits, invalid paths and out-of-scope papers as a whole',()=>{
  const folders=[{name:'기존',id:'prior'},{name:'분류',id:'other'}]
  const papers=[paper('a',['prior']),paper('b')]
  const valid={id:'b',folderPath:path}
  for(const change of [
    {...valid,id:'outside'}, {...valid,title:'수정'}, {...valid,memo:'메모'}, {...valid,addTags:['추가']},
    {...valid,removeTags:['읽을 것']}, {...valid,newFolder:'다른 폴더'}, {...valid,folderIDs:['prior']},
    {id:'b'},{id:'b',folderIDs:[]},{id:'b',folderIDs:['missing']},{id:'b',folderIDs:['prior','other']},
    ...[[],['a','b','c','d','e','f'],[''],[' a'],['a '],['.'],['..'],['．．'],['a／b'],['a/b'],
      ['a\\b'],['x\n'],['한'.repeat(101)],['a\u202eb'],[42],['a','Ａ'],['부모','기존'],'bad'].map(folderPath=>({id:'b',folderPath}))
  ]){
    assert.throws(()=>preview(plan({id:'a',newFolder:'새 폴더'},change),papers,folders,true),JSON.stringify(change))
  }
  assert.throws(()=>preview(plan(valid,valid),papers,folders,true))
  assert.deepEqual(papers,[paper('a',['prior']),paper('b')])
  assert.equal(folders.length,2)
})

test('the explicit organization tab retains metadata, tag, memo and folder replacement edits',()=>{
  const folders=[{name:'기존',id:'prior'}]
  const p=paper('a',['prior'])
  const batch=preview(plan({id:'a',newFolder:'새 폴더',addTags:['연구'],removeTags:['읽을 것'],
    journal:'Journal',memo:'추가'}),[p],folders)
  const {after}=batch.edits[0]
  assert.deepEqual(after.organization,{tags:['연구'],folderIDs:[batch.after[1].id]})
  assert.equal(after.meta.journal,'Journal')
  assert.equal(after.memo,p.memo+'\n\n추가')
  assert.deepEqual(preview(plan({id:'a',folderIDs:[]}),[p],folders).edits[0].after.organization.folderIDs,[])
  assert.deepEqual(p,paper('a',['prior']))
})
