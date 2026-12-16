// Run with node --test Tests/releases.test.cjs, without a GitHub token or network.
const test = require('node:test')
const assert = require('node:assert/strict')
const {readFileSync} = require('node:fs')
const {runInNewContext} = require('node:vm')

const script = readFileSync(require.resolve('../releases.js'), 'utf8')
const repo = 'leehongseok0223-design/naranhi'
const api = 'https://api.github.com/repos/'+repo
const win = 'Naranhi-Unified-Windows-x64.exe'
const mac = 'Naranhi-Unified-Mac.zip'

function release(id, files, tag_name='v2.0.'+id) {
  return {id, tag_name, assets:files.map(([name,download_count,extra])=>({
    name, download_count, size:100, state:'uploaded',
    browser_download_url:'https://github.com/'+repo+'/releases/download/'+tag_name+'/'+name,
    ...extra
  }))}
}

async function render(pages, stars=0) {
  const date = {hidden:false}
  const stats = ['total','windows','mac','stars'].map(stat=>({dataset:{stat},textContent:'snapshot'}))
  const document = {
    querySelectorAll:selector=>selector==='[data-stat]' ? stats : [],
    querySelector:selector=>selector==='.stats-date' ? date : {},
    createDocumentFragment:()=>({childElementCount:5})
  }
  const requests = []
  async function fetch(url, options) {
    requests.push([url,options.credentials])
    const page = Number(new URL(url).searchParams.get('page') || 1)
    const data = url===api ? {stargazers_count:stars} : pages[page-1]
    return data ? {ok:true,json:()=>data} : {ok:false,status:403}
  }
  await runInNewContext(script,{document,fetch})
  // Statistics load independently of the installer links and checksums.
  await new Promise(resolve=>setImmediate(resolve))
  return {values:stats.map(n=>n.textContent), updated:date.hidden, requests}
}

test('counts only released Windows and Mac packages, including older ZIP formats',async()=>{
  const {values,updated,requests} = await render([[
    release(1,[[win,1000],[mac,100],['SHA256.txt',80],['Naranhi-Linux.deb',99]]),
    release(2,[['Naranhi-Windows-x64.zip',11],['Naranhi-Mac.zip',4]],'v1.15'),
    release(3,[['Naranhi-Unified-Windows-x64.zip',9],[mac,3,{state:'new'}]]),
    release(4,[[win,50,{browser_download_url:'https://example.org/other.exe'}]]),
    {...release(5,[[mac,50]]),draft:true}, {...release(6,[[win,40]]),prerelease:true}
  ]])
  assert.equal(updated,true)
  assert.deepEqual(values,['1,124','1,020','104','0'])
  assert.deepEqual(requests,[[api+'/releases?per_page=100','omit'],[api,'omit']])
})

const first = Array.from({length:100},(_,i)=>release(i+1,[[win,10],[mac,1]]))
test('follows pages without counting a release twice at the boundary',async()=>{
  const result = await render([first,[first.at(-1),release(101,[[mac,1]])]],1234)
  assert.deepEqual(result.values,['1,101','1,000','101','1,234'])
  assert.equal(result.requests.length,3)
})

test('keeps the dated snapshot on rate limits, repeated pages or incomplete data',async()=>{
  const missingWindows = release(1,[[mac,7]])
  const invalidCount = release(2,[[win,-5],[mac,2]])
  for (const {pages,stars} of [
    {pages:[first]},
    {pages:[first,first]},
    {pages:[[]]},
    {pages:[[missingWindows]]},
    {pages:[[invalidCount]]},
    {pages:[first.slice(0,2)],stars:null}
  ]) {
    const result = await render(pages,stars)
    assert.equal(result.updated,false)
    assert.deepEqual(result.values,Array(4).fill('snapshot'))
  }
})
