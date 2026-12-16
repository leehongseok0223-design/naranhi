// Keep the bundled download and its checksum together if the public feed is unavailable.
(async () => {
  const repo = 'leehongseok0223-design/naranhi'
  const base = 'https://github.com/'+repo+'/releases/'
  const api = 'https://api.github.com/repos/'+repo
  const files = {windows:'Naranhi-Unified-Windows-x64.exe', mac:'Naranhi-Unified-Mac.zip'}
  const packages = new Map([
    [files.windows,'windows'], ['Naranhi-Unified-Windows-x64.zip','windows'], ['Naranhi-Windows-x64.zip','windows'],
    [files.mac,'mac'], ['Naranhi-Mac.zip','mac']
  ])
  async function get(path) {
    const response = await fetch(api+path,{credentials:'omit',referrerPolicy:'no-referrer'})
    if (!response.ok) throw Error('GitHub '+response.status)
    return response.json()
  }
  const pageSize = 100
  const releasePage = page => get('/releases?per_page='+pageSize+(page>1?'&page='+page:''))
  // Include the older ZIP distributions, but not documentation, checksums,
  // drafts or previews. Keep the dated snapshot until every page is available.
  async function downloadCounts(first) {
    const counts = {}
    const seen = new Set()
    let rows = first
    for (let page=1;;page++) {
      if (!Array.isArray(rows) || rows.length>pageSize) return
      const before = seen.size
      for (const release of rows) {
        if (!Number.isSafeInteger(release.id)) return
        if (seen.has(release.id)) continue
        seen.add(release.id)
        if (release.draft || release.prerelease || !/^v\d+\.\d+(?:\.\d+)?$/.test(release.tag_name)) continue
        for (const asset of release.assets) {
          const os = packages.get(asset.name)
          if (!os || asset.state!=='uploaded' || !Number.isSafeInteger(asset.size) || asset.size<=0 ||
              asset.browser_download_url!==base+'download/'+release.tag_name+'/'+asset.name) continue
          if (!Number.isSafeInteger(asset.download_count) || asset.download_count<0) return
          counts[os]=(counts[os] ?? 0)+asset.download_count
        }
      }
      if (rows.length<pageSize) break
      if (seen.size===before) return
      rows=await releasePage(page+1)
    }
    // An incomplete feed must not turn a missing platform into zero downloads.
    if (Number.isSafeInteger(counts.windows+counts.mac)) return counts
  }
  async function showStats(first) {
    const [counts,metadata] = await Promise.all([downloadCounts(first),get('')])
    const stars=metadata.stargazers_count
    if (!counts || !Number.isSafeInteger(stars) || stars<0) return
    const values={...counts,total:counts.windows+counts.mac,stars}
    const format=new Intl.NumberFormat('ko-KR')
    for (const node of document.querySelectorAll('[data-stat]')) {
      node.textContent=format.format(values[node.dataset.stat])
    }
    document.querySelector('.stats-date').hidden=true
  }
  const newer = (a,b) => {
    const other = b.split('.').map(Number)
    for (const [i,n] of a.split('.').map(Number).entries()) if (n !== other[i]) return n > other[i]
    return false
  }
  const first = await releasePage(1)
  showStats(first).catch(()=>{})
  const releases = first.filter(r => !r.draft && !r.prerelease &&
    /^v\d+\.\d+\.\d+$/.test(r.tag_name) && Array.isArray(r.assets))
    .sort((a,b)=>newer(a.tag_name.slice(1),b.tag_name.slice(1))?-1:1)
  const history = document.createDocumentFragment()
  const latest = {}
  for (const r of releases) {
    const version = r.tag_name.slice(1)
    const platforms = []
    for (const [key,name] of Object.entries(files)) {
      const url = base+'download/'+r.tag_name+'/'+name
      const asset = r.assets.find(a=>a.name===name && a.state==='uploaded' && a.size>0 && a.browser_download_url===url)
      if (!asset) continue
      platforms.push(key==='windows'?'Windows':'Mac')
      if (latest[key] || !/^sha256:[0-9a-f]{64}$/.test(asset.digest)) continue
      const labels = document.querySelectorAll('[data-version="'+key+'"]')
      if (newer(labels[0].textContent,version)) continue
      const links = document.querySelectorAll('a.action[href$="/'+name+'"]')
      const command = [...document.querySelectorAll('pre')].find(n=>n.textContent.includes(name) && /[0-9a-f]{64}/.test(n.textContent))
      if (!links.length || !command) continue
      latest[key]=version
      command.textContent=command.textContent.replace(/[0-9a-f]{64}/,asset.digest.slice(7))
      links.forEach(n=>{n.href=url})
      labels.forEach(n=>{n.textContent=version})
    }
    if (!platforms.length || history.childElementCount>=5) continue
    const item=document.createElement('details')
    item.open=!history.childElementCount
    const heading=document.createElement('summary')
    const title=(r.name||'').split(' · ').slice(1).join(' · ')
    heading.textContent=platforms.join(' · ')+' '+version+(title?' · '+title:'')
    item.append(heading)
    const list=document.createElement('ul')
    for (const line of (r.body||'').split(/\r?\n/)) {
      if (/^##\s+설치/.test(line)) break
      if (!/^[-*] /.test(line) || list.childElementCount>=5) continue
      const bullet=document.createElement('li')
      bullet.textContent=line.slice(2).replace(/\*\*/g,'')
      list.append(bullet)
    }
    if (list.childElementCount) item.append(list)
    const notes=document.createElement('a')
    notes.href=base+'tag/'+r.tag_name
    notes.textContent='변경 내역 전체 보기'
    item.append(notes)
    history.append(item)
  }
  const mac = document.querySelector('#requirements [data-version="mac"]')
  mac.hidden = mac.textContent===document.querySelector('#requirements [data-version="windows"]').textContent
  if (history.childElementCount && latest.windows) document.querySelector('#release-history').replaceChildren(history)
})().catch(()=>{})
