import {reader} from './bridge'
import type {SpokenLine} from './readSurface'

declare module './bridge' {
  interface Reader {
    ReadAloud(text:string,voice:string,language:string):Promise<string>
    StopReadAloud():Promise<void>
  }
}

export const voices=['F1','F2','F3','F4','F5','M1','M2','M3','M4','M5']
export const speeds=[.75,.9,1,1.1,1.2,1.25,1.5,1.75,2]
export type VoiceSettings={voice:string,speed:number}
const key='naranhi.readAloud'
export function preferences():VoiceSettings{
  try{
    const s=JSON.parse(localStorage.getItem(key)??'null')
    if(voices.includes(s?.voice)&&speeds.includes(s.speed))return {voice:s.voice,speed:s.speed}
  }catch{/* Session only. */}
  return {voice:'F1',speed:1}
}
export function savePreferences(s:VoiceSettings){
  try{localStorage.setItem(key,JSON.stringify(s))}catch{/* Session only. */}
}

export function spokenLanguage(line:SpokenLine,source:string,target:string){
  const code=line.side==='translated'?target:source
  if(code && code!=='auto')return code
  if(/[가-힣]/.test(line.text))return 'ko'
  if(/[ぁ-ヿ]/.test(line.text))return 'ja'
  if(/[A-Za-z]/.test(line.text))return 'en'
  return 'auto'
}

// Keep a few nearby clips only in memory. A superseded request may finish
// while the user is clicking elsewhere, but can never start playback there.
export class VoiceBuffer {
  private clips=new Map<string,Promise<string>>()
  clip(text:string,voice:string,language:string){
    const id=JSON.stringify([text,voice,language])
    let clip=this.clips.get(id)
    if(!clip){
      clip=reader.ReadAloud(text,voice,language)
      this.clips.set(id,clip)
      clip.catch(()=>{this.clips.delete(id)})
      if(this.clips.size>6)this.clips.delete(this.clips.keys().next().value!)
    }
    return clip
  }
  close(){
    this.clips.clear()
    void reader.StopReadAloud().catch(()=>{})
  }
}
