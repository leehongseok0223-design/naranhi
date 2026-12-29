import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ChevronUp, ChevronDown, PanelLeft, ChevronLeft, ChevronRight, Check, Library, Sparkles, GalleryVertical, BookOpen,
  FileText, Search, FolderOpen, Languages, NotebookPen, Trash2, X, LoaderCircle,
  Columns2, FilePlus2, AlignLeft, StickyNote, CircleAlert, Maximize2, Minimize2, NotepadText, Columns2 as Split, CheckCheck, BookOpenCheck, MessagesSquare, ScanSearch
} from 'lucide-react'
import type { PointerEvent } from 'react'
import { reader, flushWrites } from './bridge'
import { MarkProvider, MarkTools, MarkList, MemoAreas, readerSelection, SelectionMenu } from './Marks'
import Insights, {type Focus} from './Insights'
import UpdateNotice from './UpdateNotice'
import {autoReference,startScreen} from './DataPanel'
import { useRegion } from './Region'
import { useTranslation } from './Settings'
import Research from './Research'
import Catalog from './Catalog'
import type {Threads} from './LibraryChat'
import Tools from './Tools'
import PaperNotes from './PaperNotes'
import ReadAloud,{type ReadingStart} from './ReadAloud'
import {pageLines} from './readSurface'
import TextViewer,{openText} from './TextViewer'
import type {OpenText} from './textFile'
import Discover, {type Work} from './Discover'
import Chat, {clearHistory} from './Chat'
import Find from './Find'
import type { Page, Paper, Mark, View } from './bridge'
import Pages from './Pages'
import type { Mode } from './Pages'
import './styles.css'

const modes = [['original','원문',FileText],['both','나란히',Columns2],['translated','번역',Languages]] as const
const isDemo = (paper?: Paper) => paper?.id === 'demo'

const notesKey = 'reader.notes.v1'
const largeKey = 'reader.wide.v1'
const scrollKey = 'reader.continuous.v1'
const wideReader = window.matchMedia('(min-width: 1250px)')
const compactReader = window.matchMedia('(max-width: 1000px)')
function notesPreference() {
  try {
    const saved = JSON.parse(localStorage.getItem(notesKey) ?? 'null')
    if (typeof saved?.open === 'boolean' && Number.isFinite(saved.width) && saved.width >= 245)
      return {open: saved.open as boolean, width: saved.width as number}
  } catch { /* Keep the reader usable when storage is unavailable. */ }
  return {open: wideReader.matches, width: 310}
}

// A transient citation does not create an annotation or consume storage.
function showQuote(text:string,side:'original'|'translated'='original'){
  const sheet=document.querySelector<HTMLElement>('.scroll [data-current="true"] .sheet[data-read-side="'+side+'"] :is(.text-layer,.tr-page,.doc-reading,.located)')
  if(!sheet)return
  const chars:Array<[Node,number]>=[]
  let source=''
  const walk=document.createTreeWalker(sheet,NodeFilter.SHOW_TEXT)
  for(let node=walk.nextNode();node;node=walk.nextNode()){
    const s=node.textContent??''
    for(let i=0;i<s.length;i++)if(!/\s/.test(s[i])){source+=s[i];chars.push([node,i])}
  }
  const term=text.replace(/\s/g,'')
  const at=source.indexOf(term)
  if(at<0||!term)return
  const range=document.createRange()
  range.setStart(...chars[at])
  const [node,end]=chars[at+term.length-1]
  range.setEnd(node,end+1)
  const sel=window.getSelection()
  sel?.removeAllRanges()
  sel?.addRange(range)
  chars[at][0].parentElement?.scrollIntoView({block:'center'})
}
function App() {
  const [list, setList] = useState<Paper[]>([])
  const [view, setView] = useState<View|null>(null)
  const workspace=useRef<HTMLDivElement>(null)
  const [listening,setListening]=useState(false)
  const [startReading,startAt]=useState<ReadingStart>()
  function listen(on:boolean){
    startAt(undefined)
    setListening(on)
  }
  const [textFile,setTextFile]=useState<OpenText>()
  const [pairPDF,pair]=useState(false)
  const [textSession,nextSession]=useState(0)
  async function pickText(){
    try{
      const file=await openText()
      if(!file)return
      listen(false);pair(false);setDrawer('');setExpanded(false);setWhole(false)
      setTextFile(file);nextSession(n=>n+1);setError('')
    }catch(e){report(e)}
  }
  // Windows Snap can shrink a maximised reader to half a monitor. Keep
  // the wide layout and memo draft intact while using temporary drawers.
  const [compact,setCompact]=useState(compactReader.matches)
  const [drawer,setDrawer]=useState<'library'|'notes'|''>('')
  const [chosenMode,setChosenMode]=useState<Mode|null>(null)
  const [compactPair,setCompactPair]=useState(false)
  const mode=compact && !compactPair && chosenMode==='both'?'translated':chosenMode??'both'
  function setMode(next:Mode|null){
    setChosenMode(next)
    setCompactPair(compact && next==='both')
  }
  useLayoutEffect(()=>{
    const resize=()=>{
      setCompact(compactReader.matches)
      setDrawer('')
      setCompactPair(false)
      setExpanded(false)
      setWhole(false)
    }
    compactReader.addEventListener('change',resize)
    return ()=>compactReader.removeEventListener('change',resize)
  },[])
  // Measure after both saved sidebars are mounted. Only choose once per document.
  useLayoutEffect(()=>{
    if(!view||chosenMode!==null||!workspace.current)return
    const narrow=!wideReader.matches||workspace.current.clientWidth<900
    setChosenMode(narrow?'translated':'both')
  },[view,chosenMode])
  const [initialNotes] = useState(notesPreference)
  const [library, setLibrary] = useState(wideReader.matches || !initialNotes.open)
  const [notes, setNotes] = useState(initialNotes.open)
  const [wideNotes,setWideNotes] = useState(false)
  const [wide,setWide] = useState(()=>{
    try{return localStorage.getItem(largeKey)==='on'}catch{return false}
  })
  function wideView(on:boolean){
    setWide(on)
    setWideNotes(false)
    try{localStorage.setItem(largeKey,on?'on':'off')}catch{/* Session only. */}
  }
  const [notesWidth, setNotesWidth] = useState(initialNotes.width)
  const [libWidth, setLibWidth] = useState(233)
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [openingPDF,setOpeningPDF]=useState(false)
  const [turning,setTurning] = useState(false)
  const [readingMode,setReadingMode]=useState(()=>{
    try{return localStorage.getItem(scrollKey)||'on'}catch{return 'on'}
  })
  const canScroll=typeof reader.ReadingPreview==='function' && !!view && view.paper.pages>1
  const spread=canScroll && readingMode==='spread'
  const continuous=readingMode==='on'
  const first=spread?view.page.number-(view.page.number-1)%2:view?.page.number??0
  const previous=first-(spread?2:1)
  const following=first+(spread?2:1)
  function toggleReading(mode:string){
    const next=readingMode===mode?'off':mode
    setReadingMode(next)
    try{localStorage.setItem(scrollKey,next)}catch{ /* Session only. */ }
  }
  const pageRead=useRef<Promise<boolean>|null>(null)
  const [deleting, setDeleting] = useState<Paper|null>(null)
  const [input, setInput] = useState('')
  const [memo, setMemo] = useState('')
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const [attached,setAttached]=useState('')
  const [privacy,setPrivacy]=useState(true)
  const [formats,setFormats]=useState<[boolean,boolean]>([false,false])
  const [folded,setFolded]=useState(()=>{
    try{return localStorage.getItem('naranhi.toolsFolded')==='yes'}catch{return false}
  })
  const toolLabel=folded?'도구 모음 펼치기':'도구 모음 접기'
  const [panel,setPanel]=useState<'catalog'|'research'|'search'|'find'|''>('')
  const [searchOverCatalog,searchOverlay]=useState(false)
  const threads=useRef<Threads>(new Map())
  const [activeID,setActiveID]=useState('')
  const [expanded,setExpanded]=useState(false)
  const [tab,setTab]=useState<'memo'|'paper-notes'|'chat'|'insights'>('memo')
  const [focus,setFocus]=useState<Focus|null>(null)
  const [chatContext,setChatContext]=useState('')
  const [read,setRead]=useState<number[]>([])
  const [whole,setWhole]=useState(false)
  const lock = useRef(false)
  const writes = useRef(Promise.resolve(true))
  const download = useRef<Promise<Paper>|null>(null)
  const version = useRef(0)
  const textArea = useRef<HTMLTextAreaElement>(null)
  const modal = useRef<HTMLDialogElement>(null)
  const paper = view?.paper
  const large = wide && !!paper
  const libraryVisible = compact ? drawer==='library' : library && !large
  const notesVisible = !!paper && (compact ? drawer==='notes' : large ? wideNotes : notes)
  function showNotes(){
    // The close handler may have been registered before a window resize.
    if(compactReader.matches)setDrawer('notes')
    else {wideView(false);setNotes(true)}
  }
  const panelName=tab==='paper-notes'?'논문 정리':tab==='insights'?'문헌 분석':tab==='chat'?'논문 채팅':'메모'
  const filtered = list.filter(p => (p.title+' '+(p.filename??'')).toLowerCase().includes(query.trim().toLowerCase()))
  const report = (e: unknown) => setError(String(e))

  const tr=useTranslation(paper,loading,report,!privacy,attached!==paper?.id,{
    privacy,setPrivacy:on=>{if(on){threads.current.clear();setFocus(null);setChatContext('')}setPrivacy(on)},refresh,
    ready:async()=>{if(!await writes.current)return false;await flushWrites();return true}
  })
  const region=useRegion(view,tr.service,tr.options,mode!=='original'&&!privacy,mode!=='translated'&&!formats[0],report)
  const changeFormat=(side:number,text:boolean)=>setFormats(prev=>side===0?[text,prev[1]]:[prev[0],text])
  const close=()=>{setPanel('');searchOverlay(false)}
  async function refresh() {
    const all=await reader.List()
    setList(all)
    const updated=all.find(p=>p.id===paper?.id)
    if(updated){
      setMemo(updated.memo)
      setView(v=>v && v.paper.id===updated.id ? {...v,paper:updated} : v)
    }
  }
  function research(id:string){
    setActiveID(id)
    setPanel('research')
  }
  async function begin(panelName:typeof panel) {
    if(!await writes.current)return
    try {
      await flushWrites()
      setList(await reader.List())
      setPanel(panelName)
    } catch(e){ report(e) }
  }
  async function openPaper(id:string,number?:number,quote?:string){
    close()
    await navigate(async()=>{
      const next=await reader.Resume(id)
      if (number && number!==next.paper.page) return reader.Read(id,number)
      return next
    },false,true)
    if(quote){
      setMode("both")
      setFormats([false,false])
      requestAnimationFrame(()=>requestAnimationFrame(()=>showQuote(quote)))
    }
  }
  function saveMemo(text: string) {
    if (!paper) return
    setMemo(text)
    setSaving(true)
    const revision = ++version.current
    // Coalesce typing while a previous write is in progress, preserve the final value.
    writes.current = writes.current.then(async () => {
      if (revision !== version.current) return true
      try {
        await reader.SaveMemo(paper.id,text)
        setFailed(false)
        return true
      } catch (e) {
        setFailed(true)
        report(e)
        return false
      } finally {
        if (revision===version.current) setSaving(false)
      }
    })
  }

  async function finishEdits(){
    if (!await writes.current) {
      showNotes()
      throw new Error('먼저 메모를 다시 저장해 주세요.')
    }
    await flushWrites()
  }

  // Turning a page changes neither the active document nor its notes. Keep
  // the file picker, library and translation status stable while PDFium reads.
  function readPage(id:string,number:number,prepared?:Page){
    if(lock.current || pageRead.current)return Promise.resolve(false)
    setTurning(true)
    setError('')
    pageRead.current=finishEdits().then(async()=>{
      if(prepared?.number===number && paper?.id===id && reader.FocusReading){
        await reader.FocusReading(id,number)
        return {paper:{...paper,page:number},page:prepared}
      }
      return reader.Read(id,number)
    }).then(next=>{
      setView(next)
      setInput(String(next.paper.page))
      setList(rows=>rows.map(row=>row.id===id?{...row,page:next.paper.page}:row))
      return true
    }).catch(e=>{report(e);return false}).finally(()=>{
      pageRead.current=null
      setTurning(false)
    })
    return pageRead.current
  }

  async function navigate(open: () => Promise<View|null>, remove = false, newFile=false, onFailure?:(e:unknown)=>void) {
    if (lock.current) {
      onFailure?.('다른 문서를 여는 중입니다. 잠시 후 다시 시도해 주세요.')
      return
    }
    lock.current = true
    setOpeningPDF(newFile)
    setLoading(true)
    setError('')
    try {
      // A click on PDF 열기 during a turn must run once, after that read.
      if(pageRead.current)await pageRead.current
      await finishEdits()
      const next = await open()
      onFailure=undefined
      if(next && next.paper.id!==paper?.id){
        const letters=next.page.text.replace(/[^가-힣A-Za-z]/g,'')
        const ko=letters.length>40 && letters.replace(/[^가-힣]/g,'').length/letters.length>.5
        setMode(ko && tr.options.source==='auto' && tr.options.target==='ko'?'original':null)
        setExpanded(false);setWhole(false)
      }
      if (newFile && next) {
        setAttached(next.paper.id)
        setDrawer('')
        if(!privacy && autoReference() && !list.some(p=>p.id===next.paper.id)){
          void reader.CompleteNewReference(next.paper.id).then(async updated=>{
            if(updated)setList(await reader.List())
          }).catch(()=>{/* Opening and translating a PDF must work offline. */})
        }
      }
      if (next || remove) {
        // An earlier turn may have failed while the picker was queued.
        setError('')
        listen(false);setTextFile(undefined)
        setView(next)
        setInput(next ? String(next.paper.page) : '')
        setMemo(next?.paper.memo ?? '')
      }
      setList(await reader.List())
    } catch (e) { (onFailure??report)(e) }
    finally { lock.current = false; setOpeningPDF(false); setLoading(false) }
  }

  function jump(number:number,side?:Mark['side'],format?:Mark['format']){
    if (side) {
      if(compact && !whole)setDrawer('')
      setMode('both')
      changeFormat(side==='original'?0:1,format==='text')
    }
    if (!paper) return
    setInput(String(paper.page))
    if (!Number.isInteger(number) || number<1 || number>paper.pages || number===paper.page) return
    return readPage(paper.id,number)
  }

  useEffect(()=>{
    const privacyCheck=reader.Privacy().then(setPrivacy).catch(report)
    void navigate(async()=>{
      await Promise.all([reader.InitializeLibrary(),privacyCheck])
      const all=await reader.List()
      setList(all)
      if(startScreen()==='catalog'||!all.length){
        setPanel('catalog')
        return null
      }
      try{return await reader.Resume(all[0].id)}
      catch(e){setPanel('catalog');throw e}
    }).then(async()=>{
      if(!await reader.RefreshMetadata())return
      const all=await reader.List()
      setList(all)
      setView(v=>{
        const fresh=all.find(row=>row.id===v?.paper.id)
        return v && fresh?{...v,paper:{...v.paper,title:fresh.title}}:v
      })
    }).catch(report)
    let closing=false
    const off=window.runtime?.EventsOn('flush-writes',async()=>{
      if(closing)return
      closing=true
      try{
        await flushWrites()
        // Wait for a requested PDF on exit, never on ordinary page turns.
        if(download.current)await download.current
        let pending
        do {
          pending=writes.current
          if(!await pending)throw new Error('메모를 다시 저장한 후 닫아 주세요.')
        }while(pending!==writes.current)
        window.runtime?.EventsEmit('writes-finished')
      }catch(e){closing=false;showNotes();report(e)}
    })
    window.runtime?.EventsEmit('ui-ready')
    return ()=>off?.()
  },[])
  useEffect(()=>{
    let active=true
    setRead([])
    if(paper)reader.LoadData('reading',paper.id).then(body=>{
      if(active && body)setRead(JSON.parse(body).readPages??[])
    }).catch(report)
    return ()=>{active=false}
  },[paper?.id,panel])

  async function markRead() {
    if(!paper)return
    const next=read.includes(paper.page)?read.filter(n=>n!==paper.page):[...read,paper.page]
    try{
      await reader.SaveData('reading',paper.id,JSON.stringify({readPages:next}))
      setRead(next)
    }catch(e){report(e)}
  }

  useEffect(()=>{
    if (deleting) modal.current?.showModal()
    else modal.current?.close()
  },[deleting])

  useEffect(()=>{
    function hotkey(e: KeyboardEvent) {
      if (document.querySelector('dialog[open]:not(.audio-mini)')||panel)return
      if(textFile){
        if(e.key==='Escape')setTextFile(undefined)
        return
      }
      if (e.key==='Escape') {
        if(compact && drawer && !expanded && !whole){setDrawer('');return}
        if(large && !expanded && !whole){wideView(false);return}
        setExpanded(false);setWhole(false)
      }
      if ((e.ctrlKey||e.metaKey) && e.key.toLowerCase()==='f'){
        e.preventDefault();void begin('find');return
      }
      if ((e.ctrlKey||e.metaKey)&&e.shiftKey&&e.key.toLowerCase()==='m'){e.preventDefault();toggleNotes();return}
      if (deleting || loading || (e.target as HTMLElement).matches('input, textarea, select, [contenteditable]')) return
      if (e.key==='ArrowRight' || e.key==='PageDown') jump(following)
      else if (e.key==='ArrowLeft' || e.key==='PageUp') jump(previous)
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==='o') void navigate(reader.Pick,false,true)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown',hotkey)
    return ()=>window.removeEventListener('keydown',hotkey)
  })

  function remove(target: Paper) {
    setDeleting(null)
    close()
    void navigate(async()=>{
      await reader.Remove(target.id);clearHistory(target.id);threads.current.clear()
      const others = await reader.List()
      setList(others)
      if (paper?.id!==target.id) return null
      setView(null)
      return others.length ? reader.Resume(others[0].id) : null
    },paper?.id===target.id)
  }

  function rememberNotes(open: boolean, width: number) {
    try { localStorage.setItem(notesKey, JSON.stringify({open,width})) } catch { /* Session only. */ }
  }

  function resize(e: PointerEvent<HTMLDivElement>, left: boolean) {
    e.currentTarget.setPointerCapture(e.pointerId)
    const start = e.clientX
    const width = e.currentTarget.parentElement!.getBoundingClientRect().width
    let nextWidth = width
    e.currentTarget.onpointermove = ev => {
      const next = width + (ev.clientX-start)*(left?1:-1)
      if (left) setLibWidth(Math.max(190,Math.min(next,380)))
      else {
        nextWidth = Math.round(Math.max(245,Math.min(next,innerWidth*(library&&!large?0.36:0.54))))
        setWhole(false)
        setNotesWidth(nextWidth)
      }
    }
    e.currentTarget.onlostpointercapture = ev => {
      (ev.target as HTMLElement).onpointermove = null
      if (!left && nextWidth !== width) rememberNotes(notes,nextWidth)
    }
  }

  function toggleNotes() {
    if (!paper) return
    if(compact){
      setDrawer(notesVisible?'':'notes')
      setExpanded(false);setWhole(false)
      return
    }
    if (large) {
      setWideNotes(!wideNotes)
      setExpanded(false)
      setWhole(false)
      return
    }
    if (!notes && !wideReader.matches) setLibrary(false)
    rememberNotes(!notes,notesWidth)
    setNotes(!notes);setExpanded(false);setWhole(false)
  }

  function insertSelection() {
    const selected = window.getSelection()?.toString().trim()
    if (!paper || !selected) { setError('먼저 논문에서 메모할 글을 선택해 주세요.');return }
    saveMemo(memo + (memo ? '\n\n' : '') + '[' + paper.page + '쪽] ' + selected + '\n')
    textArea.current?.focus()
  }

  async function readBeginning(){
    if(!paper||loading||turning)return
    const hasFirst=isDemo(paper)||tr.completed.includes(1)||(paper.page===1&&!!tr.result.trim())
    const firstMode=hasFirst?mode:'original'
    if(paper.page!==1&&!await readPage(paper.id,1))return
    window.getSelection()?.removeAllRanges()
    startAt({page:1,index:0,mode:firstMode})
    setListening(true)
  }

  function readHere(){
    const selection=readerSelection()
    if(!paper||!selection||!workspace.current||turning||loading)return
    const {sheet,range,side}=selection
    const page=paper.page
    const paired=mode==='both'&&(isDemo(paper)||!!tr.result.trim())
    const find=(which:Mode)=>pageLines(workspace.current!,which,page).findIndex(line=>
      line.sheet===sheet&&line.range.compareBoundaryPoints(Range.START_TO_END,range)>0&&
      line.range.compareBoundaryPoints(Range.END_TO_START,range)<0)
    let which:Mode=paired?'both':side
    let index=find(which)
    if(index<0&&paired){which=side;index=find(which)}
    if(index<0){report('이 위치에서 읽을 문장을 찾지 못했습니다. 텍스트 보기에서 다시 선택해 주세요.');return}
    window.getSelection()?.removeAllRanges()
    startAt({page,index,mode:which})
    setListening(true)
  }

  function explore(){
    if(!paper||loading)return
    const picked=readerSelection()
    if(picked){
      const {text,side}=picked
      if([...text].length>3000){setError('한 번에 3,000자까지 살펴볼 수 있습니다. 선택 범위를 줄여 주세요.');return}
      if(!focus||focus.page!==paper.page||focus.selection!==text||focus.side!==side){
        setFocus({id:paper.id,page:paper.page,selection:text,side,auto:!privacy})
      }
      window.getSelection()?.removeAllRanges()
    }
    if(!notesVisible)toggleNotes()
    setTab('insights')
  }
  // A saved translation can arrive after the PDF page. Wait for that side
  // before selecting, and drop the pending selection if the reader moves on.
  const [targetQuote,setTargetQuote]=useState<{id:string,page:number,text:string,side:'original'|'translated'}>()
  useEffect(()=>{
    if(!targetQuote)return
    if(targetQuote.id!==paper?.id||targetQuote.page!==paper.page){setTargetQuote(undefined);return}
    if(targetQuote.side==='translated'&&!isDemo(paper)&&!tr.savedReady)return
    let frame=requestAnimationFrame(()=>{
      frame=requestAnimationFrame(()=>{
        showQuote(targetQuote.text,targetQuote.side)
        setTargetQuote(undefined)
      })
    })
    return ()=>cancelAnimationFrame(frame)
  },[targetQuote,paper?.id,paper?.page,tr.savedReady])
  async function revealSource(number:number,text:string,side:'original'|'translated'='original'){
    if(!paper||loading||turning)return
    setExpanded(false)
    if(compact)setDrawer('')
    if(mode!=='both'&&mode!==side)setMode('both')
    if(side==='original'&&formats[0])changeFormat(0,false)
    if(number!==paper.page && !await readPage(paper.id,number))return
    setTargetQuote({id:paper.id,page:number,text,side})
  }
  function appendMemo(text:string){
    saveMemo(memo+(memo?'\n\n':'')+text)
  }
  async function savePDF(work:Work){
    if(download.current)throw Error('다른 PDF를 저장하고 있습니다.')
    const pending=reader.SaveRelatedWork(work)
    download.current=pending
    try{
      const saved=await pending
      setList(await reader.List())
      return saved
    }finally{download.current=null}
  }
  // Context is handed off once. A new service or paper starts without it.
  useEffect(()=>{setChatContext('')},[tab,tr.service])
  useEffect(()=>{
    setFocus(null)
    setChatContext('')
    setTab(t=>t==='insights'?'memo':t)
  },[paper?.id])

  const marksToggle=<button className="icon marks-toggle" aria-label="표시 모음" title={libraryVisible?'표시 모음 닫기':'표시 모음 열기'} aria-expanded={libraryVisible}
    onClick={()=>{
      if(compact){setDrawer(libraryVisible?'':'library');setWhole(false);return}
      if(large)wideView(false)
      if(!library&&!wideReader.matches)setNotes(false)
      setLibrary(large || !library)
    }}><PanelLeft/></button>

  useEffect(()=>{if(panel||textFile)listen(false)},[panel,textFile])
  const language=tr.options.source
  const english=isDemo(paper)||language==='en'||(language==='auto'&&!!view&&
    /[a-zA-Z]{3,}/.test(view.page.text)&&!/[가-힣ぁ-ヿ一-鿿]/.test(view.page.text))
  const pdfView=view && paper && <Pages view={view} mode={textFile?'original':mode} large={large} toggleLarge={()=>wideView(!large)} result={tr.result} preview={tr.preview} target={tr.target}
          spread={spread} flow={canScroll && (continuous||spread) ? tr : undefined}
          readAhead={canScroll && listening && !textFile ? tr : undefined}
          marksToggle={libraryVisible?null:marksToggle} notesVisible={notesVisible} toggleNotes={toggleNotes}
          region={textFile?undefined:region} formats={formats} changeFormat={changeFormat}
          queue={tr} privacy={privacy} pending={tr.pending} loading={loading||turning} busy={tr.busy} provider={tr.provider} onTranslate={tr.translate}
          turn={(d,prepared)=>readPage(paper.id,paper.page+d,prepared)}/>
  return <MarkProvider translationKey={isDemo(paper)?'demo':tr.result?JSON.stringify([tr.resultService,tr.options.source,tr.options.target,tr.result]):''} view={view} jump={jump}><div className="app" data-text-open={!!textFile}>
    <UpdateNotice privacy={privacy} busy={tr.running||loading} prepare={async()=>{
      await flushWrites()
      if(download.current)await download.current
      if(!await writes.current)throw new Error('저장 실패')
    }}/>
    {paper && !textFile && !loading && !panel && <SelectionMenu explore={explore} readHere={readHere}/>}
    <header>
      <div className="identity"><img alt="나란히" src="./brand.png"/></div>
      <div className="rule"/>
      <span className="doc-title" title={textFile?.name??paper?.title}>{textFile?.name??paper?.title}</span>
      <nav className="modes">
        {textFile?<><button aria-pressed={!pairPDF} onClick={()=>pair(false)}>TXT</button>
          {paper&&<button aria-pressed={pairPDF} onClick={()=>pair(true)}><Columns2/>PDF와 나란히</button>}
          <button onClick={()=>setTextFile(undefined)}>TXT 닫기</button></>:modes.map(([id,label,Icon])=><button key={id} disabled={!paper} aria-pressed={mode===id}
          onClick={()=>{setMode(id);if(!whole)setDrawer('')}}><Icon/>{label}</button>)}
      </nav>
      {!textFile&&<div className="row ct-switch reader-nav" role="group" aria-label="작업 전환">
        <button onClick={()=>begin('catalog')}><Library/>보관함</button>
        <button onClick={()=>begin('search')}><ScanSearch/>논문 검색</button>
        <button onClick={async()=>{setActiveID(paper?.id??'');await begin('research')}}><NotepadText/>연구실</button>
      </div>}
      <div className="actions">
        {paper&&!textFile&&<button className="icon" aria-label={toolLabel} title={toolLabel} aria-expanded={!folded} aria-controls="reader-tools" onClick={()=>{
          setFolded(!folded)
          try{localStorage.setItem('naranhi.toolsFolded',folded?'no':'yes')}catch{/* Session only. */}
        }}>{folded?<ChevronDown/>:<ChevronUp/>}</button>}
        {tr.settings}
        <div className="rule"/>
        {!textFile&&<button aria-pressed={notesVisible} className={notesVisible?'on':''} disabled={!paper} onClick={toggleNotes}><NotebookPen/>메모</button>}
        <button className="ra-txt" aria-label="TXT 열기" title="텍스트 파일 열기" disabled={loading} onClick={pickText}><FileText/>TXT<span>열기</span></button>
        <button className="primary" disabled={loading} onClick={()=>navigate(reader.Pick,false,true)}><FolderOpen/>PDF 열기</button>
      </div>
    </header>

    <div className="second-bar" id="reader-tools" hidden={!!paper&&folded}>
      {paper && <MarkTools find={<button className="icon" aria-label="본문 찾기" title="본문 찾기 및 목차" onClick={()=>begin('find')}><Search/></button>}/>}
    </div>
    <main className={[large?'wide-reader':'',whole?'half':'',compact?'compact':''].join(' ')}>
      {compact && drawer && !expanded && !whole &&
        <button className="drawer-shade" aria-label="사이드바 닫기" onClick={()=>setDrawer('')}/>}
      {(compact?libraryVisible:library) && <aside className="library" style={{width:libWidth}}>
        {paper ? <MarkList key={paper.id} toggle={libraryVisible?marksToggle:null} add={text=>{
          if(loading)return
          appendMemo(text)
          setExpanded(false);setWhole(false);setTab('memo');showNotes()
          if(!compact&&!wideReader.matches)setLibrary(false)
          requestAnimationFrame(()=>{
            const input=textArea.current
            if(input){input.focus();input.setSelectionRange(input.value.length,input.value.length);input.scrollTop=input.scrollHeight}
          })
        }} disabled={loading}/> : <>
        <div className="aside-head"><Library/><b>논문 보관함</b><span>{list.length}</span></div>
        <label className="search"><Search/><input aria-label="논문 검색" placeholder="제목 또는 파일명 검색"
          value={query} onChange={e=>setQuery(e.target.value)}/></label>
        <div className="recent">{query?'검색 결과':'최근 열어 본 순'}</div>
        <div className="items">
          {filtered.map(item=><div className="item" key={item.id}>
            <button className="entry" disabled={loading} onClick={()=>navigate(()=>reader.Resume(item.id),false,true)}>
              <div className="row"><FileText/><b title={item.title}>{item.title}</b></div>
              <small>{isDemo(item) && <span>예제</span>}{item.page} / {item.pages}쪽
                {item.memo && <StickyNote size={12}/>}</small>
              <div className="progress"><div style={{width:item.page/item.pages*100+'%'}}/></div>
            </button>
            <button className="discard icon" aria-label={item.title+' 삭제'} title="보관함에서 삭제" disabled={loading}
              onClick={()=>setDeleting(item)}><Trash2/></button>
          </div>)}
          {!filtered.length && <div className="nothing">{query?'검색 결과가 없습니다.':'보관함이 비어 있습니다.'}</div>}
        </div>

        </>}
        <div className="grip" onPointerDown={e=>resize(e,true)}/>
      </aside>}

      <div ref={workspace} className="workspace" aria-busy={openingPDF}>
        {openingPDF && paper && <div className="opening-pdf" role="status"><LoaderCircle className="spin"/>PDF를 여는 중입니다…</div>}
        {textFile?<TextViewer key={textSession} file={textFile} pdfPage={paper?.page??0} pdfPages={paper?.pages??0}
          pdf={pairPDF?pdfView:null} turnPDF={n=>jump(n)} close={()=>setTextFile(undefined)}/>:pdfView||
          <div className="blank">{loading ? <><LoaderCircle className="spin"/>논문을 열고 있습니다</> :
            <><FilePlus2/><h2>읽을 논문을 열어 주세요</h2>
            <button className="primary" onClick={()=>navigate(reader.Pick,false,true)}><FolderOpen/>PDF 열기</button>
            </>}</div>}
        {paper&&!textFile&&listening&&<ReadAloud key={paper.id} from={startReading} page={paper.page} pages={paper.pages}
          mode={mode} source={english?'en':language} target={isDemo(paper)?'ko':tr.options.target}
          translated={isDemo(paper)||!!tr.result.trim()} waiting={!isDemo(paper)&&!tr.savedReady}
          turn={jump} changeMode={setMode} showText={side=>changeFormat(side,true)} close={()=>listen(false)}/>}
        {paper && !textFile && <footer>
          <div className="status">
            <button onClick={markRead} aria-pressed={read.includes(paper.page)} title="이 쪽 읽음 상태 변경">
              {read.includes(paper.page)?<CheckCheck/>:<BookOpenCheck/>}읽음 {read.length}/{paper.pages}
            </button>
            {(loading||tr.running) && <LoaderCircle className="spin"/>}
            {tr.previewPage>0 && <button className="live-page" disabled={loading}
              onClick={()=>{setMode('both');jump(tr.previewPage)}} title="번역 문단이 들어오고 있는 쪽으로 이동">{tr.previewPage}쪽 보기</button>}
            <small title={loading?undefined:tr.status}>{loading?'불러오는 중':tr.status}</small>
            {tr.running?<button onClick={tr.pause} title="전송된 요청은 구독 사용량에 포함될 수 있습니다">번역 중단</button>:
              tr.action==='connect'?<button onClick={tr.show}>구독 연결</button>:
              !tr.busy && ['paused','retry','restored','manual'].includes(tr.action) &&
              <button onClick={tr.resume} title={tr.bookReferences?
                '앞 장의 인용 문헌을 참고해 미번역 본문을 끝까지 번역합니다':
                '이미 번역한 쪽은 건너뛰고 남은 본문을 나눠서 끝까지 번역합니다'}>{
                tr.action==='retry'||tr.action==='paused'?'이어서 번역':'전체 번역'}</button>}
          </div>
          <div className="pager" aria-busy={turning}>
            <button aria-label="이전 쪽" aria-disabled={turning||loading||previous<1} disabled={loading || previous<1} onClick={()=>jump(previous)}><ChevronLeft/></button>
            <input aria-label="쪽 번호" inputMode="numeric" value={input} onChange={e=>setInput(e.target.value)}
              onKeyDown={e=>{if (e.key==='Enter') e.currentTarget.blur()}} onBlur={()=>jump(Number(input))}/>
            <span>/</span>{paper.pages}
            <button aria-label="다음 쪽" aria-disabled={turning||loading||following>paper.pages} disabled={loading || following>paper.pages} onClick={()=>jump(following)}><ChevronRight/></button>
            {canScroll && <button className={'flow-switch'+(continuous?' on':'')} aria-pressed={continuous}
              aria-label="연속 스크롤" title={continuous?'연속 스크롤 켜짐 · 한 쪽씩 보기로 전환':'연속 스크롤 켜기 · 앞뒤 쪽을 이어서 읽기'}
              onClick={()=>toggleReading('on')}><GalleryVertical/><span>연속 스크롤</span></button>}
            {canScroll && <button className={'flow-switch'+(spread?' on':'')} aria-pressed={spread}
              aria-label="두 쪽 보기" title={spread?'한 쪽씩 보기':'두 쪽 보기 · 좌우로 펼쳐 두 쪽씩 넘기기'}
              onClick={()=>toggleReading('spread')}><BookOpen/><span>두 쪽 보기</span></button>}
          </div>
          <div className="status end">
            <Tools paper={paper} tr={tr} jump={jump} report={report} beginReading={readBeginning} listening={listening} listen={listen}/>
            <span>{failed?'메모 저장 실패':saving?'저장 중':<><Check/>자동 저장됨</>}</span></div>
        </footer>}
      </div>
      {paper && <aside id="reader-notes" hidden={!notesVisible} className={expanded?"notes full":"notes"} style={{width:whole?"50%":notesWidth}}>
        <div className="grip" onPointerDown={e=>resize(e,false)}/>
        <div className="aside-head">{tab==='paper-notes'?<><NotepadText/><b>논문 정리</b></>:tab==='insights'?<><Sparkles/><b>문헌 분석</b></>:tab==='chat'?<><MessagesSquare/><b>논문 채팅</b></>:<><NotebookPen/><b>논문 메모</b></>}<div className="grow"/>
          <button className="icon" title={panelName+(tab==='memo'||tab==='paper-notes'?'와':'과')+' 논문 반반'} onClick={()=>{setExpanded(false);if(!large&&!compact)setLibrary(false);setWhole(!whole)}}><Split/></button>
          <button className="icon" title={panelName+(expanded?' 전체 화면 종료':' 전체 화면')} onClick={()=>setExpanded(!expanded)}>{expanded?<Minimize2/>:<Maximize2/>}</button>
          <button className="icon" aria-label={panelName+' 닫기'} onClick={toggleNotes}><X/></button></div>
        <div className="note-tabs"><button aria-pressed={tab==='memo'} onClick={()=>setTab('memo')}><NotebookPen/>메모</button>
          <button className="pn-tab" aria-pressed={tab==='paper-notes'} onClick={()=>setTab('paper-notes')}><NotepadText/>논문 정리</button>
          <button aria-pressed={tab==='chat'} onClick={()=>{setChatContext('');setTab('chat')}}><MessagesSquare/>논문 채팅</button>
          <button aria-pressed={tab==='insights'} onClick={()=>setTab('insights')}><Sparkles/>문헌 분석</button></div>
        <PaperNotes key={'notes/'+paper.id} paper={paper} service={tr.service} privacy={privacy}
          hidden={tab!=='paper-notes'} reveal={revealSource}/>
        <Insights key={paper.id}
          hidden={tab!=='insights'} paper={paper} focus={focus?.id===paper.id?focus:null} service={tr.service} source={tr.options.source}
          privacy={privacy} loading={loading} memo={memo} add={appendMemo} reveal={revealSource} settings={tr.show} connected={tr.connected}
          savePDF={savePDF} ask={text=>{setChatContext(text);setTab('chat')}}/>
        {tab==='chat' && <Chat key={paper.id+tr.service} paper={paper} papers={list} service={tr.service} privacy={privacy} openPaper={openPaper}
          initialSelection={focus?.id===paper.id?chatContext:''} add={text=>{appendMemo(text);setTab('memo')}}/>}
        {tab==='memo' && <>
        <strong title={paper.title}>{paper.title}</strong>
        <button className="insert" onMouseDown={e=>e.preventDefault()} disabled={loading} onClick={insertSelection}><AlignLeft/>선택한 문장 담기</button>
        <textarea ref={textArea} aria-label="논문 메모" value={memo} disabled={loading} placeholder="중요한 내용과 떠오른 생각을 적어 보세요."
          onChange={e=>saveMemo(e.target.value)}/>
        <div className="row note-state"><span>{memo.length}자</span><div className="grow"/>
          {failed?<button onClick={()=>saveMemo(memo)}>저장 재시도</button>:saving?'저장 중':'자동 저장됨'}</div>
        <MemoAreas memo={memo}/></>}
      </aside>}
    </main>
    {panel==='catalog' && <Catalog conversations={threads.current} service={tr.service} privacy={privacy} papers={list} current={paper?.id??list[0]?.id??''}
      onSettings={tr.show} close={()=>{
        close()
        if(!paper && list.length)void navigate(()=>reader.Resume(list[0].id))
      }} refresh={refresh} openPaper={openPaper}
      onSearch={()=>searchOverlay(true)} onAnnotate={id=>{
        void openPaper(id).then(()=>{showNotes();setWhole(false);setExpanded(false);setTab('memo');if(!compact&&innerWidth<1250)setLibrary(false)})
      }} research={research} onRemove={setDeleting} onPick={()=>{close();void navigate(reader.Pick,false,true)}}/>}
    {panel==='research' && <Research papers={list} current={activeID} close={close} refresh={refresh} openPaper={openPaper}/>}
    {(panel==='search'||searchOverCatalog) && <Discover close={searchOverCatalog?()=>searchOverlay(false):close} privacy={privacy}/>}
    {panel==='find' && paper && <Find close={close} paper={paper} jump={n=>{close();setMode('both');jump(n)}}/>}
    {error && <div className="error" role="alert"><CircleAlert/>{error}
      <button className="icon" aria-label="알림 닫기" onClick={()=>setError('')}><X/></button></div>}
    <dialog ref={modal} onCancel={()=>setDeleting(null)}>
      {deleting && <><div className="delete-mark"><Trash2/></div>
        <h2>보관함에서 삭제할까요?</h2><strong>{deleting.title}</strong>
        <p>이 논문의 메모와 저장된 번역도 함께 삭제됩니다. 원본 PDF는 그대로 남습니다.</p>
        <div className="row"><button onClick={()=>setDeleting(null)}>취소</button>
          <button className="danger" onClick={()=>remove(deleting)}>삭제</button></div></>}
    </dialog>
  </div></MarkProvider>
}

createRoot(document.getElementById('root')!).render(<App/>)
