import { useCallback, useEffect, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent } from 'react'
import {
  ArrowUpRight, BookOpen, Check, CheckCircle2, FilePenLine, LibraryBig,
  LoaderCircle, PanelLeft, PanelRight, Search, X,
} from 'lucide-react'
import { reader, registerWriteGuard, trackWrite, type Paper } from './bridge'
import { parseGroups } from './catalogData'
import {
  bibtex, duplicateIds,
  normalize, parseDrafts, parseEvidence, ris, verified, type Draft, type Study,
} from './researchData'
import { MetadataForm } from './ResearchSources'
import ResearchWriting from './ResearchWriting'
import { ResearchQueue } from './researchQueue'
import './research.css'

interface Props {
  papers: Paper[]
  current: string
  close: () => void
  refresh: () => Promise<void>
  openPaper: (id: string, page?: number) => void
}

const tabs = { '서지 관리': LibraryBig, '글쓰기': FilePenLine }
type Tab = keyof typeof tabs

export default function Research({ papers, current, close, refresh, openPaper }: Props) {
  const [tab, setTab] = useState<Tab>('서지 관리')
  const [id, select] = useState(current || papers[0]?.id)
  const [studies, setStudies] = useState<Study[]>([])
  const [primary, setPrimary] = useState(new Map<string, string>())
  const [drafts, setDrafts] = useState<Draft[]>([])
  const [query, setQuery] = useState('')
  const [reviewOnly, setReviewOnly] = useState(false)
  const [notice, setNotice] = useState('')
  const [saveStatus, setSaveStatus] = useState<'saving'|'saved'|'failed'>('saved')
  const [loading, setLoading] = useState(true)
  const [problem, setProblem] = useState('')
  const [retry, setRetry] = useState(0)
  const [leaving, setLeaving] = useState(false)
  const [left, setLeft] = useState(240)
  const [right, setRight] = useState(310)
  const [hideLeft, setHideLeft] = useState(false)
  const [hideRight, setHideRight] = useState(false)
  const [writes] = useState(() => new ResearchQueue())
  useEffect(() => registerWriteGuard(() => writes.flush()), [writes])
  const [snapshot] = useState(papers)
  const auto = useRef(new Map<string, Promise<string[]>>())
  const root = useRef<HTMLDivElement>(null)
  const timer = useRef<number | undefined>(undefined)
  const writing = tab === '글쓰기'
  const active = studies.find(s => s.id === id)
  const byID = new Map(studies.map(s => [s.id, s]))
  const creditFor = (s: Study) => byID.get(primary.get(s.id) ?? s.id) ?? s
  const conflicts = duplicateIds(studies.filter(s => creditFor(s) === s))
  const filter = query.toLowerCase().trim()
  const visible = studies.filter(s => (!reviewOnly || !verified(s) || conflicts.has(s.id)) &&
    [s.meta.title, s.meta.authors, s.meta.year, s.meta.doi].some(value => value.toLowerCase().includes(filter)))

  function notify(message: string) {
    setNotice(message)
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setNotice(''), 4200)
  }

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    root.current?.focus()
    return () => { clearTimeout(timer.current); previous?.focus() }
  }, [])

  useEffect(() => {
    let alive = true
    async function load() {
      setLoading(true)
      setProblem('')
      try {
        const list: Study[] = []
        const drafts = parseDrafts(await reader.LoadData('writing', ''))
        const groups = parseGroups(await reader.LoadData('duplicates', ''), new Set(snapshot.map(s => s.id)))
        for (const paper of snapshot) {
          if (!alive) return
          const [meta, raw] = await Promise.all([reader.Metadata(paper.id), reader.LoadData('evidence', paper.id)])
          list.push({ id: paper.id, meta, evidence: parseEvidence(raw), memo: paper.memo })
        }
        if (!alive) return
        setStudies(list)
        setPrimary(new Map(groups.flatMap(g => g.ids.map(key => [key, g.primary] as const))))
        setDrafts(drafts)
        const first = list.find(s => s.id === current) ?? list[0]
        select(first?.id)
      } catch {
        if (alive) setProblem('연구 자료를 불러오지 못했습니다. 저장된 내용은 그대로 유지됩니다.')
      } finally { if (alive) setLoading(false) }
    }
    load()
    return () => { alive = false }
  }, [snapshot, current, retry])

  const getExcerpts = useCallback((key: string) => {
    const result = auto.current.get(key)
    if (result) return result
    const request = reader.Excerpts(key).catch(error => { auto.current.delete(key); throw error })
    auto.current.set(key, request)
    return request
  }, [])

  function persist(action: Promise<void>) {
    setSaveStatus('saving')
    trackWrite(action).then(() => setSaveStatus('saved'), () => setSaveStatus('failed'))
  }
  function update(s: Study, value: Partial<Pick<Study, 'meta'|'evidence'>>) {
    setStudies(prev => prev.map(row => row.id === s.id ? { ...row, ...value } : row))
    if (value.meta) persist(writes.put('metadata/' + s.id, () => reader.SaveMetadata(s.id, value.meta!)))
    if (value.evidence) persist(writes.put('evidence/' + s.id, () => reader.SaveData('evidence', s.id, JSON.stringify(value.evidence))))
  }
  function saveDrafts(next: Draft[]) {
    setDrafts(next)
    persist(writes.put('writing', () => reader.SaveData('writing', '', JSON.stringify(next))))
  }
  async function leave(key?: string, page?: number) {
    if (leaving) return
    setLeaving(true)
    try {
      await trackWrite(writes.flush())
      await refresh()
      close()
      if (key) openPaper(key, page)
    } catch {
      setLeaving(false)
      setSaveStatus('failed')
      const empty = studies.find(s => !s.meta.title.trim())
      if (empty) { select(empty.id); setTab('서지 관리'); notify('논문 제목을 입력해 주세요.') }
      else notify('연구 자료 저장을 확인하지 못했습니다. 다시 저장해 주세요.')
    }
  }
  async function output(name: string, body: string, images?:string[]) {
    try { if (await (images?.length ? reader.ExportMarkdown(name,body,images) : reader.Export(name, body))) notify('내보내기 완료') }
    catch (e) { notify(typeof e === 'string' ? e : '파일을 저장하지 못했습니다. 저장 위치와 파일 이름을 확인하세요.') }
  }
  function exportRefs(format: string, items: Study[]) {
    const ready = [...new Set(items.map(creditFor))].filter(verified)
    if (!ready.length) { notify('원문 대조를 확인한 서지가 없습니다.'); return }
    if (duplicateIds(ready).size) { notify('같은 DOI가 여러 논문에 등록되어 있습니다. 내보낼 논문을 한 편씩 선택하세요.'); return }
    const rows = ready.map(s => s.meta)
    output('나란히 서지 ' + rows.length + '편.' + format, format === 'ris' ? ris(rows) : bibtex(rows))
  }
  const hasRight = !!active || writing
  function grip(side: 'left' | 'right') {
    const isLeft = side === 'left'
    const value = isLeft ? left : right
    const resize = (v: number) => (isLeft ? setLeft : setRight)(Math.max(isLeft ? 180 : 240, Math.min(490, v)))
    function start(event: PointerEvent<HTMLDivElement>) {
      const node = event.currentTarget
      node.setPointerCapture(event.pointerId)
      node.onpointermove = e => resize(value + (e.clientX - event.clientX) * (isLeft ? 1 : -1))
      node.onlostpointercapture = () => { node.onpointermove = null }
    }
    return <div role="separator" tabIndex={0} aria-label={isLeft ? '왼쪽 패널 너비' : '오른쪽 패널 너비'}
      aria-orientation="vertical" aria-valuenow={value} aria-valuemin={isLeft ? 180 : 240} aria-valuemax={490}
      className={'rs-grip rs-grip-' + side} onPointerDown={start} onDoubleClick={() => resize(isLeft ? 240 : 310)}
      onKeyDown={event => {
        if (event.key === 'ArrowRight' || event.key === 'ArrowLeft')
          resize(value + ((event.key === 'ArrowRight') === isLeft ? 12 : -12))
      }}/>
  }
  const exportCount = new Set(visible.map(creditFor).filter(verified)).size
  return <div className="rs-workspace" role="dialog" aria-modal="true" aria-label="연구실" ref={root} tabIndex={-1}
    onKeyDown={e => {
      e.stopPropagation()
      if (e.key === 'Escape' && !e.nativeEvent.isComposing) leave()
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); persist(writes.flush()) }
    }}>
    <div className="rs-top">
      <div className="rs-line"><BookOpen/><b>연구실</b>
        <button aria-label="왼쪽 패널" aria-pressed={!hideLeft} onClick={() => setHideLeft(!hideLeft)}><PanelLeft/></button></div>
      <nav className="rs-switch" aria-label="연구 도구">
        {Object.entries(tabs).map(([name, Icon]) => <button key={name} aria-pressed={tab === name}
          onClick={() => setTab(name as Tab)}><Icon/>{name}</button>)}
      </nav>
      <div className="rs-line rs-end">
        <span className="rs-save" role="status">{saveStatus === 'failed' ?
          <button className="rs-warning" onClick={() => persist(writes.flush())}>저장 실패 · 재시도</button> :
          saveStatus === 'saving' ? '저장 중…' : <><Check/>자동 저장</>}</span>
        {hasRight && <button aria-label="오른쪽 패널" aria-pressed={!hideRight} onClick={() => setHideRight(!hideRight)}><PanelRight/></button>}
        <button aria-label="연구실 닫기" title="연구실 닫기" disabled={leaving} onClick={() => leave()}><X/></button>
      </div>
    </div>
    {loading || problem ? <div className="rs-empty">
      {problem ? <>{problem}<button className="rs-outline" onClick={() => setRetry(retry + 1)}>다시 시도</button></> : <><LoaderCircle className="spin"/>연구 자료 불러오는 중</>}
    </div> : <div className={'rs-body' + (hideLeft ? ' rs-no-left' : '') + (hideRight || !hasRight ? ' rs-no-right' : '')}
      style={{ '--rs-l': left + 'px', '--rs-r': right + 'px' } as CSSProperties} inert={leaving}>
      {!hideLeft && grip('left')}
      {hasRight && !hideRight && grip('right')}
      {!writing && <>
        <div className="rs-side rs-left">
          <h3>논문 보관함 <small>{studies.length}편</small></h3>
          <label className="rs-filter"><Search/><input placeholder="제목·저자·연도·DOI" value={query} onChange={e => setQuery(e.target.value)}/></label>
          <label className="rs-check"><input type="checkbox" checked={reviewOnly} onChange={e => setReviewOnly(e.target.checked)}/>검토할 서지만</label>
          <div className="rs-list">
            {visible.map(s => <button key={s.id} aria-pressed={s === active} onClick={() => select(s.id)}>
              <span><b>{s.meta.title || '제목 입력 필요'}</b><small>{verified(s) && <CheckCircle2/>}
                {[s.meta.year, normalize(s.meta).authors.split(';')[0]].filter(Boolean).join(' · ') || '서지 미입력'}</small>
                {conflicts.has(s.id) && <small className="rs-warning">DOI 중복</small>}</span>
            </button>)}
            {!visible.length && <p className="rs-help">표시할 논문이 없습니다.</p>}
          </div>
          <button className="rs-outline" disabled={!active} onClick={() => leave(id)}><BookOpen/>PDF로 돌아가기</button>
        </div>
        <div className="rs-catalog-head">
          <div className="rs-line rs-ellipsis">{active && <button onClick={() => leave(active.id)}><span>{active.meta.title}</span><ArrowUpRight/></button>}</div>
          <div className="rs-line">
            <select aria-label="자료 내보내기" disabled={!visible.length} value="" onChange={e => exportRefs(e.target.value, visible)}>
              <option value="" disabled>내보내기</option>
              <option value="ris">검토한 서지 {exportCount}편 (.ris)</option>
              <option value="bib">검토한 서지 {exportCount}편 (.bib)</option>
            </select>
          </div>
        </div>
        {!active ? <div className="rs-center rs-empty">보관함에 PDF를 추가한 뒤 서지를 정리하세요.</div> :
          <MetadataForm key={id} study={active} credit={creditFor(active)} duplicate={conflicts.has(id)}
            update={meta => update(active, { meta })} evidence={evidence => update(active, { evidence })}
            exportRecords={fmt => exportRefs(fmt, [active])}/>}
      </>}
      <div className="rs-drafts" hidden={!writing}>
        <ResearchWriting drafts={drafts} save={saveDrafts} studies={studies} study={writing ? active : undefined}
          credit={active && creditFor(active)} select={select} open={page => leave(id, page)}
          editMetadata={() => { if (active) select(creditFor(active).id); setTab('서지 관리') }} notify={notify} output={output} getExcerpts={getExcerpts}/>
      </div>
    </div>}
    {notice && <div className="rs-notice" role="status">{notice}</div>}
  </div>
}
