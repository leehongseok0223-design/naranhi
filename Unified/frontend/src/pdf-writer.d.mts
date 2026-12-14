interface SearchLine { x:number; y:number; width:number; height:number; text:string }
export function createPDF(revision:string):{
  addPage(page:{width:number,height:number,pixelWidth:number,pixelHeight:number,jpeg:Uint8Array,lines:SearchLine[]}):void
  finish():Blob
}
