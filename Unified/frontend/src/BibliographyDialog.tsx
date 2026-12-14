import {useEffect,useRef,useState} from 'react'
import {reader} from './bridge'
import type {Entry} from './catalogData'
import {labels,normalize} from './researchData'
import {propose,readReferences,searchTitles,type Proposal,type RecordSource} from './bibliography'
import {CatalogDialog} from './CatalogTree'

declare module './bridge' {
  interface Reader {
    ZoteroPage(start:number):Promise<Metadata[]>
    LookupBibliography(doi:string):Promise<RecordSource>
  }
}

export default function BibliographyDialog({items,privacy,save,close}:{
  items:Entry[],privacy:boolean,save:(rows:Proposal[])=>Promise<void>,close:()=>void
}){
  const [busy,setBusy]=useState(false)
  const [saving,setSaving]=useState(false)
  const [includeTitles,allowTitles]=useState(false)
  const titles=searchTitles(items)
  const [message,report]=useState('')
  const [changes,preview]=useState<Proposal[]>([])
  const [checked,select]=useState<string[]>([])
  const file=useRef<HTMLInputElement>(null)
  const run=useRef(0)
  useEffect(()=>()=>{run.current++},[privacy])
  const ids=[...new Set(items.map(p=>normalize(p.meta).doi.toLowerCase()).filter(d=>/^10\.\d{4,9}\/\S+$/.test(d)))]
  async function load(kind:'zotero'|'file'|'online',input?:File){
    if(busy||saving||(kind==='online'&&privacy))return
    const token=++run.current
    setBusy(true);preview([]);select([]);report('서지 정보를 읽고 있습니다.')
    try{
      let records:RecordSource[]=[]
      let failures=0
      if(kind==='file'&&input){
        if(input.size>16*1024*1024)throw Error('16MB 이하로 나눠 내보낸 파일을 선택하세요.')
        records=await readReferences(input.name,await input.text())
      }else if(kind==='zotero'){
        for(let start=0;token===run.current;start+=100){
          const page=await reader.ZoteroPage(start)
          if(token!==run.current)return
          for(const m of page)if(m.title||m.doi)records.push({meta:normalize(m),source:'Zotero'})
          report('Zotero 개인 보관함 '+records.length+'건 읽음')
          if(page.length<100)break
        }
      }else{
        for(const doi of ids){
          if(token!==run.current)return
          report('공개 서지 조회 중 '+(records.length+failures+1)+' / '+ids.length)
          try{
            const row=await reader.LookupBibliography(doi)
            records.push({meta:normalize(row.meta),source:row.source})
          }catch{failures++}
        }
        if(includeTitles){
          const seen=new Set(records.map(r=>r.meta.doi.toLowerCase()))
          for(const [i,title] of titles.entries()){
            if(token!==run.current)return
            report('제목 조회 중 '+(i+1)+' / '+titles.length)
            try{
              const results=await reader.SearchWorks({title,query:'',author:'',journal:'',from:'',to:'',keyword:false,open:false,extended:false})
              for(const row of results??[]){
                const meta=normalize(row.meta)
                const doi=meta.doi.toLowerCase()
                if(!doi||seen.has(doi))continue
                seen.add(doi)
                records.push({meta,source:row.source||'공개 DB'})
              }
            }catch{failures++}
          }
        }
      }
      if(token!==run.current)return
      const found=propose(kind==='online'?items.filter(p=>p.meta.doi||(includeTitles&&titles.includes(normalize(p.meta).title))):items,records)
      preview(found)
      select(found.filter(x=>x.exact).slice(0,100).map(x=>x.item.id))
      report(records.length+'건 읽음 · '+(found.length?found.length+'편의 빈칸을 채울 수 있습니다.':'일치하는 서지 중 채울 빈칸이 없습니다.')+
        (failures?' 조회 실패 '+failures+'건':''))
    }catch{
      report(kind==='zotero'?'Zotero를 실행하고 설정 → 고급에서 이 컴퓨터의 다른 앱과 통신을 허용해 주세요.':
        '서지를 읽지 못했습니다. UTF-8로 내보낸 16MB 이하의 파일인지 확인하세요.')
    }finally{setBusy(false)}
  }
  async function apply(){
    setSaving(true)
    try{await save(changes.filter(x=>checked.includes(x.item.id)));close()}
    catch{report('저장하지 못했습니다. 보관함을 다시 열고 최신 서지와 비교하세요.')}
    finally{setSaving(false)}
  }
  return <CatalogDialog title="서지 가져오기" close={()=>{if(!saving)close()}}>
    <div className="ct-import">
      <p>현재 목록 {items.length}편과 비교합니다. 기존 입력은 유지하고 선택한 논문의 빈칸만 채웁니다.</p>
      <b>공개 학술 DB에서 찾기</b>
      <small>{privacy?'개인정보 보호 모드에서는 온라인 조회가 꺼집니다.':ids.length?'DOI '+ids.length+'건을 Crossref로 보내고 조회 실패 시 DataCite와 OpenAlex를 차례로 확인합니다.':
        titles.length?'DOI가 없습니다. 아래에서 제목 검색을 선택하세요.':'검색할 DOI나 제목이 없습니다. 서지 편집에서 먼저 논문 제목을 입력하세요.'}</small>
      {!!titles.length&&<label className="ct-title-opt">
        <input type="checkbox" checked={includeTitles} disabled={privacy||busy||saving} onChange={e=>allowTitles(e.target.checked)}/>
        DOI 없는 논문 제목 {titles.length}건도 Crossref·OpenAlex에서 검색
      </label>}
      {includeTitles&&<details><summary>전송할 제목 확인</summary><ol>{titles.map(t=><li key={t}>{t}</li>)}</ol></details>}
      <button className="primary" disabled={busy||saving||privacy||(!ids.length&&!(includeTitles&&titles.length))} onClick={()=>load('online')}>공개 DB에서 서지 조회</button>
      <b>내 컴퓨터에서 가져오기</b>
      <div className="ct-row">
        <button className="ct-soft" disabled={busy||saving} onClick={()=>load('zotero')}>Zotero 연결</button>
        <button className="ct-soft" disabled={busy||saving} onClick={()=>file.current?.click()}>서지 파일 열기</button>
        <input hidden type="file" ref={file} accept=".ris,.bib,.bibtex,.xml,.json" onChange={e=>{
          const f=e.target.files?.[0];e.target.value='';if(f)void load('file',f)
        }}/>
      </div>
      <small>Zotero 개인 보관함과 EndNote XML, RIS, BibTeX, CSL JSON 파일은 이 컴퓨터에서만 읽습니다.</small>
      {message&&<p role="status">{message}</p>}
      {!!changes.length&&<>
        <small>DOI 일치는 미리 선택됩니다. 제목 일치는 직접 확인하세요. 중복 후보는 제외합니다. 한 번에 최대 100편을 저장합니다.</small>
        <div className="ct-proposals">{changes.map(({item,next,source,fields,exact})=>
          <label key={item.id}>
            <input type="checkbox" checked={checked.includes(item.id)} disabled={saving||checked.length>=100&&!checked.includes(item.id)}
              onChange={e=>select(e.target.checked?[...checked,item.id]:checked.filter(id=>item.id!==id))}/>
            <span><b>{item.meta.title}</b><small>{source} · {exact?'DOI 일치':'제목 일치'} · {next.authors} {next.year}</small>
              {fields.map(k=><span key={k}>{labels[k]}　{next[k]}</span>)}</span>
          </label>)}</div>
      </>}
      <div className="ct-row ct-buttons"><div className="grow"/>
        <button disabled={saving} onClick={close}>{busy?'조회 중단':'닫기'}</button>
        <button className="primary" disabled={busy||saving||!checked.length} onClick={apply}>{checked.length}편 서지 저장</button>
      </div>
    </div>
  </CatalogDialog>
}
