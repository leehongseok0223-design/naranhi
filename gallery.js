(() => {
  const gallery = document.querySelector('#example')
  const controls = gallery.querySelector('.shot-controls')
  const track = gallery.querySelector('.shots')
  const slides = [...track.children]
  let current = 0
  function show(index) {
    current = (index + slides.length) % slides.length
    slides.forEach((slide, i) => { slide.hidden = current !== i })
    controls.querySelector('span').textContent = (current + 1) + ' / ' + slides.length
  }
  controls.hidden = false
  controls.firstElementChild.onclick = () => show(current - 1)
  controls.lastElementChild.onclick = () => show(current + 1)
  gallery.addEventListener('keydown', event => {
    if (event.altKey || event.metaKey || event.ctrlKey) return
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return
    event.preventDefault()
    const focused = track.contains(document.activeElement)
    show(current + (event.key === 'ArrowLeft' ? -1 : 1))
    if (focused) slides[current].focus({preventScroll:true})
  })
  let start
  track.addEventListener('touchstart', event => {
    start = event.touches.length === 1 ? event.touches[0] : null
  }, {passive:true})
  track.addEventListener('touchcancel', () => { start = null })
  track.addEventListener('touchend', event => {
    if (!start) return
    const end = event.changedTouches[0]
    const dx = end.clientX - start.clientX
    const dy = end.clientY - start.clientY
    start = null
    if (Math.abs(dx) < Math.max(40, Math.abs(dy)*1.5)) return
    event.preventDefault()
    show(current + (dx < 0 ? 1 : -1))
  }, {passive:false})
  show(0)
})()
