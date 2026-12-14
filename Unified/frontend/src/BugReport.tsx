import { useEffect, useState, useRef } from 'react'
import { reader } from './bridge'

export default function BugReport({enabled,onBusy}:{enabled:boolean,onBusy:(busy:boolean)=>void}){
  const [info,setInfo]=useState<string>()
  const [busy,setBusy]=useState(false)
  const [status,setStatus]=useState('')
  useEffect(()=>{void reader.BugReportInfo().then(setInfo,()=>setInfo(''))},[])
  const id=useRef('')
  const [consent,setConsent]=useState(false)
  const ready=enabled && !!info && !busy
  async function submit(form:HTMLFormElement){
    if(!ready)return
    const fields=new FormData(form)
    const file=fields.get('image') as File
    if(file.name && (!file.size || file.size>512*1024 || file.type!=='image/png')){
      setStatus('512KB 이하 PNG 파일 한 장을 선택해 주세요.')
      return
    }
    setBusy(true)
    onBusy(true)
    setStatus('보내는 중…')
    try{
      let screenshot=''
      if(file.size){
        const bytes=new Uint8Array(await file.arrayBuffer())
        for(let i=0;i<bytes.length;i+=24576){
          screenshot+=btoa(String.fromCharCode(...bytes.subarray(i,i+24576)))
        }
      }
      if(!id.current) id.current=Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('')
      await reader.SubmitBugReport(String(fields.get('kind')),String(fields.get('description')),String(fields.get('reply')),screenshot,id.current,String(fields.get('symptom')||''),consent,fields.has('storeConsent'))
      id.current=''
      setConsent(false)
      form.reset()
      setStatus('신고를 접수했습니다.')
    }catch(error){
      setStatus(typeof error==='string'?error:'접수를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.')
    }finally{
      setBusy(false)
      onBusy(false)
    }
  }
  return <section>
    <h3>버그 신고</h3>
    <p>로그인 없이 개발자에게 비공개로 보냅니다. 입력한 내용과 선택한 스크린샷, 앱 버전과 운영체제{info && ' ('+info+')'}가 전송됩니다. 문서와 로그는 자동으로 수집하지 않습니다.</p>
    <p>설명과 이미지에서 개인정보, 계정 정보, 비공개 문서와 파일 경로를 지워 주세요.</p>
    {!enabled?<p>개인정보 보호 모드에서는 신고를 보낼 수 없습니다.</p>:info===''&&<p>신고 서버가 설정되지 않았습니다.</p>}
    <form className="bug-report" onChange={()=>{id.current=''}} onSubmit={e=>{e.preventDefault();void submit(e.currentTarget)}}>
      <fieldset disabled={!ready}>
        <label>유형<select name="kind" required defaultValue="">
          <option value="" disabled>유형 선택</option>
          {['번역','문서 열기','화면','설치 및 업데이트','기타'].map(k=><option key={k}>{k}</option>)}
        </select></label>
        <label>설명<textarea name="description" rows={5} required maxLength={4000} placeholder="어떤 순서로 문제가 생겼나요? 기대한 결과와 실제 결과를 알려 주세요."/></label>
        <label>스크린샷 (선택 · PNG 512KB 이하, 1천만 화소 이하)<input name="image" type="file" accept="image/png"/></label>
        <label>회신받을 이메일 (선택)<input name="reply" type="email" maxLength={254} placeholder="답변을 원하시면 본인 주소를 입력하세요."/></label>
        <label><span><input type="checkbox" required name="storeConsent"/> 설명, 선택한 이미지와 회신 주소를 Cloudflare D1에 암호화해 14일간 보관하고 이후 15분 내 자동 삭제하는 데 동의합니다 (필수)</span></label>
        <label><span><input type="checkbox" required checked={consent} onChange={e=>setConsent(e.target.checked)}/> 비공개 GitHub 이슈 등록과 자동 수정·배포를 위한 분석에 동의합니다 (필수)</span></label>
        <small>아래에서 고른 증상, 유형, 버전, 운영체제와 임의 번호만 GitHub에 보냅니다. 직접 작성한 설명, 이메일과 이미지는 전달하지 않습니다. 이슈는 별도 삭제 전까지 남습니다. 남용 방지를 위해 IP를 해시한 값을 최대 2시간 보관합니다.</small>
        {consent&&<label>공유할 증상<select name="symptom" required defaultValue="">
          <option value="" disabled>증상 선택</option>
          {['응답 없음','예기치 않은 종료','잘못된 결과','기능이 실행되지 않음','표시 오류'].map(k=><option key={k}>{k}</option>)}
        </select></label>}
        <button type="submit" className="primary">비공개로 보내기</button>
      </fieldset>
      <p role="status">{status}</p>
    </form>
  </section>
}
