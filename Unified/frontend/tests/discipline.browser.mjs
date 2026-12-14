// Run from frontend with Chrome and playwright-core. No account or PDF is used.
import {build} from 'esbuild'
import {createRequire} from 'node:module'
import {readFile} from 'node:fs/promises'
import assert from 'node:assert/strict'

const groups=JSON.parse(await readFile('../internal/provider/disciplines.json','utf8'))
const ids=groups.flatMap(g=>[g.id,...g.fields.map(f=>f.id)])
assert.equal(new Set(ids).size,ids.length)
const {chromium}=createRequire(import.meta.url)('playwright-core')
const bundle=await build({
  stdin:{contents:`
    import './src/styles.css'
    import {createRoot} from 'react-dom/client'
    import {useTranslation} from './src/Settings'
    function App(){
      const tr=useTranslation({id:'demo-paper',page:1,pages:3},false,err=>window.errors.push(String(err)),
        true,true,{privacy:false,ready:async()=>true})
      return <div className="app">{tr.settings}<span id="action">{tr.action}</span></div>
    }
    createRoot(document.getElementById('root')).render(<App/>)
  `,loader:'tsx',resolveDir:process.cwd()},
  bundle:true,jsx:'automatic',outfile:'fields.js',write:false
})
const browser=await chromium.launch({channel:'chrome'})
try{
  const page=await browser.newPage({viewport:{width:1150,height:785}})
  page.setDefaultTimeout(5000)
  const errors=[]
  page.on('pageerror',err=>errors.push(String(err)))
  await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><html lang="ko"><div id="root"></div></html>'}))
  const boot=async()=>{
    await page.goto('http://localhost/fields')
    await page.evaluate(()=>{
      window.calls=[]
      window.errors=[]
      window.go={main:{App:{
        ServiceStatus:async id=>({id,name:id==='chatgpt'?'ChatGPT':'Claude',installed:true,ready:true}),
        ReadingTranslation:async()=>({body:'',service:''}),ReadingPageNumbers:async()=>[],
        StartBookAuto:async(id,svc,opts)=>{window.calls.push(opts)},
        TranslationProgress:async()=>({id:'demo-paper',service:'chatgpt',running:false,whole:true,grouped:true,
          done:3,total:3,skipped:0,error:''})
      }}}
    })
    for(const f of bundle.outputFiles)if(f.path.endsWith('.css'))await page.addStyleTag({content:f.text})
    for(const f of bundle.outputFiles)if(f.path.endsWith('.js'))await page.addScriptTag({content:f.text})
    await page.waitForFunction(()=>document.querySelector('#action')?.textContent==='restored')
    await page.click('.translation-settings-trigger')
  }
  const stored=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('naranhi.translation.options')))
  const click=name=>page.getByRole('button',{name,exact:true}).click()
  const category=page.getByLabel('학문 분야',{exact:true})
  const field=page.getByLabel('세부 전공',{exact:true})
  const input=page.getByLabel('세부 전공 직접 입력',{exact:true})
  await boot()
  assert.equal(await category.inputValue(),'')
  assert.ok(await field.isDisabled())
  for(const g of groups){
    await category.selectOption(g.id)
    assert.equal(await field.inputValue(),'')
    assert.deepEqual(await field.locator('option').allTextContents(),['전체',...g.fields.map(f=>f.label),'직접 입력'])
    await field.selectOption(g.fields[0].id)
  }
  await category.selectOption('education')
  await field.selectOption('edpsych')
  if(process.env.NARANHI_FIELD_SCREENSHOT){
    await page.locator('dialog[open]').screenshot({path:process.env.NARANHI_FIELD_SCREENSHOT})
  }
  await click('설정 저장')
  await page.waitForFunction(()=>window.calls.length===1)
  assert.equal((await stored()).discipline,'edpsych')
  assert.equal(await page.evaluate(()=>window.calls[0].discipline),'edpsych')
  await boot()
  assert.equal(await category.inputValue(),'education')
  assert.equal(await field.inputValue(),'edpsych')
  assert.equal(await page.evaluate(()=>window.calls.length),0)
  await category.selectOption('medicine')
  assert.equal(await field.inputValue(),'')
  await click('설정 저장')
  assert.equal((await stored()).discipline,'medicine')
  await boot()
  await category.selectOption('social')
  await field.selectOption('custom')
  await input.fill('가'.repeat(61))
  await click('설정 저장')
  assert.equal((await stored()).discipline,'medicine')
  await input.fill('  문화심리학  ')
  await click('설정 저장')
  assert.equal((await stored()).specialty,'문화심리학')
  await boot()
  assert.equal(await field.inputValue(),'custom')
  assert.equal(await input.inputValue(),'문화심리학')
  await category.selectOption('custom')
  await input.fill('비교교육학')
  await click('설정 저장')
  assert.equal((await stored()).discipline,'custom')
  await boot()
  await category.selectOption('')
  await click('설정 저장')
  assert.deepEqual(await stored(),{source:'auto',target:'ko',glossary:''})
  assert.deepEqual([...errors,...await page.evaluate(()=>window.errors)],[])
  console.log('PASS',groups.length,'disciplines,',ids.length-groups.length,'subfields, independent selection, custom input, saved options and automatic default')
}finally{await browser.close()}
