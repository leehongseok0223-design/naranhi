import {build} from 'esbuild'
import {createRequire} from 'node:module'
import assert from 'node:assert/strict'
const {chromium}=createRequire(import.meta.url)('playwright-core')
const bundle=await build({stdin:{loader:'tsx',resolveDir:process.cwd(),contents:`
import {createRoot} from 'react-dom/client'
import Discover from './src/Discover'
import './src/styles.css'
Object.assign(window.go.main.App,{SearchWorks:async c=>{window.searched=c.query;return []},Suggest:async()=>{window.suggested=true}})
createRoot(document.getElementById("root")).render(<Discover close={()=>{}} privacy={false}/>)
`},bundle:true,jsx:'automatic',outfile:'test.js',write:false})
const browser=await chromium.launch({channel:'chrome'})
try{
 const p=await browser.newPage({viewport:{width:1080,height:680}})
 await p.setContent('<div id="root"></div>')
 for(const f of bundle.outputFiles)if(f.path.endsWith('.css'))await p.addStyleTag({content:f.text})
 await p.evaluate(()=>{window.go={main:{App:{}}}}); for(const f of bundle.outputFiles)if(f.path.endsWith('.js'))await p.addScriptTag({content:f.text})
 const dialog=p.locator('.discover')
 await dialog.waitFor({timeout:3000})
 if(process.argv[2])await p.screenshot({path:process.argv[2]+'/search.png'})
 const q=dialog.locator('input').first()
 await q.fill('학습')
 assert.doesNotMatch(await dialog.innerText(),/검색어 추천|AI 추천|self-regulated learning|기후변화|학습 분석|인공지능/)
 assert.equal(await p.evaluate(()=>window.searched),undefined)
 await q.press('Enter')
 await p.waitForFunction(()=>window.searched==='학습',null,{timeout:3000})
 assert.equal(await p.evaluate(()=>window.suggested),undefined)
}finally{await browser.close()}
