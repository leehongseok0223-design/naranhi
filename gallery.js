(() => {
  const demo = document.querySelector('#example')
  const stage = demo.querySelector('.shots')
  const controls = demo.querySelector('.shot-controls')
  const buttons = [...controls.querySelectorAll('[data-scene]')]
  const play = controls.querySelector('[data-play]')
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  const chart = '<div class="bars"><div>4분 미만 <b style="width:74%">7.4</b></div><div>4분 이상 <b style="width:81%">8.1</b></div></div>'
  const source = '<small>RESULTS</small><h3>Time spent reading and recall</h3><p>Students chose their own reading pace. <mark>Readers who spent at least four minutes recalled 8.1 items on average.</mark> Other readers recalled 7.4.</p>'
  const result = '4분 이상 읽은 학생들은 평균 8.1문항을 맞혔다.'
  const scenes = [
    ['원문과 번역을 같은 위치에서 대조하세요.',
      '<small>RESEARCH ARTICLE</small><h3>Reading time and recall</h3><h4>Abstract</h4><p>We asked 48 students to read a short story at their own pace. They then answered ten questions without looking back at the story.</p>',
      '<small>연구 논문</small><h3>읽기 시간과 회상 능력</h3><h4>초록</h4><p>학생 48명이 각자 편한 속도로 짧은 이야기를 읽었다. 이후 이야기를 다시 보지 않고 열 문항에 답했다.</p>'],
    ['스캔한 페이지에서 글자를 인식해 번역합니다.',
      '<div class="scan" lang="en"><small>METHOD</small><h3>Reading task</h3><p>Each student read the same story. We recorded the time from the first sentence to the last.</p></div>',
      '<small>문자 인식 완료</small><h3>읽기 과제</h3><p>모든 학생이 같은 이야기를 읽었다. 첫 문장부터 마지막 문장까지 읽는 데 걸린 시간을 기록했다.</p>'],
    ['텍스트 보기에서도 원본 그래프와 번역된 설명을 함께 읽으세요.',
      '<small>RESULTS</small>'+chart+'<p lang="en">Figure 1. Average score out of ten by reading time.</p>',
      '<small>텍스트 보기</small>'+chart+'<p><strong>그림 1.</strong> 읽기 시간에 따른 평균 점수(10점 만점).</p>'],
    ['근거 문장을 표시하고 떠오른 질문을 메모하세요.',source,
      '<small>형광펜 · 2쪽</small><h3>저장한 발췌</h3><p><mark>'+result+'</mark></p><aside>사전 지식도 점수에 영향을 줬을까?</aside>'],
    ['논문에 질문하고 답변의 근거를 원문에서 확인하세요.',source,
      '<small>논문 채팅</small><aside>두 집단의 점수 차이는?</aside><p>평균 8.1점과 7.4점으로 0.7점 차이입니다. 읽는 시간은 학생들이 직접 정했습니다.</p><strong>근거 · 2쪽 연구 결과</strong>']
  ]
  let current = 0, timer, visible = false, playing = !motion.matches
  function schedule() {
    clearTimeout(timer)
    play.textContent = playing ? 'Ⅱ' : '▶'
    play.setAttribute('aria-label', playing ? '일시 정지' : '자동 재생')
    if (playing && visible && !document.hidden) timer = setTimeout(() => show(current + 1), 6000)
  }
  function show(index, manual = false) {
    if (manual) playing = false
    current = (index + scenes.length) % scenes.length
    const [caption,left,right] = scenes[current]
    buttons.forEach((button,i) => button.setAttribute('aria-pressed', String(i === current)))
    demo.querySelector('figcaption').textContent = caption
    stage.innerHTML = '<article lang="en">'+left+'</article><article>'+right+'</article>'
    schedule()
  }
  buttons.forEach((button,i) => button.onclick = () => show(i,true))
  play.onclick = () => { playing = !playing; schedule() }
  controls.querySelector('[data-prev]').onclick = () => show(current-1,true)
  controls.querySelector('[data-next]').onclick = () => show(current+1,true)
  demo.onkeydown = event => {
    if (event.altKey || event.ctrlKey || event.metaKey || !['ArrowLeft','ArrowRight'].includes(event.key)) return
    event.preventDefault()
    show(current + (event.key === 'ArrowLeft' ? -1 : 1),true)
    if (buttons.includes(event.target)) buttons[current].focus({preventScroll:true})
  }
  let start
  stage.ontouchstart = e => { start = e.touches.length === 1 ? e.touches[0] : null }
  stage.ontouchcancel = () => { start = null }
  stage.ontouchend = e => {
    if (!start) return
    const end = e.changedTouches[0], dx = end.clientX-start.clientX, dy = end.clientY-start.clientY
    start = null
    if (Math.abs(dx) > Math.max(40, Math.abs(dy)*1.5)) show(current+(dx<0?1:-1),true)
  }
  document.addEventListener('visibilitychange',schedule)
  motion.onchange = () => { if (motion.matches) { playing = false; schedule() } }
  new IntersectionObserver(([entry]) => {
    visible = entry.intersectionRatio >= .25
    schedule()
  }, {threshold:.25}).observe(stage)
  controls.hidden = false
  show(0)
})()
