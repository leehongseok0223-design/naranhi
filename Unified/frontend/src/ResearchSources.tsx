import { useEffect, useState } from 'react'
import { ArrowDownToLine, ArrowUpRight, Clipboard, FileSearch, PenLine, Quote, Search } from 'lucide-react'
import { reader, type Mark, type Metadata } from './bridge'
import { entries, excerpts, formatAPA, inspect, labels, normalize, verified, type Evidence, type Study } from './researchData'

export async function copyText(text: string) {
  if (window.runtime?.ClipboardSetText) {
    if (!await window.runtime.ClipboardSetText(text)) throw Error('복사에 실패했습니다.')
  } else await navigator.clipboard.writeText(text)
}

function Copy({ value, label }: { value: string; label: string }) {
  const [status, setStatus] = useState('')
  async function copy() {
    try { await copyText(value); setStatus('복사됨') } catch { setStatus('복사 실패') }
    setTimeout(() => setStatus(''), 1600)
  }
  return <button className="rs-soft" onClick={copy}><Clipboard/>{status || label}</button>
}

interface MetadataProps {
  study: Study
  credit: Study
  update: (meta: Metadata) => void
  evidence: (value: Evidence) => void
  duplicate: boolean
  exportRecords: (format: string) => void
}

export function MetadataForm({ study, credit, update, evidence, duplicate, exportRecords }: MetadataProps) {
  const [candidate, setCandidate] = useState<Metadata>()
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const m = study.meta
  const { fingerprint, missing } = inspect(m)
  const { reference, citation } = formatAPA(m)
  const confirmed = verified(study)
  const doi = normalize(m).doi
  useEffect(() => { setCandidate(undefined); setNotice('') }, [doi])
  async function lookup() {
    setBusy(true)
    setNotice('')
    setCandidate(undefined)
    try {
      const result = normalize(await reader.LookupDOI(doi))
      if (result.doi && result.doi.toLowerCase() !== doi.toLowerCase()) throw Error()
      setCandidate(result)
    } catch { setNotice('서지를 찾지 못했습니다. DOI와 네트워크 설정을 확인하세요.') }
    finally { setBusy(false) }
  }
  function apply() {
    if (!candidate) return
    const next = { ...m }
    for (const [key] of entries(labels)) if (candidate[key]) next[key] = candidate[key]
    update(next)
    setCandidate(undefined)
  }
  return <>
    <div className="rs-center">
      <div className="rs-content">
        <div className="rs-line"><h2>서지 정보</h2><span className="rs-badge">{confirmed ? '원문 대조 완료' : '검토 전'}</span></div>
        <div className="rs-form">
          {entries(labels).map(([key, label]) => <label key={key} className={'rs-field rs-' + key}>
            {label}
            {key === 'authors' || key === 'title' ?
              <textarea aria-label={label} rows={key === 'authors' ? 3 : 2} value={m[key]} onChange={e => update({ ...m, [key]: e.target.value })}
                placeholder={key === 'authors' ? 'Kim, Ji-Min; 이정민' : '제목을 입력하세요'}/> :
              <input aria-label={label} value={m[key]} onChange={e => update({ ...m, [key]: e.target.value })}
                inputMode={key === 'year' ? 'numeric' : 'text'} disabled={busy && key === 'doi'}/>}
            {key === 'authors' && <small>영문 저자는 성, 이름 순으로 적습니다. 저자가 여러 명이면 줄을 바꾸거나 세미콜론으로 구분하세요.</small>}
          </label>)}
        </div>
        {duplicate && <p className="rs-warning">같은 DOI로 등록한 논문이 있습니다. 보관함에서 DOI로 검색해 중복 여부를 확인하세요.</p>}
        <div className="rs-line rs-wrap">
          <button className="rs-soft" onClick={lookup} disabled={busy || !doi || missing.includes('DOI')}><Search/>{busy ? '조회 중…' : 'Crossref 서지 조회'}</button>
          <small>직접 조회할 때만 DOI를 Crossref에 보냅니다.</small>
        </div>
        {notice && <p className="rs-warning">{notice}</p>}
        {candidate && <div className="rs-candidate">
          <h3>Crossref 조회 결과</h3>
          {entries(labels).map(([key, label]) => candidate[key] && <div key={key}><small>{label}</small> {candidate[key]}</div>)}
          <div className="rs-line"><button className="primary" onClick={apply}>조회한 항목 적용</button>
            <button onClick={() => setCandidate(undefined)}>취소</button></div>
        </div>}
      </div>
    </div>
    <div className="rs-side rs-right">
      <h3><Quote/>APA 인용</h3>
      {missing.length ? <p className="rs-help">{missing.join(', ')} 항목을 확인하면 참고문헌이 표시됩니다.</p> :
        <>
          <small>본문 인용</small><p className="rs-copyable">{citation}</p>
          <small>참고문헌</small><p className="rs-copyable">{reference}</p>
          <label className="rs-check"><input type="checkbox" checked={confirmed}
            onChange={e => evidence({ ...study.evidence, verified: e.target.checked ? fingerprint : '' })}/>
            서지를 원문과 대조했습니다</label>
          <div className="rs-line rs-wrap">
            <Copy value={citation} label="인용 복사"/><Copy value={reference} label="참고문헌 복사"/>
          </div>
        </>}
      <hr/>
      <h3><ArrowDownToLine/>서지 내보내기</h3>
      <p className="rs-help">원문과 대조한 서지만 내보냅니다. 파일 경로, 메모와 표시는 포함하지 않습니다.</p>
      {credit !== study && <p className="rs-help">이 문헌은 묶음의 대표 서지로 내보냅니다. 대표 논문은 ‘{credit.meta.title}’입니다.</p>}
      <div className="rs-line"><button className="rs-outline" disabled={!verified(credit)} onClick={() => exportRecords('ris')}>RIS</button>
        <button className="rs-outline" disabled={!verified(credit)} onClick={() => exportRecords('bib')}>BibTeX</button></div>
    </div>
  </>
}

const kinds = { highlight: '형광펜', underline: '밑줄', strike: '취소선', area: '영역' }
export function markText(m: Mark) {
  return '[PDF ' + m.page + '쪽 · ' + (m.side === 'original' ? '원문' : '번역') + '] ' + (m.text || kinds[m.kind])
}

interface SourcesProps {
  study: Study
  credit?: Study
  open: (page?: number) => void
  insert: (text: string, citation?:boolean, image?:string) => void
  edit: () => void
  cite: () => void
  getExcerpts: (id: string) => Promise<string[]>
}

export function Sources({ study, credit = study, open, insert, edit, cite, getExcerpts }: SourcesProps) {
  const [marks, setMarks] = useState<Mark[]>()
  const [values, setValues] = useState<string[]>()
  const [section, setSection] = useState<number>()
  const [error, setError] = useState(false)
  const [marksError, setMarksError] = useState(false)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let active = true
    setError(false)
    setMarksError(false)
    reader.Marks(study.id).then(data => { if (active) setMarks(data ?? []) })
      .catch(() => { if (active) setMarksError(true) })
    getExcerpts(study.id).then(data => { if (active) setValues(data) })
      .catch(() => { if (active) setError(true) })
    return () => { active = false }
  }, [study.id, getExcerpts, retry])

  const selected = section ?? (values?.[2] ? 2 : Math.max(0, values?.findIndex(Boolean) ?? 0))
  const value = values?.[selected]
  const page = value?.match(/\[PDF (\d+)쪽\]/)?.[1]
  return <>
    <div className="rs-line rs-apart"><h3><Quote/>본문 인용</h3><button onClick={edit}><PenLine/>서지 편집</button></div>
    {credit !== study && <small>묶음 대표 서지</small>}
    {verified(credit) ? <>
      <p className="rs-copyable">{formatAPA(credit.meta).reference}</p>
      <button className="rs-soft" onClick={cite}>인용 삽입 {formatAPA(credit.meta).citation}</button>
    </> : <p className="rs-help">서지 편집에서 저자와 연도 등을 입력하고 원문 대조를 확인하면 인용할 수 있습니다.</p>}
    <hr/>
    <div className="rs-line rs-apart"><h3>내 연구 메모</h3>
      {!!study.memo && <button onClick={() => insert(study.memo)}>메모 삽입</button>}</div>
    <p className="rs-copyable">{study.memo || '저장된 메모가 없습니다.'}</p>
    <hr/>
    <h3>저장한 표시 {marks?.length || ''}</h3>
    {marksError ? <p className="rs-warning">표시를 불러오지 못했습니다.</p> :
      marks && !marks.length && <p className="rs-help">PDF에 표시한 문장이 여기에 보입니다.</p>}
    {marks?.map(m => <div key={m.id} className="rs-source">
      <div className="rs-line rs-apart"><button onClick={() => open(m.page)}><ArrowUpRight/>{m.page}쪽 · {m.side === 'original' ? '원문' : '번역'} · {kinds[m.kind]}</button>
        <button onClick={() => m.image ? insert(markText(m),false,m.image) : insert(markText(m))}>{m.image?'그림 삽입':'삽입'}</button></div>
      {m.image && <img loading="lazy" src={m.image} alt={m.page + '쪽 선택 영역'}/>}
      {!!m.text && <p className="rs-copyable">{m.text}</p>}
    </div>)}
    <hr/>
    <details className="rs-excerpts">
      <summary><FileSearch/>원문 발췌 보기</summary>
      <div className="rs-line rs-apart">
        <span>논문 구역</span>
        <select aria-label="발췌할 절" value={selected} onChange={e => setSection(Number(e.target.value))}>
          {excerpts.map((label, i) => <option key={label} value={i}>{label}</option>)}
        </select>
      </div>
      {error ? <p className="rs-warning">원문을 불러오지 못했습니다.</p> :
        value ? <>
          <p className="rs-copyable">{value}</p>
          <div className="rs-line rs-wrap">
            <button className="rs-soft" onClick={() => insert(value)}>발췌 삽입</button>
            <button onClick={() => open(page ? Number(page) : undefined)}><ArrowUpRight/>{page ? page + '쪽 열기' : '원문 열기'}</button>
          </div>
        </> : <p className="rs-help">{values ? '이 절에서 추출한 문장이 없습니다.' : '원문에서 절을 찾는 중…'}</p>}
    </details>
    {(marksError || error) && <button className="rs-outline" onClick={() => setRetry(retry + 1)}>다시 불러오기</button>}
  </>
}
