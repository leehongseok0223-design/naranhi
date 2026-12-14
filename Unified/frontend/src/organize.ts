import type {Metadata} from './bridge'
import {folderRows,splitTags} from './catalogData'
import type {Entry,Folder} from './catalogData'
import {labels} from './researchData'

type EditState=Pick<Entry,'meta'|'organization'|'memo'>
type Edit={id:string,before:EditState,after:EditState}
export type Batch={before:Folder[],after:Folder[],edits:Edit[]}
type Suggestion={id:string,addTags?:string[],removeTags?:string[],folderIDs?:string[],newFolder?:string,folderPath?:string[],memo?:string}
 & Partial<Pick<Metadata,'title'|'authors'|'journal'|'year'|'doi'>>
export type Plan={summary:string,changes:Suggestion[]}
declare module './bridge' {
  interface Reader {
    PlanOrganization(input:{service:ServiceID,instruction:string,foldersOnly?:boolean,folders:{id:string,name:string}[],items:ReturnType<typeof describe>[]}):Promise<Plan>
    ApplyOrganization(batch:Batch):Promise<void>
  }
}

export function describe(p:Entry) {
  const {title,authors,journal,year,doi}=p.meta
  return {id:p.id,title,authors,journal,year,doi,...p.organization}
}

function check(valid:unknown):asserts valid {
  if(!valid)throw Error('분류할 논문과 폴더 경로를 다시 확인해 주세요.')
}

// Match the manual editor's name rules. A name found under another parent
// must not silently move that folder or file a paper under the wrong branch.
const key=(name:string)=>name.normalize('NFKC').trim().toLocaleLowerCase()
function ensurePath(path:string[],folders:Folder[]):string{
  check(Array.isArray(path)&&path.length>=1&&path.length<=5)
  const used=new Set<string>()
  let parentID=''
  for(const name of path){
    check(typeof name==='string'&&name===name.trim()&&[...name].length<=100)
    const normalized=key(name)
    check(normalized&&normalized!=='.'&&normalized!=='..'&&!used.has(normalized)&&
      !/[\/\\\p{Cc}\p{Bidi_Control}\uFFFD]/u.test(normalized))
    used.add(normalized)
    const matches=folders.filter(f=>key(f.name)===normalized)
    const siblings=matches.filter(f=>(f.parentID||'')===parentID)
    if(matches.length){
      if(siblings.length!==1)throw Error('다른 경로에 같은 이름의 폴더가 있습니다. 폴더 이름을 구분해 주세요.')
      parentID=siblings[0].id
    }else{
      const id=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')
      folders.push(parentID?{id,name,parentID}:{id,name})
      parentID=id
    }
  }
  return parentID
}

export function preview(plan:Plan, papers:Entry[], folders:Folder[], foldersOnly=false):Batch {
  const after=folders.slice(), edits:Edit[]=[]
  const seen=new Set<string>()
  for(const change of plan.changes??[]){
    const p=papers.find(row=>row.id===change.id)
    check(p&&!seen.has(p.id))
    seen.add(p.id)
    const targets=[change.folderPath,change.newFolder,change.folderIDs].filter(x=>x!==undefined)
    check(targets.length<=1)
    if(foldersOnly){
      check(targets.length===1&&Object.keys(change).every(k=>['id','folderPath','newFolder','folderIDs'].includes(k)))
    }

    const before={meta:p.meta,organization:p.organization,memo:p.memo}
    // A request made in chat adds a destination. The explicit organization
    // tab also supports replacing memberships or returning to unfiled.
    const folderIDs=new Set<string>(foldersOnly||!targets.length?p.organization.folderIDs:[])
    if(change.folderIDs!==undefined){
      check(Array.isArray(change.folderIDs)&&(!foldersOnly||change.folderIDs.length===1))
      for(const id of change.folderIDs){
        check(folders.some(f=>f.id===id))
        folderIDs.add(id)
      }
    }else if(change.folderPath!==undefined){
      folderIDs.add(ensurePath(change.folderPath,after))
    }else if(change.newFolder!==undefined){
      folderIDs.add(ensurePath([change.newFolder],after))
    }
    const updated={meta:{...p.meta},organization:{folderIDs:[...folderIDs],tags:p.organization.tags},memo:p.memo}
    if(!foldersOnly){
      for(const k of ['title','authors','journal','year','doi'] as const){
        const value=change[k]?.trim()
        if(value)updated.meta[k]=value
      }
      if(change.memo?.trim())updated.memo=[p.memo,change.memo.trim()].filter(Boolean).join('\n\n')
      if(change.removeTags||change.addTags){
        const kept=p.organization.tags.filter(t=>!change.removeTags?.includes(t))
        updated.organization.tags=splitTags([...kept,...(change.addTags??[])].join(','))
      }
    }
    const edit={id:p.id,before,after:updated}
    if(foldersOnly ? folderIDs.size!==p.organization.folderIDs.length : differences(edit,after).length>0)edits.push(edit)
  }
  return {before:folders,after,edits}
}

export function differences({before,after}:Edit,folders:Folder[]){
  const changes:string[]=[]
  const add=(title:string,a:string,b:string)=>{if(a!==b)changes.push(title+'  '+(a||'없음')+' → '+(b||'없음'))}
  for(const k of Object.keys(labels) as (keyof Metadata)[])add(labels[k],before.meta[k],after.meta[k])
  if(JSON.stringify(before.organization.folderIDs)!==JSON.stringify(after.organization.folderIDs)){
    const paths=new Map(folderRows(folders).map(f=>[f.id,f.path]))
    const names=(e:EditState)=>e.organization.folderIDs.map(id=>paths.get(id)??id).join(', ')
    add('폴더',names(before),names(after))
  }
  add('태그',before.organization.tags.join(', '),after.organization.tags.join(', '))
  if(after.memo!==before.memo)changes.push('메모 추가  '+after.memo.slice(before.memo.length).trim())
  return changes
}

export function inverse(batch:Batch):Batch{
  return {before:batch.after,after:batch.before,edits:batch.edits.map(e=>({id:e.id,before:e.after,after:e.before}))}
}
