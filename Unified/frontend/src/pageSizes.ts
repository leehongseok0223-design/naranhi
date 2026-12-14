// Content before and after the rendered sheets stays in the same scroll
// coordinate space. Only measured heights are stored, never other PDF pages.
export const pageGap = 16

export class PageSizes {
  readonly count:number
  readonly estimate:number
  private readonly measured = new Map<number,number>()
  private starts=[0]

  constructor(count:number,estimate:number) {
    this.count=count
    this.estimate=estimate
  }

  measure(n:number,height:number) {
    if (height<=0 || this.measured.get(n)===height)return
    this.measured.set(n,height)
    this.starts.length=Math.min(this.starts.length,n)
  }

  span(n:number) {return (this.measured.get(n)??this.estimate)+(n<this.count?pageGap:0)}

  start(n:number) {
    while(this.starts.length<n){
      const i=this.starts.length
      this.starts.push(this.starts[i-1]+this.span(i))
    }
    return this.starts[n-1]
  }

  pageAt(y:number) {
    let low=1, high=this.count
    while(low<high){
      const m=Math.ceil((low+high)/2)
      if(this.start(m)<=y)low=m
      else high=m-1
    }
    return low
  }
}
