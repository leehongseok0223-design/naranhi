// Keep both sets of instructions available without JavaScript. Only recommend
// a download on a desktop we recognise. iPadOS can report itself as MacIntel.
(() => {
  const platform = navigator.userAgentData?.platform || navigator.platform || navigator.userAgent
  const mobile = /iPhone|iPad|iPod|Android|Windows Phone/i.test(navigator.userAgent)
  const mac = !mobile && /Mac/i.test(platform) && (navigator.maxTouchPoints || 0) <= 1
  const windows = !mobile && /^Win|Windows NT/i.test(platform)
  const device = mac ? 'mac' : windows ? 'windows' : ''
  const section = document.querySelector('#download')
  const group = section.querySelector('.os-switch')
  const choices = [...group.querySelectorAll('button')]
  const macLink = document.querySelector('.actions a[href="#mac"]')
  const winLink = document.querySelector('.actions a[href="#windows"]')
  const requirements = document.querySelector('#requirements')
  if (windows) {
    // releases.js keeps this URL and the installer checksum in sync.
    winLink.href = section.querySelector('#windows .action').href
    winLink.classList.add('primary', 'action')
    winLink.querySelector('span').textContent = 'Windows용 내려받기'
    macLink.before(winLink)
    requirements.prepend(requirements.querySelector('[data-version="windows"]').parentElement)
  } else if (mac) {
    macLink.classList.add('primary')
    const badge = document.querySelector('.badge [data-version]')
    badge.dataset.version = 'mac'
    badge.textContent = requirements.querySelector('[data-version="mac"]').textContent
    section.querySelector('#windows-on-mac').hidden = false
  }

  function select(os) {
    section.toggleAttribute('data-selected', !!os)
    section.querySelector('#choose-os').hidden = !!os
    for (const button of choices) {
      button.setAttribute('aria-pressed', String(button.getAttribute('aria-controls') === os))
    }
    for (const el of section.querySelectorAll('[data-os]')) {
      el.hidden = os ? el.dataset.os !== os : el.classList.contains('os')
    }
  }

  function fromHash(event) {
    const requested = location.hash.slice(1)
    const target = requested === 'mac' || requested === 'windows' ? document.getElementById(requested) : null
    const needsScroll = event && target?.hidden
    select(target ? requested : device)
    if (needsScroll) target.scrollIntoView()
  }
  for (const button of choices) {
    button.addEventListener('click', () => {
      const os = button.getAttribute('aria-controls')
      select(os)
      try { history.replaceState(history.state, '', '#' + os) } catch { /* The choice works in restricted views too. */ }
    })
  }
  // Reveal the destination before following an in-page anchor, including
  // links from the installation guide and back/forward navigation.
  for (const link of [macLink, winLink]) {
    if (link.hash) link.addEventListener('click', () => select(link.hash.slice(1)))
  }
  group.hidden = false
  fromHash()
  window.addEventListener('hashchange', fromHash)
})()
