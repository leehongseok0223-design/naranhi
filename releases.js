// Keep the bundled download and its checksum together if the public feed is unavailable.
(async () => {
  const base = 'https://github.com/leehongseok0223-design/naranhi/releases/'
  const files = {windows:'Naranhi-Unified-Windows-x64.exe', mac:'Naranhi-Unified-Mac.zip'}
  const newer = (a,b) => {
    const other = b.split('.').map(Number)
    for (const [i,n] of a.split('.').map(Number).entries()) if (n !== other[i]) return n > other[i]
    return false
  }
  const response = await fetch('https://api.github.com/repos/leehongseok0223-design/naranhi/releases?per_page=50',
    {credentials:'omit',referrerPolicy:'no-referrer'})
  if (!response.ok) return
  const releases = (await response.json()).filter(r => !r.draft && !r.prerelease &&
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
  if (history.childElementCount && latest.windows) document.querySelector('#release-history').replaceChildren(history)
})().catch(()=>{})
