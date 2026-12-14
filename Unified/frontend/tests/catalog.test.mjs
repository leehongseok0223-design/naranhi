import test from 'node:test'
import assert from 'node:assert/strict'
import {
  parseFolders, parseOrganization, parseReading, parseGroups,
  folderRows, fileIn, includesPaper, removeFolder, setFolder, splitTags, readPercent, storage,
  paperList, candidates, parseLayout,defaultLayout,columnWidths,minimum,moveColumn
} from '../src/catalogData.ts'

const folders=[
  {id:'first',name:'AI'},
  {id:'second',name:'AI 수업',parentID:'first'},
  {id:'third',name:'수학 수업',parentID:'second'},
  {id:'fourth',name:'동기'}
]
function paper(id,title,doi,year){
  return {
    id,title,filename:id+'-old.pdf',page:8,pages:10,bytes:1024,
    meta:{title,authors:'Kim; Lee',doi,year,journal:'교육 저널'},
    reading:parseReading('',10),organization:parseOrganization('')
  }
}

test('column preferences restore only known keys and preserve measured widths',()=>{
  const base=defaultLayout()
  assert.deepEqual(parseLayout('{bad'),base)
  assert.deepEqual(parseLayout('{"columns":["title","title"],"widths":{"read":-3,"extra":4},"panes":[1,2],"sort":"__proto__"}'),base)
  const custom={...base,columns:moveColumn(base.columns,'authors','year'),widths:{journal:281},panes:[234,317],sort:'journal',reverse:true}
  assert.deepEqual(custom.columns,['title','journal','year','authors','read'])
  assert.deepEqual(parseLayout(JSON.stringify(custom)),custom)
  for(const n of [300,900,1300]){
    const sizes=columnWidths(custom,n)
    assert.equal(sizes.journal,281)
    assert.ok(custom.columns.every(k=>sizes[k]>=minimum[k]))
    assert.ok(Object.values(sizes).reduce((a,b)=>a+b,0)>=n)
  }
})

test('sort journal and year in either direction with missing fields last',()=>{
  const a=paper('a','A','','2010'), b=paper('b','B','','2018'), c=paper('c','C','','')
  a.meta.journal='Academic'
  b.meta.journal='Studies'
  c.meta.journal=''
  assert.deepEqual(paperList([b,c,a],'','journal'),[a,b,c])
  assert.deepEqual(paperList([c,a,b],'','journal',true),[b,a,c])
  assert.deepEqual(paperList([c,a,b],'','year',true),[a,b,c])
  assert.deepEqual(paperList([c,a,b],'','year'),[b,a,c])
})

test('nested membership, deduplication, moving and promoting children',()=>{
  const rows=folderRows(folders)
  const top=rows.find(f=>f.id==='first')
  assert.deepEqual([...top.descendants],['first','second','third'])
  assert.equal(rows.find(f=>f.id==='third').path,'AI / AI 수업 / 수학 수업')
  let p=paper('1','AI and Learning','','2022')
  assert.equal(includesPaper(p,null),true)
  p.organization=fileIn(p.organization,'third')
  assert.equal(includesPaper(p,top),true)
  p.organization=fileIn(fileIn(p.organization,'first'),'first')
  assert.deepEqual(p.organization.folderIDs,['third','first'])
  assert.equal([p].filter(row=>includesPaper(row,top)).length,1)
  p.organization=fileIn(p.organization,'fourth',true)
  assert.deepEqual(p.organization.folderIDs,['fourth'])
  assert.deepEqual(fileIn(p.organization,'').folderIDs,[])
  assert.equal(removeFolder(folders,'second').find(f=>f.id==='third').parentID,'first')
  assert.equal(setFolder(folders,{id:'second',name:'언어',parentID:'fourth'}).find(f=>f.id==='second').parentID,'fourth')
  assert.throws(()=>setFolder(folders,{id:'first',name:'AI',parentID:'third'}))
  assert.throws(()=>setFolder(folders,{id:'new',name:' ａｉ '}))
  assert.throws(()=>parseFolders('[{"id":"a","parentID":"a","name":"A"}]'))
})

test('explicit reading state and tags are independent from last displayed page',()=>{
  const p=paper('one','Introduction','','2020')
  assert.equal(readPercent(p),0)
  p.reading=parseReading('{"readPages":[0,10,10,1,3,11]}',p.pages)
  assert.deepEqual(p.reading.readPages,[1,3,10])
  assert.equal(readPercent(p),30)
  assert.deepEqual(splitTags(' AI,진로，ai, 진로, ,교육'),['ai','진로','교육'])
  assert.equal(storage(2048),'2 KB')
  assert.throws(()=>parseReading('{"readPages":[1.5]}',10))
  assert.throws(()=>parseOrganization('{"folderIDs":"not an array","tags":[]}'))
})

test('search, sorting and duplicate suggestions include DOI and normalized titles',()=>{
  const a=paper('a','AI & Self-Regulation','https://doi.org/10.0000/A','2020')
  const b=paper('b','다른 제목','10.0000/a','2024')
  const c=paper('c','AI Self Regulation','','2021')
  const rows=[a,b,c]
  a.organization.tags=['심리']
  assert.deepEqual(paperList(rows,'심리 Kim 2020','recent'),[a])
  assert.deepEqual(paperList(rows,'b-old.PDF','year'),[b])
  assert.deepEqual(paperList(rows,'교육','year'),[b,c,a])
  assert.deepEqual(rows,[a,b,c])
  const matches=candidates(rows)
  assert.deepEqual(matches.get('a'),['DOI','제목'])
  assert.deepEqual(matches.get('b'),['DOI'])
  assert.deepEqual(matches.get('c'),['제목'])
  const groups=JSON.stringify([{primary:'b',ids:['a','b','c']}])
  assert.deepEqual(parseGroups(groups,new Set(['a','b'])),[{primary:'b',ids:['a','b']}])
  assert.deepEqual(parseGroups(groups,new Set(['a','c'])),[])
  assert.throws(()=>parseGroups('[{"primary":"a","ids":["b"]}]',new Set(['a','b'])))
})
