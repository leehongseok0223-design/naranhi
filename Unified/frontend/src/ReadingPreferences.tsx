import { useLayoutEffect, useMemo, useState } from 'react'
import { RotateCcw } from 'lucide-react'

const fonts={
  auto:['자동','var(--reader-default)'],
  notoSerif:['Noto Serif KR','"Noto Serif KR"'],
  notoSans:['Noto Sans KR','"Noto Sans KR"'],
  human:['휴먼명조','"Naranhi Human","휴먼명조","HumanMyungjo","HYSinMyeongJo-Medium"'],
  nanum:['나눔명조','"Naranhi Nanum","NanumMyeongjo","나눔명조"'],
  apple:['Apple 명조','AppleMyungjo'],
  batang:['바탕','Batang,"바탕"'],
  system:['시스템 고딕','var(--ui)'],
  custom:['설치된 글꼴 직접 입력','']
}
type Font=keyof typeof fonts
// FontFaceSet.check() can succeed even for an unknown local family. Compare
// two different fallback widths so an unavailable face is never offered as
// another name for the automatic choice. Probe only the named choices.
function available(family:string){
  const ctx=document.createElement('canvas').getContext('2d')
  if(!ctx)return true
  const width=(fallback:string)=>{
    ctx.font='36px '+family+','+fallback
    return ctx.measureText('나란히 읽기 Wi1l 2026').width
  }
  return width('monospace')===width('serif')
}
// A single-weight local face may map light and regular to the same glyphs.
// Adjust ink as well as weight so the choice survives PDF canvas rendering.
const tones={
  light:{label:'연하게',weight:350,ink:'#50575d'},
  normal:{label:'보통',weight:400,ink:'#252a2e'},
  dark:{label:'진하게',weight:600,ink:'#0b0d0f'},
}
type Tone=keyof typeof tones
const key='naranhi.reading.typography'
const defaults={name:'auto' as Font,custom:'',size:18,tone:'normal' as Tone}
function read(){
  try{
    const saved=JSON.parse(localStorage.getItem(key)??'null')
    if(saved&&typeof saved.name==='string'&&Object.hasOwn(fonts,saved.name)&&typeof saved.custom==='string'&&
      Number.isInteger(saved.size)&&saved.size>=14&&saved.size<=30){
      if(typeof saved.tone!=='string'||!Object.hasOwn(tones,saved.tone))saved.tone=defaults.tone
      return saved as typeof defaults
    }
  }catch{ /* use system defaults */ }
  return defaults
}

export function useReadingPreferences(){
  const [style,set]=useState(read)
  const [error,warn]=useState(false)
  function update(value:typeof defaults){
    set(value)
    try{localStorage.setItem(key,JSON.stringify(value));warn(false)}catch{warn(true)}
  }
  const [missing,setMissing]=useState<Set<string>>(new Set())
  useLayoutEffect(()=>{
    let active=true
    const local=Object.entries(fonts).filter(([k])=>!['auto','system','custom'].includes(k))
    const check=()=>{if(active)setMissing(new Set(local.filter(([,v])=>!available(v[1])).map(([k])=>k)))}
    check()
    document.fonts.ready.then(check)
    document.fonts.addEventListener('loadingdone',check)
    return ()=>{active=false;document.fonts.removeEventListener('loadingdone',check)}
  },[])
  const custom=style.custom.trim()?'"'+CSS.escape(style.custom.trim())+'"':''
  const unknown=useMemo(()=>!!custom&&!available(custom),[custom])
  const fallback=style.name==='custom'?unknown:missing.has(style.name)
  const face=style.name==='custom'?custom:fonts[style.name][1]
  const family=!face||fallback?fonts.auto[1]:face.startsWith('var(')?face:face+',var(--reader-default)'
  const tone=tones[style.tone]
  useLayoutEffect(()=>{
    const root=document.documentElement.style
    root.setProperty('--reader-serif',family)
    root.setProperty('--text-size',style.size+'px')
    root.setProperty('--reader-ink',tone.ink)
    root.setProperty('--reader-weight',String(tone.weight))
    window.dispatchEvent(new Event('naranhi-typography'))
  },[family,style.size,tone])
  return <div className="reading-preferences">
    <div className="ts-row"><b>읽기 화면</b>
      <button onClick={()=>update(defaults)}><RotateCcw/>기본값 복원</button></div>
    <label>글씨체<select value={style.name} onChange={e=>update({...style,name:e.target.value as Font})}>
      {Object.entries(fonts).map(([k,[name]])=><option key={k} value={k} disabled={missing.has(k)}>
        {name}{missing.has(k)?' · 사용 불가':''}
      </option>)}
    </select></label>
    {style.name==='custom'&&<input aria-label="설치된 글꼴 이름" placeholder="예) 맑은 고딕" maxLength={80}
      value={style.custom} onChange={e=>update({...style,custom:e.target.value})}/>}
    <p role="status">{fallback?'이 기기에서 글꼴을 찾을 수 없어 자동 글꼴로 표시합니다.':
      '글꼴을 바꾸면 아래 예시와 열려 있는 번역문에 바로 적용됩니다.'}</p>
    <div className="reader-tone" role="group" aria-label="본문 진하기">
      <b>본문 진하기</b>
      <div>{(Object.keys(tones) as Tone[]).map(t=>
        <button key={t} type="button" aria-pressed={style.tone===t}
          onClick={()=>update({...style,tone:t})}>{tones[t].label}</button>
      )}</div>
    </div>
    <p>번역문과 텍스트 보기, 저장하는 번역 PDF에 적용됩니다.</p>
    <label>텍스트 보기 글자 크기 <output>{style.size}px</output>
      <input type="range" min="14" max="30" step="1" value={style.size}
        onChange={e=>update({...style,size:Number(e.target.value)})}/></label>
    <div className="reader-sample" style={{fontSize:style.size}}>
      <b>읽기와 기억</b><br/>학생 48명이 글을 읽은 뒤, 기억에 남은 내용을 기록했습니다.
    </div>
    <p>원본 양식에서는 문단 길이에 맞춰 글자 크기와 줄 간격을 자동으로 조절합니다.</p>
    {error&&<p role="alert">이 기기에 읽기 설정을 저장하지 못했습니다.</p>}
  </div>
}
