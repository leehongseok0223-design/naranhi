export interface Paper {
  id: string
  title: string
  filename?: string
  page: number
  pages: number
  memo: string
}

export interface Line {
  clipped?: boolean
  vertical?: boolean
  downward?: boolean
  x: number
  y: number
  width: number
  height: number
  size: number
  text: string
  color: string
  bold: boolean
  italic: boolean
}

export interface Page {
  sidewaysTable?: boolean
  scanned?: boolean
  number: number
  width: number
  height: number
  lines: Line[]
  originalRows?: boolean[]
  text: string
  background: string
  image: string
}

export type View = {paper: Paper, page: Page}
export type ServiceID = "chatgpt" | "claude"
export interface Service {
  id: ServiceID
  name: string
  installed: boolean
  ready: boolean
}

export interface Metadata {
  title:string; authors:string; year:string; journal:string
  volume:string; issue:string; pages:string; doi:string
}
export interface Mark {
  id:string; page:number; side:'original'|'translated'; text:string; color:string
  kind:'highlight'|'underline'|'strike'|'area'; rects:number[][]; image?:string
  format?:'text'|'layout'
  translationKey?:string
}

export interface Reader {
  UpdateEnabled():Promise<boolean>
  NotifyUpdate(version:string):Promise<void>
  SetUpdateEnabled(enabled:boolean):Promise<void>
  CheckUpdate(force:boolean):Promise<{version:string,url:string,notes?:string[],install?:boolean,setup?:boolean}>
  InstallUpdate(version:string):Promise<void>
  BugReportInfo():Promise<string>
  SubmitBugReport(kind:string,description:string,reply:string,screenshot:string,id:string,symptom:string,consent:boolean,storeConsent:boolean):Promise<void>
  OpenUpdate(version:string):Promise<void>
  Usage(id:string):Promise<number>
  SearchLibrary(ids:string[],query:string):Promise<Array<{id:string,page:number,text:string}>>
  Reveal(id:string):Promise<void>
  Preview(id:string,page:number):Promise<Page>
  InitializeLibrary(): Promise<void>
  RefreshMetadata(): Promise<number>
  Metadata(id:string): Promise<Metadata>
  SaveMetadata(id:string,m:Metadata): Promise<void>
  LookupDOI(doi:string): Promise<Metadata>
  Excerpts(id:string): Promise<string[]>
  LoadData(scope:string,id:string): Promise<string>
  SaveData(scope:string,id:string,body:string): Promise<void>
  Marks(id:string): Promise<Mark[]>
  MarkTranslationKey(text:string): Promise<string>
  SaveMarks(id:string,marks:Mark[]): Promise<void>
  Export(name:string,body:string): Promise<boolean>
  ExportMarkdown(name:string,body:string,images:string[]): Promise<boolean>
  Privacy(): Promise<boolean>
  SetPrivacy(enabled:boolean): Promise<void>
  List(): Promise<Paper[]>
  Pick(): Promise<View | null>
  Resume(id: string): Promise<View>
  Sample(): Promise<View>
  Read(id: string, number: number): Promise<View>
  SaveMemo(id: string, text: string): Promise<void>
  Remove(id: string): Promise<void>
  ServiceStatus(id: ServiceID): Promise<Service>
  Cached(id: string, number: number, service: ServiceID): Promise<string>
  Translate(id: string, number: number, service: ServiceID): Promise<string>
}

declare global {
  interface Window {
    runtime?: {
      EventsOn(name: string, cb: () => void): () => void
      EventsEmit(name: string): void
      ClipboardSetText(text: string): Promise<boolean>
    }
    go: {main: {App: Reader}}
  }
}
export const reader = window.go.main.App

const active = new Set<Promise<unknown>>()
export function trackWrite<T>(pending:Promise<T>):Promise<T> {
  active.add(pending)
  const done = () => active.delete(pending)
  pending.then(done,done)
  return pending
}

const guards = new Set<() => Promise<void>>()
export function registerWriteGuard(guard: () => Promise<void>) {
  guards.add(guard)
  return () => { guards.delete(guard) }
}

export async function flushWrites() {
  await Promise.all([...guards].map(guard => guard()))
  while (active.size) await Promise.all([...active])
}
