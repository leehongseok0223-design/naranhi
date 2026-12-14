import type {Paper} from './bridge'
import type {Study} from './researchData'

export type Folder = {id:string, name:string, parentID?:string}
export type Organization = {folderIDs:string[], tags:string[]}
export type Reading = {readPages:number[]}
export type DuplicateGroup = {primary:string, ids:string[]}
export type Entry = Paper & Study & {
  filename?:string, organization:Organization, reading:Reading, bytes:number
}
export const orders = {recent:'최근 열어 본 순',title:'제목순',authors:'저자순',journal:'학술지순',year:'최신 발행 순',pages:'쪽수 많은 순',bytes:'저장 용량순',read:'읽은 비율순'}
export type Order = keyof typeof orders
export const reverseOrders:Record<Order,string> = {recent:'오래전 열어 본 순', title:'제목 역순',authors:'저자 역순',journal:'학술지 역순',year:'오래된 발행 순',pages:'쪽수 적은 순',bytes:'용량 적은 순',read:'읽은 비율 낮은 순'}
export const columnLabels = {title:'제목',authors:'저자',journal:'학술지',year:'연도',read:'진행'}
export type Column = keyof typeof columnLabels
export type CatalogLayout = {columns:Column[],widths:Partial<Record<Column,number>>,panes:number[],sort:Order,reverse:boolean}
export const layoutKey='naranhi.catalog.layout.v1'
export const minimum:Record<Column,number>={title:190,authors:90,journal:106,year:65,read:95}
export const maximum:Record<Column,number>={title:1200,authors:650,journal:760,year:195,read:340}
export function defaultLayout():CatalogLayout{
  return {columns:Object.keys(columnLabels) as Column[],widths:{},panes:[206,328],sort:'recent',reverse:false}
}
export function parseLayout(raw:string):CatalogLayout{
  const result=defaultLayout()
  let v
  try{v=JSON.parse(raw)}catch{return result}
  if(!v||typeof v!=='object')return result
  if(Array.isArray(v.columns)&&v.columns.length===result.columns.length&&result.columns.every(k=>v.columns.includes(k))){
    result.columns=v.columns
  }
  if(Array.isArray(v.panes)&&v.panes.length===2&&v.panes.every((n:unknown,i:number)=>typeof n==='number'&&n>=(i?274:155)&&n<2000))result.panes=v.panes
  if(typeof v.sort==='string'&&Object.hasOwn(orders,v.sort)){
    result.sort=v.sort as Order
    result.reverse=v.reverse===true
  }
  for(const k of result.columns){
    const n=v.widths?.[k]
    if(Number.isFinite(n)&&n>=minimum[k]&&n<=maximum[k])result.widths[k]=n
  }
  return result
}
export function moveColumn(columns:Column[],from:Column,to:Column){
  const next=columns.filter(k=>k!==from)
  next.splice(columns.indexOf(to),0,from)
  return next
}
// Preserve explicit pixel widths. Untouched columns share the remaining space.
// If a pane becomes narrow the table scrolls without hiding any fields.
export function columnWidths(layout:CatalogLayout,available:number){
  const result={...minimum,...layout.widths}
  const weight={title:5,authors:2,journal:2.5,year:.3,read:1}
  let remaining=available-layout.columns.reduce((sum,k)=>sum+result[k],0)
  let total=layout.columns.reduce((sum,k)=>sum+(layout.widths[k]?0:weight[k]),0)
  for(const k of layout.columns){
    if(layout.widths[k]||remaining<=0)continue
    const amount=Math.min(maximum[k]-result[k],Math.round(remaining*weight[k]/total))
    result[k]+=amount
    remaining-=amount
    total-=weight[k]
  }
  return result
}
export function descending(sort:Order,reverse:boolean){
  return (sort!=='title'&&sort!=='authors'&&sort!=='journal')!==reverse
}
export const collator = new Intl.Collator('ko',{numeric:true,sensitivity:'base'})
const key = (value:string) => value.normalize('NFKC').trim().toLocaleLowerCase()
const names = (values:string[]) => [...new Map(values.map(v=>v.trim()).filter(Boolean).map(v=>[key(v),v])).values()]
export function splitTags(text:string) {return names(text.split(/[,，\n]/))}

function valid(test:unknown):asserts test {
  if(!test)throw Error('저장된 분류와 검토 자료의 형식을 확인해 주세요.')
}
function strings(value:unknown):value is string[]{
  return Array.isArray(value)&&value.every(v=>typeof v==='string')
}

export function parseFolders(raw:string):Folder[] {
  const rows=JSON.parse(raw||'[]')
  valid(Array.isArray(rows))
  const ids=new Set<string>()
  for(const f of rows){
    valid(f && typeof f.id==='string' && f.id && !ids.has(f.id) &&
      typeof f.name==='string' && f.name.trim() && (f.parentID==null||typeof f.parentID==='string'))
    ids.add(f.id)
  }
  // A missing parent should not hide a folder. Reject cycles instead of
  // saving a partially reconstructed tree over the original data.
  const folders=rows.map((f:Folder)=>({...f,parentID:f.parentID&&ids.has(f.parentID)?f.parentID:undefined}))
  folderRows(folders)
  return folders
}
export function parseOrganization(raw:string):Organization {
  const o=JSON.parse(raw||'{"folderIDs":[],"tags":[]}')
  valid(o && strings(o.folderIDs)&&strings(o.tags))
  return {folderIDs:[...new Set<string>(o.folderIDs)],tags:names(o.tags)}
}
export function parseReading(raw:string,pages:number):Reading {
  const r=JSON.parse(raw||'{"readPages":[]}')
  valid(r&&Array.isArray(r.readPages)&&r.readPages.every(Number.isInteger))
  return {readPages:[...new Set<number>(r.readPages)].filter(n=>n>=1&&n<=pages).sort((a,b)=>a-b)}
}
export function parseGroups(raw:string,known:Set<string>):DuplicateGroup[]{
  const groups=JSON.parse(raw||'[]')
  valid(Array.isArray(groups))
  const used=new Set<string>()
  const result:DuplicateGroup[]=[]
  for(const g of groups){
    valid(g&&typeof g.primary==='string'&&strings(g.ids)&&g.ids.includes(g.primary))
    const ids=g.ids.filter((id:string)=>known.has(id))
    // Removing the representative never promotes an unchecked replacement.
    if(!ids.includes(g.primary)||ids.length<2)continue
    for(const id of ids){valid(!used.has(id));used.add(id)}
    result.push({primary:g.primary,ids})
  }
  return result
}

export type FolderRow = Folder & {depth:number,path:string,descendants:Set<string>}
export function folderRows(folders:Folder[]):FolderRow[]{
  const children=new Map<string,Folder[]>()
  for(const folder of folders){
    const root=folder.parentID||''
    if(!children.has(root))children.set(root,[])
    children.get(root)!.push(folder)
  }
  const rows:FolderRow[]=[]
  function visit(parent:string,path:string,depth:number):Set<string>{
    const ids=new Set<string>()
    for(const f of (children.get(parent)??[]).sort((a,b)=>collator.compare(a.name,b.name))){
      const row={...f,path:path?path+' / '+f.name:f.name,depth,descendants:new Set([f.id])}
      rows.push(row)
      for(const id of visit(f.id,row.path,depth+1))row.descendants.add(id)
      for(const id of row.descendants)ids.add(id)
    }
    return ids
  }
  visit('','',0)
  valid(rows.length===folders.length)
  return rows
}

export function setFolder(folders:Folder[],proposed:Folder){
  const name=proposed.name.trim()
  if(!name)throw Error('폴더 이름을 입력해 주세요.')
  if(folders.some(f=>f.id!==proposed.id && key(f.name)===key(name)))throw Error('같은 이름의 폴더가 있습니다.')
  if(proposed.parentID){
    const rows=folderRows(folders)
    if(!rows.some(f=>f.id===proposed.parentID) || rows.find(f=>f.id===proposed.id)?.descendants.has(proposed.parentID)){
      throw Error('이 폴더를 자신이나 하위 폴더로 옮길 수 없습니다.')
    }
  }
  return [...folders.filter(f=>f.id!==proposed.id),{...proposed,name}]
}
export function removeFolder(folders:Folder[],id:string){
  const parentID=folders.find(f=>f.id===id)?.parentID
  return folders.filter(f=>f.id!==id).map(f=>f.parentID===id?{...f,parentID}:f)
}
export function fileIn(current:Organization,folder:string,move=false):Organization{
  return {...current,folderIDs:folder?[...new Set([...(move?[]:current.folderIDs),folder])]:[]}
}
export function includesPaper(p:Entry,folder?:FolderRow|null){
  const ids=p.organization.folderIDs
  if(folder===undefined)return true
  if(folder===null)return !ids.length
  return ids.some(id=>folder.descendants.has(id))
}
export function readPercent(p:Entry){
  return p.pages>0 ? Math.floor(p.reading.readPages.length*100/p.pages) : 0
}
export function storage(n:number){
  return n<1024?n+' B':n<1048576?Math.ceil(n/1024)+' KB':(n/1048576).toFixed(1)+' MB'
}
export function paperList(entries:Entry[],query:string,sort:Order,reverse=false) {
  const words=key(query).split(/\s+/)
  const rows=entries.filter(p=>{
    const content=key([p.title,p.filename,...Object.values(p.meta),...p.organization.tags].join(' '))
    return words.every(w=>content.includes(w))
  })
  const sign=descending(sort,reverse)?-1:1
  switch(sort){
    case 'recent':return reverse?rows.reverse():rows
    case 'authors':case 'title':case 'journal':case 'year':
      return rows.sort((a,b)=>{
        const x=a.meta[sort],y=b.meta[sort]
        // Keep missing bibliographic fields at the bottom in both directions.
        return x&&y?sign*collator.compare(x,y):Number(!!y)-Number(!!x)
      })
    case 'read':return rows.sort((a,b)=>sign*(readPercent(a)-readPercent(b)))
    default:return rows.sort((a,b)=>sign*(a[sort]-b[sort]))
  }
}

// Candidates are suggestions. A DOI/title match never changes a file or
// creates a citation group without the reader explicitly selecting the IDs.
export function candidates(rows:Entry[]){
  const pairs=new Map<string,string[]>()
  for(const p of rows){
    const doi=key(p.meta.doi).replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/,'')
    const title=key(p.meta.title).replace(/[^\p{L}\p{N}]/gu,'')
    for(const field of [doi&&'doi:'+doi,title&&'title:'+title]){
      if(!field)continue
      if(!pairs.has(field))pairs.set(field,[])
      pairs.get(field)!.push(p.id)
    }
  }
  const result=new Map<string,string[]>()
  for(const [field,ids] of pairs)if(ids.length>1){
    for(const id of ids){
      if(!result.has(id))result.set(id,[])
      result.get(id)!.push(field.startsWith('doi:')?'DOI':'제목')
    }
  }
  return result
}
