import {DraftObject} from './DraftObject'
import DraftEditor, {type Insert} from './DraftEditor'
import { useRef, useState } from 'react'
import { ArrowDown, ArrowUp, BookOpen, CheckCheck, Download, Minus, Plus, Trash2 } from 'lucide-react'
import { link, newDraft, renderDraft, sourceFor, templates, verified, type Draft, type Section, type Study } from './researchData'
import { Sources } from './ResearchSources'

interface Props {
  drafts: Draft[]
  save: (drafts: Draft[]) => void
  studies: Study[]
  study?: Study
  credit?: Study
  select: (id: string) => void
  open: (page?: number) => void
  getExcerpts: (id: string) => Promise<string[]>
  editMetadata: () => void
  notify: (message: string) => void
  output: (name: string, body: string, images?:string[]) => void
}

const guidance: Record<string, string> = {
  '국문 초록': '연구의 목적, 방법, 핵심 결과와 의미를 한 문단으로 요약하세요.',
  '서론': '선행 연구에서 아직 풀리지 않은 문제와 이 연구가 답할 질문을 적으세요.',
  '이론적 배경': '핵심 개념을 정의하고 선행 연구의 공통점과 차이를 살펴보세요.',
  '연구 방법': '대상, 선정 기준, 절차, 측정 도구, 분석 방법과 윤리 검토 사항을 기록하세요.',
  '연구 결과': '연구 질문에 따라 결과를 제시하고 수치를 표와 대조하세요.',
  '논의': '선행 연구와 비교하고 결과를 다르게 설명할 가능성도 검토하세요.',
  '결론': '연구 질문에 답하고 한계와 후속 연구 과제를 적으세요.',
  '문헌 선정': '검색한 곳과 기간, 검색어, 포함·제외 기준과 최종 선정 편수를 기록하세요.',
  '주제별 분석': '연구별 대상과 방법을 대조하고 서로 상반되는 결과도 인용하세요.',
  'Abstract': '연구 질문과 분석 결과가 국문 초록과 일치하는지 확인하세요.',
}

export default function ResearchWriting({ drafts, save, studies, study, credit = study, select, open, getExcerpts, editMetadata, notify, output }: Props) {
  const [draftIndex, setDraftIndex] = useState(0)
  const [index, setIndex] = useState(0)
  const [size, setSize] = useState(17)
  const [preview, setPreview] = useState(false)
  const [audit, setAudit] = useState(false)
  const [confirm, setConfirm] = useState<'원고'|'절'>()
  const [query, setQuery] = useState('')
  const editor = useRef<Insert>(null)
  const draft = drafts[draftIndex]
  const section = draft.sections[index]
  const rendered = renderDraft(draft)
  const filter = query.toLowerCase().trim()
  const filtered = studies.filter(s => [s.meta.title, s.meta.authors, s.meta.doi].some(v => v.toLowerCase().includes(filter)))
  const old = draft.sources.find(s => s.id === credit?.id)
  const changed = credit && old && old.reference !== sourceFor(credit).reference
  const count = draft.sections.filter(s => s.body.trim()).length

  function update(next: Draft) {
    save(drafts.map((d, i) => i === draftIndex ? next : d))
  }
  function changeSection(next: Section) {
    update({ ...draft, sections: draft.sections.map((s, i) => i === index ? next : s) })
  }
  function activate(d: number, s = 0) {
    setDraftIndex(d)
    setIndex(s)
    setPreview(false)
    setConfirm(undefined)
  }
  function addDraft(template: keyof typeof templates) {
    save([newDraft(template), ...drafts])
    activate(0)
  }
  function move(delta: number) {
    const sections = draft.sections.slice()
    sections.splice(index + delta, 0, ...sections.splice(index, 1))
    update({ ...draft, sections })
    activate(draftIndex, index + delta)
  }
  function remove() {
    if (confirm === '절') {
      update({ ...draft, sections: draft.sections.filter((_, i) => i !== index) })
      activate(draftIndex, Math.max(0, index - 1))
    } else {
      save(drafts.length > 1 ? drafts.filter((_, i) => i !== draftIndex) : [newDraft()])
      activate(0)
    }
  }
  function insert(value: string, citation = false, image?:string) {
    if (preview) { notify('편집으로 전환한 뒤 삽입할 위치를 선택하세요.'); return }
    editor.current?.(value,citation,image)
  }
  function edited(section:Section,citation:boolean) {
    const next={...draft,sections:draft.sections.map((s,i)=>i===index?section:s)}
    update(citation && credit ? link(next,sourceFor(credit)) : next)
  }
  function download(format: string) {
    if (rendered.invalid) {
      setAudit(true)
      notify('연결이 끊긴 인용 기호를 먼저 확인하세요.')
      return
    }
    const name = draft.title.trim().replace(/[\\/:*?"<>|]/g, '-').slice(0, 80) || '원고'
    const result=format==='md'?renderDraft(draft,true):rendered
    if ((format==='hwpx'||format==='txt') && result.blocks.some(b=>b.runs.some(r=>r.object)))
      notify('그림과 표 서식은 Word 또는 Markdown으로 저장하세요.')
    output(name + '.' + format, format === 'docx' ? 'NARANHI-DOCX/1\n'+JSON.stringify(result.blocks) : result.output, result.images)
  }
  return <>
    <div className="rs-side rs-left">
      <div className="rs-line rs-apart"><h3>내 원고 {drafts.length}</h3>
        <select aria-label="새 원고" value="" onChange={e => addDraft(e.target.value as keyof typeof templates)}>
          <option value="" disabled>＋ 새 원고</option>
          {Object.keys(templates).map(name => <option key={name}>{name}</option>)}
        </select>
      </div>
      <select aria-label="원고 선택" value={draftIndex} onChange={e => activate(Number(e.target.value))}>
        {drafts.map((d, i) => <option key={i} value={i}>{d.title.trim() || '제목 없는 원고'}</option>)}
      </select>
      <hr/>
      <div className="rs-line rs-apart"><h3>목차</h3>
        <button title="절 추가" aria-label="절 추가" onClick={() => {
          update({ ...draft, sections: [...draft.sections, { title: '새 절', body: '' }] })
          activate(draftIndex, draft.sections.length)
        }}><Plus/></button>
      </div>
      <div className="rs-outline-list">
        {draft.sections.map((s, i) => <button key={i} aria-pressed={i === index} onClick={() => activate(draftIndex, i)}>
          <small>{i + 1}</small><span>{s.title || '제목 없는 절'}</span>{s.body.trim() && <i/>}</button>)}
      </div>
      {confirm ? <div className="rs-confirm" role="alert">현재 {confirm === '절' ? '절을' : '원고를'} 삭제할까요?
        <div className="rs-line"><button onClick={() => setConfirm(undefined)}>취소</button><button className="danger" onClick={remove}>삭제</button></div>
      </div> : <>
        <div className="rs-line">
          <button aria-label="절 위로" title="절 위로" disabled={!index} onClick={() => move(-1)}><ArrowUp/></button>
          <button aria-label="절 아래로" title="절 아래로" disabled={index === draft.sections.length - 1} onClick={() => move(1)}><ArrowDown/></button>
          <button aria-label="절 삭제" title="절 삭제" disabled={draft.sections.length === 1} onClick={() => setConfirm('절')}><Trash2/></button>
        </div>
        <button className="rs-quiet" onClick={() => setConfirm('원고')}>원고 삭제</button>
      </>}
    </div>
    <div className="rs-center rs-writing">
      <div className="rs-writing-tools">
        <div className="rs-switch">{['편집', '미리보기'].map((label, i) =>
          <button key={label} aria-pressed={preview === !!i} onClick={() => setPreview(!!i)}>{label}</button>)}</div>
        <span className="grow"/>
        <label className="rs-line"><Download/><select aria-label="원고 내보내기" value="" onChange={e => download(e.target.value)}>
          <option value="" disabled>내보내기</option>
          <option value="docx">Word (.docx)</option><option value="hwpx">한글 (.hwpx)</option>
          <option value="md">Markdown</option><option value="txt">텍스트</option>
        </select></label>
      </div>
      {preview ? <article className="rs-preview rs-copyable" style={{ fontSize: size }}>{rendered.blocks.map((block,i)=>
        <div key={i} className={block.heading?'rs-heading':''}>{block.runs.map((r,j)=>
          r.object?<DraftObject key={j} data={r.object}/>:<span key={j} style={{fontWeight:r.bold?700:undefined,fontStyle:r.italic?'italic':undefined}}>{r.text}</span>)}</div>)}</article> :
        <div className="rs-editor">
          <input aria-label="원고 제목" placeholder="원고 제목" value={draft.title} onChange={e => update({ ...draft, title: e.target.value })}/>
          <input aria-label="절 제목" placeholder="절 제목" value={section.title} onChange={e => changeSection({ ...section, title: e.target.value })}/>
          <p className="rs-help">{guidance[section.title] || '이 절의 핵심 생각을 먼저 적고, 문단마다 근거와 해석을 구분하세요.'}</p>
          <DraftEditor key={draftIndex + '-' + index} section={section} size={size} insert={editor} change={edited}/>
        </div>}
      <div className="rs-line rs-writing-status">
        <small>작성한 절 {count} / {draft.sections.length}　{section.body.length.toLocaleString()}자</small>
        <span className="grow"/>
        <button onClick={() => setAudit(true)}><CheckCheck/>인용 {rendered.refs.length}</button>
        <button disabled={size <= 13} aria-label="글자 작게" onClick={() => setSize(size - 1)}><Minus/></button>
        <button disabled={size >= 30} aria-label="글자 크게" onClick={() => setSize(size + 1)}><Plus/></button>
      </div>
    </div>
    <div className="rs-side rs-right">
      <div className="rs-switch">
        <button aria-pressed={!audit} onClick={() => setAudit(false)}>보관함</button>
        <button aria-pressed={audit} onClick={() => setAudit(true)}>인용 점검 {rendered.refs.length}</button>
      </div>
      {audit ? <>
        <h3>참고문헌</h3>
        {rendered.invalid && <p className="rs-warning">인용 기호 ⟦ ⟧가 손상됐거나 원고에 연결되지 않았습니다. 기호 전체를 다시 삽입하세요.</p>}
        {!rendered.refs.length && <p className="rs-help">본문에 인용을 삽입하면 참고문헌이 자동으로 만들어집니다.</p>}
        {rendered.refs.map(ref => {
          const match = studies.find(s => s.id === ref.id)
          const different = match && verified(match) && sourceFor(match).reference !== ref.reference
          return <div key={ref.id} className="rs-source">
            <p className="rs-copyable">{ref.reference}</p>
            {!match || !verified(match) ? <small>보관함에서 원문과 대조한 서지를 찾지 못했습니다. 인용 당시의 내용을 유지합니다.</small> :
              different && <button className="rs-soft" onClick={() => update(link(draft, sourceFor(match)))}>변경된 서지로 갱신</button>}
            {match && <button onClick={() => { select(match.id); setAudit(false); setQuery('') }}><BookOpen/>자료 보기</button>}
          </div>
        })}
      </> : studies.length ? <>
        <input className="rs-filter" aria-label="인용할 논문 검색" placeholder="제목·저자·DOI 검색" value={query} onChange={e => setQuery(e.target.value)}/>
        <select aria-label="인용할 논문" value={study?.id ?? ''} onChange={e => {select(e.target.value); setQuery('')}}>
          {!filtered.some(s => s.id === study?.id) && <option value="" disabled>{filtered.length ? '논문 선택' : '검색 결과 없음'}</option>}
          {filtered.map(s => <option key={s.id} value={s.id}>{s.meta.title}</option>)}
        </select>
        {study && <>
          <button className="rs-paper-title" onClick={() => open()}><BookOpen/>{study.meta.title}</button>
          {changed && <p className="rs-warning">저장된 서지가 바뀌었습니다. 다시 인용하면 이 원고의 기존 인용도 갱신됩니다.</p>}
          <Sources key={study.id} study={study} credit={credit} insert={insert} open={open} getExcerpts={getExcerpts} edit={editMetadata}
            cite={() => insert(sourceFor(credit ?? study).marker, true)}/>
        </>}
      </> : <p className="rs-help">논문 보관함에 PDF를 추가하면 인용과 발췌를 삽입할 수 있습니다.</p>}
    </div>
  </>
}
