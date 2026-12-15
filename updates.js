// 업데이트 소식: GitHub 정식 릴리스를 버전별 글로 그립니다. 불러오지 못하면 페이지에 적어 둔 내용을 그대로 둡니다.
(async () => {
  const repo = 'leehongseok0223-design/naranhi'
  const files = {Windows:'Naranhi-Unified-Windows-x64.exe', Mac:'Naranhi-Unified-Mac.zip'}
  const cmp = (a, b) => {
    const x = a.split('.').map(Number), y = b.split('.').map(Number)
    for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (y[i] || 0) - (x[i] || 0)
    return 0
  }
  const response = await fetch('https://api.github.com/repos/' + repo + '/releases?per_page=100',
    {credentials:'omit', referrerPolicy:'no-referrer'})
  if (!response.ok) return
  const releases = (await response.json())
    .filter(r => !r.draft && !r.prerelease && /^v\d+\.\d+(\.\d+)?$/.test(r.tag_name))
    .sort((a, b) => cmp(a.tag_name.slice(1), b.tag_name.slice(1)))
  if (!releases.length) return
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n }
  const list = document.createDocumentFragment()
  for (const r of releases) {
    const version = r.tag_name.slice(1)
    const article = el('article', 'release'); article.id = r.tag_name
    const meta = el('div', 'meta')
    meta.append(el('span', 'ver', version))
    if (r.published_at) meta.append(el('time', 'date', new Date(r.published_at).toLocaleDateString('ko-KR', {year:'numeric', month:'long', day:'numeric'})))
    const platforms = Object.entries(files).filter(([, name]) => (r.assets || []).some(a => a.name === name)).map(([p]) => p)
    if (platforms.length) meta.append(el('span', 'plat', platforms.join(' · ')))
    const body = el('div')
    const parts = (r.name || '').split(' · ')
    body.append(el('h2', null, parts.length > 1 ? parts.slice(1).join(' · ') : (r.name || '나란히 ' + version)))
    const bullets = el('ul'); let para = ''
    for (const line of (r.body || '').split(/\r?\n/)) {
      if (/^##\s+설치/.test(line)) break
      if (/^[-*] /.test(line)) bullets.append(el('li', null, line.slice(2).replace(/\*\*|`/g, '')))
      else if (!para && line.trim() && !/^#/.test(line)) para = line.replace(/\*\*|`/g, '').trim()
    }
    if (bullets.childElementCount) body.append(bullets)
    else if (para) body.append(el('p', null, para))
    const all = el('a', 'all', 'GitHub에서 전체 변경 내역과 파일 보기 →'); all.href = r.html_url
    body.append(all)
    article.append(meta, body)
    list.append(article)
  }
  document.querySelector('#timeline').replaceChildren(list)
  if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView()
})().catch(() => {})
