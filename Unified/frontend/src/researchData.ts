import type { Metadata } from './bridge'

export const excerpts = ['초록', '연구 방법', '연구 결과', '논의·결론'] as const
// Retain every legacy property when updating bibliographic verification.
export type Evidence = { verified?: string; [key:string]: string | undefined }
export type Study = { id: string; meta: Metadata; evidence: Evidence; memo: string }
export const labels = {
  title: '논문 제목', authors: '저자', year: '발행 연도', journal: '학술지',
  volume: '권', issue: '호', pages: '쪽수 또는 논문 번호', doi: 'DOI',
}
export const entries = <T extends object>(obj: T) => Object.entries(obj) as [keyof T, string][]
const clean = (text: string) => text.replace(/[\s\p{Cc}]+/gu, ' ').trim()
const authors = (text: string) => text.split(/[;\n]+/).map(clean).filter(Boolean)

export function normalize(meta: Metadata) {
  const result = { ...meta }
  for (const [key] of entries(labels)) result[key] = clean(meta[key] ?? '')
  result.authors = authors(meta.authors ?? '').join('; ')
  result.doi = result.doi.replace(/^(https?:\/\/(dx\.)?doi\.org\/|doi:\s*)/i, '')
  result.pages = result.pages.replace(/(\d)\s*[-—]\s*(?=[A-Za-z]*\d)/g, '$1–')
  return result
}

export function inspect(meta: Metadata) {
  const m = normalize(meta)
  const missing = entries(labels).filter(([k]) => {
    if (k === 'year') return !/^[1-9]\d{3}$/.test(m.year)
    if (k === 'doi') return m.doi && !/^10\.\d{4,9}\/\S+$/i.test(m.doi)
    if (k === 'authors') return !m.authors || authors(m.authors).some(s => s.startsWith(','))
    return k !== 'issue' && !m[k]
  }).map(([, label]) => label)
  const fingerprint = JSON.stringify(entries(labels).map(([k]) => m[k]))
  return { missing, fingerprint }
}

export function verified(s: Study) {
  const { missing, fingerprint } = inspect(s.meta)
  return !missing.length && s.evidence.verified === fingerprint
}

export function duplicateIds(studies: Study[]) {
  const seen = new Map<string, string>()
  const ids = new Set<string>()
  for (const s of studies) {
    const doi = normalize(s.meta).doi.toLowerCase()
    if (!doi) continue
    const prev = seen.get(doi)
    if (prev) { ids.add(prev); ids.add(s.id) }
    seen.set(doi, s.id)
  }
  return ids
}

function apaName(name: string) {
  const [family, given, suffix] = name.split(',').map(clean)
  if (!given || suffix || /[^\p{Script=Latin}\p{M} .-]/u.test(given)) return name
  const initials = given.replace(/\./g, ' ').trim().split(/\s+/)
    .map(part => part.split('-').filter(Boolean).map(s => s[0].toUpperCase() + '.').join('-')).join(' ')
  return family + ', ' + initials
}

export function formatAPA(meta: Metadata) {
  const m = normalize(meta)
  const names = authors(m.authors).map(apaName)
  const by = names.length > 20 ? names.slice(0, 19).join(', ') + ', … ' + names.at(-1)
    : names.length > 1 ? names.slice(0, -1).join(', ') + ', & ' + names.at(-1) : names[0] ?? ''
  const families = names.map(name => name.split(',')[0])
  const cited = names.length > 2 ? families[0] + ' et al.' : families.join(' & ')
  const punctuate = (s: string) => /[.!?]$/.test(s) ? s : s + '.'
  const volume = m.volume + (m.issue && '(' + m.issue + ')')
  const doi = m.doi && ' https://doi.org/' + m.doi
  return {
    citation: '(' + cited + ', ' + m.year + ')',
    reference: [punctuate(by), '(' + m.year + ').', punctuate(m.title), m.journal + ',', volume + ',', m.pages + '.'].join(' ') + doi,
  }
}

// Only bibliographic fields belong in exchange files. Never include local paths or annotations.
export function ris(records: Metadata[]) {
  return records.map(normalize).map(m => {
    const range = m.pages.match(/^([a-z]*\d+)\s*–\s*([a-z]*\d+)$/i)
    const tags = [['TY', 'JOUR'], ['TI', m.title], ...authors(m.authors).map(a => ['AU', a]),
      ['PY', m.year], ['T2', m.journal], ['VL', m.volume], ['IS', m.issue], ['SP', range?.[1] ?? m.pages],
      ['EP', range?.[2]], ['DO', m.doi]]
    return tags.filter(([, value]) => value).map(([key, value]) => key + '  - ' + value + '\r\n').join('') + 'ER  - \r\n\r\n'
  }).join('')
}

function latex(s: string) {
  const special: Record<string, string> = {
    '\\': '\\textbackslash{}', '{': '\\textbraceleft{}', '}': '\\textbraceright{}',
    '^': '\\textasciicircum{}', '~': '\\textasciitilde{}',
  }
  return s.replace(/[{}\\^~$&#%_]/g, c => special[c] ?? '\\' + c)
}

export function bibtex(records: Metadata[]) {
  const keys = new Map<string, number>()
  return records.map(normalize).map(m => {
    const names = authors(m.authors)
    const key = ((names[0] ?? '').split(',')[0].normalize('NFD').replace(/[^a-z]/gi, '').slice(0, 28) || 'Paper') + m.year
    const count = (keys.get(key.toLowerCase()) ?? 0) + 1
    keys.set(key.toLowerCase(), count)
    const author = names.map(n => / and /i.test(n) ? '{' + latex(n) + '}' : latex(n)).join(' and ')
    const article = m.pages.match(/^article\s+(?:(?:no\.?|number)\s+)?(.+)$/i)
    const data = [['journal', m.journal], ['year', m.year], ['volume', m.volume], ['number', m.issue],
      article ? ['eid', article[1]] : ['pages', m.pages.replace(/–/g, '--')], ['doi', m.doi]]
    const values = ['author = {' + author + '}', 'title = {{' + latex(m.title) + '}}',
      ...data.filter(([, value]) => value).map(([tag, value]) => tag + ' = {' + latex(value) + '}')]
    return '@article{' + key + (count > 1 ? 'v' + count : '') + ',\n  ' + values.join(',\n  ') + '\n}\n'
  }).join('\n')
}

export const templates = {
  '자유 글': ['본문'],
  '연구 논문': ['국문 초록', '서론', '이론적 배경', '연구 방법', '연구 결과', '논의', '결론', 'Abstract'],
  '문헌 고찰': ['국문 초록', '서론', '문헌 선정', '주제별 분석', '논의', '결론', 'Abstract'],
}
export type ObjectData = { caption:string; image?:string; cells?:string[][] }
export type Run = { object?:ObjectData; text: string; bold?: boolean; italic?: boolean }
export type Section = { title: string; body: string; runs?: Run[] }

export function sectionRuns(s: Section): Run[] {
  return Array.isArray(s.runs) && s.runs.every(r => typeof r?.text === 'string') &&
    s.runs.map(r => r.text).join('') === s.body ? s.runs : [{ text: s.body }]
}

// Resolve citations even when a style change crosses the middle of a marker.
function substitute(s: Section, replace: (marker: string) => string): Run[] {
  const runs = sectionRuns(s)
  const out: Run[] = []
  let i = 0, start = 0, pos = 0
  function advance(end: number, copy: boolean) {
    while (pos < end && i < runs.length) {
      const r = runs[i], stop = start + r.text.length
      if (copy && stop > pos) out.push({ ...r, text: r.text.slice(pos - start, end - start) })
      pos = Math.min(stop, end)
      if (pos === stop) { i++; start = stop }
    }
  }
  for (const m of s.body.matchAll(/⟦[^⟦⟧]+⟧/g)) {
    advance(m.index!, true)
    out.push({ ...runs[i], text: replace(m[0]) })
    advance(m.index! + m[0].length, false)
  }
  advance(s.body.length, true)
  return out
}
export type Source = { id: string; marker: string; reference: string; citation: string }
export type Draft = { title: string; sections: Section[]; sources: Source[] }

export function newDraft(template: keyof typeof templates = '자유 글'): Draft {
  return { title: '', sections: templates[template].map(title => ({ title, body: '' })), sources: [] }
}

export function parseDrafts(raw: string): Draft[] {
  if (!raw) return [newDraft()]
  const parsed = JSON.parse(raw)
  const string = (s: unknown) => typeof s === 'string'
  if (!Array.isArray(parsed) || !parsed.length || !parsed.every(d =>
    string(d?.title) && Array.isArray(d.sections) && d.sections.length > 0 &&
    d.sections.every((s: Section) => string(s?.title) && string(s.body)) &&
    Array.isArray(d.sources) && d.sources.every((s: Source) => string(s?.id) &&
      string(s.marker) && /^⟦[^⟦⟧]+⟧$/.test(s.marker) && string(s.reference) && string(s.citation))
  )) throw new Error('원고 형식을 확인해 주세요.')
  return parsed
}

export function parseEvidence(raw: string): Evidence {
  if (!raw) return {}
  const result = JSON.parse(raw)
  if (!result || Array.isArray(result) || typeof result !== 'object' ||
      Object.values(result).some(value => typeof value !== 'string')) throw new Error('저장된 서지 확인 정보를 불러올 수 없습니다.')
  return result
}

// Markers survive section edits. A copied unknown marker must never bind to another work.
export function sourceFor(s: Study): Source {
  const { citation, reference } = formatAPA(s.meta)
  return { id: s.id, citation, reference, marker: '⟦' + citation.slice(1, -1) + ' · ' + s.id.slice(0, 12) + '⟧' }
}

export function link(draft: Draft, source: Source): Draft {
  const prev = draft.sources.find(s => s.id === source.id)
  return {
    ...draft,
    sections: prev ? draft.sections.map(s => {
      if (prev.marker === source.marker || !s.body.includes(prev.marker)) return s
      const runs = substitute(s, m => m === prev.marker ? source.marker : m)
      return { ...s, runs, body: runs.map(r => r.text).join('') }
    }) : draft.sections,
    sources: [...draft.sources.filter(s => s.id !== source.id), source],
  }
}

export function renderDraft(draft: Draft, markdown = false) {
  const sources = new Map(draft.sources.map(s => [s.marker, s]))
  const used = new Set<Source>()
  const title = draft.title.trim() || '제목 없는 원고'
  const blocks: { heading: boolean; runs: Run[] }[] = [{ heading: true, runs: [{text:title}] }]
  const images:string[]=[]
  const sections = draft.sections.map(section => {
    const runs = substitute(section, marker => {
      const source = sources.get(marker)
      if (!source) return marker
      used.add(source)
      return source.citation
    })
    if (section.title.trim()) blocks.push({heading:true, runs:[{text:section.title.trim()}]})
    if (section.body.trim()) blocks.push({heading:false, runs})
    const body = runs.map(r => {
      if (r.object) {
        const {caption,image,cells}=r.object
        if(image){
          if(!markdown)return '\n[그림] '+caption+'\n'
          images.push(image)
          return '\n\n!['+(caption||'그림').replace(/[[\]\\]/g,'\\$&')+'][naranhi-figure-'+images.length+']\n\n'
        }
        if(cells?.length){
          const rows=cells.map(row=>markdown?'| '+row.map(c=>c.replace(/[\\|]/g,'\\$&')).join(' | ')+' |':row.join('\t'))
          if(markdown)rows.splice(1,0,'| '+cells[0].map(()=>'---').join(' | ')+' |')
          return '\n\n'+(caption?caption+'\n\n':'')+rows.join('\n')+'\n\n'
        }
      }
      if (!markdown || !(r.bold || r.italic)) return r.text
      const token = (r.bold ? '**' : '') + (r.italic ? '*' : '')
      return r.text.replace(/^([^\n]*?)$/gm, line => line.replace(/^(\s*)(\S(?:.*\S)?)(\s*)$/, (_, a, b, c) => a + token + b + token + c))
    }).join('')
    return [(markdown ? '## ' : '') + section.title.trim(), body.trim()].filter(Boolean).join('\n\n')
  })
  const refs = [...used].sort((a, b) => a.reference.localeCompare(b.reference, 'ko'))
  if (refs.length) {
    blocks.push({heading:true,runs:[{text:'참고문헌'}]})
    for (const ref of refs) blocks.push({heading:false,runs:[{text:ref.reference}]})
  }
  if (refs.length) sections.push([(markdown ? '## ' : '') + '참고문헌', ...refs.map(s => s.reference)].join('\n\n'))
  const output = [(markdown ? '# ' : '') + title, ...sections].join('\n\n')
  return { refs, output, blocks, images, invalid: /[⟦⟧]/.test(output) }
}
