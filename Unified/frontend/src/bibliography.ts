import type {Metadata} from './bridge'
import type {Entry} from './catalogData'
import {entries,labels,normalize} from './researchData.ts'

export type RecordSource={meta:Metadata,source:string}
export type Proposal={item:Entry,next:Metadata,fields:(keyof Metadata)[],source:string,exact:boolean}
type Person={family?:string,given?:string,literal?:string}
type CSL={title?:string,author?:Person[],issued?:{'date-parts'?:number[][]},DOI?:string,
  'container-title'?:string,volume?:string,issue?:string,page?:string,'article-number'?:string}
const field=(v:unknown)=>typeof v==='string'||typeof v==='number'?String(v):''
const year=(v:string)=>v.match(/\b[12]\d{3}\b/)?.[0]??''
const key=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'')

export function searchTitles(items:Entry[]){
  const titles=new Map<string,string>()
  for(const item of items){
    const {title,doi}=normalize(item.meta)
    if(doi||item.id==='demo'||!title||title.length>500||/[_\\]|\.pdf$|^https?:/i.test(title))continue
    if(item.filename && title.toLowerCase()===item.filename.replace(/\.pdf$/i,'').toLowerCase())continue
    if(key(title).length>=6)titles.set(key(title),title)
  }
  return [...titles.values()]
}

function fromCSL(value:unknown):Metadata{
  const r=(value||{}) as CSL
  return normalize({title:field(r.title),authors:Array.isArray(r.author)?r.author.map(a=>
    field(a?.literal)||[field(a?.family),field(a?.given)].filter(Boolean).join(', ')).join('; '):'',
    doi:field(r.DOI),journal:field(r['container-title']),year:year(field(r.issued?.['date-parts']?.[0]?.[0])),
    volume:field(r.volume),issue:field(r.issue),pages:field(r.page)||field(r['article-number'])})
}

export async function readReferences(name:string,raw:string):Promise<RecordSource[]>{
  const ext=name.toLowerCase().split('.').pop()
  const text=raw.replace(/^\uFEFF/,'').trimStart()
  let rows:Metadata[]
  let source:string
  if(ext==='xml'){
    if(/<!DOCTYPE|<!ENTITY/i.test(text))throw Error('외부 선언이 없는 EndNote XML을 선택하세요.')
    const xml=new DOMParser().parseFromString(text,'application/xml')
    if(xml.querySelector('parsererror'))throw Error('EndNote XML 형식을 확인하세요.')
    source='EndNote XML'
    rows=Array.from(xml.querySelectorAll('records > record'),r=>{
      const get=(tag:string)=>r.querySelector(tag)?.textContent?.trim()??''
      return normalize({title:get('titles > title'),authors:Array.from(r.querySelectorAll('authors > author'),a=>a.textContent).join('; '),
        doi:get('electronic-resource-num'),year:year(get('dates > year')),journal:get('periodical > full-title')||get('secondary-title'),
        volume:get('volume'),issue:get('number'),pages:get('pages')||get('article-number')})
    })
  }else if(ext==='json'){
    source='CSL JSON'
    const data=JSON.parse(text)
    rows=(Array.isArray(data)?data:[data]).map(fromCSL)
  }else{
    const ris=ext==='ris'
    if(!ris && ext!=='bib' && ext!=='bibtex')throw Error('RIS, BibTeX, CSL JSON 또는 EndNote XML 파일을 선택하세요.')
    const {Cite}=await import('@citation-js/core')
    if(ris)await import('@citation-js/plugin-ris')
    else await import('@citation-js/plugin-bibtex')
    source=ris?'RIS':'BibTeX'
    rows=new Cite(text,{forceType:ris?'@ris/file':'@bibtex/text'}).data.map(fromCSL)
  }
  return rows.filter(m=>m.title||m.doi).map(meta=>({meta,source}))
}

// Never guess between duplicate identifiers, conflicting DOIs or similar titles.
// Title-only matches require an explicit selection in the review dialog.
export function propose(items:Entry[],records:RecordSource[]){
  const byDOI=new Map<string,RecordSource|null>(),byTitle=new Map<string,RecordSource|null>()
  for(const row of records){
    const doi=row.meta.doi.toLowerCase(),title=key(row.meta.title)
    if(doi)byDOI.set(doi,byDOI.has(doi)?null:row)
    if(title)byTitle.set(title,byTitle.has(title)?null:row)
  }
  const changes:Proposal[]=[]
  for(const item of items){
    const old=normalize(item.meta),doi=old.doi.toLowerCase()
    const match=doi?byDOI.get(doi):byTitle.get(key(old.title))
    if(!match || (!doi && old.year && match.meta.year && old.year!==match.meta.year))continue
    const next={...item.meta}
    const fields:(keyof Metadata)[]=[]
    for(const [k] of entries(labels)){
      if(old[k]||!match.meta[k])continue
      if(k==='doi'&&!/^10\.\d{4,9}\/\S+$/i.test(match.meta[k]))continue
      next[k]=match.meta[k]
      fields.push(k)
    }
    if(fields.length)changes.push({item,next,fields,source:match.source,exact:!!doi})
  }
  return changes
}
