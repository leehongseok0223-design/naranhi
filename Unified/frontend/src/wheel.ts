const gestureGap = 150
const repeatDelay = 250
const turnDistance = 16

// A regular wheel notch can land a few pixels short of the edge. Use
// the excess of the next notch without treating a big flick as a page jump.
export function edgeDelta(dy:number, remaining:number) {
  if (remaining<=1) return dy
  const step=Math.abs(dy)
  if (step>160 || remaining>Math.min(turnDistance,step/4)) return 0
  return Math.sign(dy)*(step-remaining)
}

// Only throttle page turns. Scrolling within the new page stays native.
export class WheelPaging {
  at = -Infinity
  private lastDelta = 0
  private distance = 0
  private fineTurn = false
  private turnedAt = -Infinity
  private turnedDirection = 0

  shouldTurn(dy:number, canTurn:boolean, now:number) {
    const direction = Math.sign(dy)
    const previous = this.lastDelta
    // A burst of tiny trackpad deltas can resume after a slow page paint.
    // Keep its tail in the same gesture without delaying normal wheel notches.
    const gap=this.fineTurn && direction===this.turnedDirection ? 350 : gestureGap
    const fresh = now-this.at>gap
    if (fresh) this.turnedDirection = 0
    if (fresh || direction!==Math.sign(previous)) this.distance = 0
    this.at = now
    this.lastDelta = dy

    // Steady wheel ticks can repeat without a pause. A decaying trackpad
    // tail or a small bounce must not turn another fitted page.
    const step = Math.abs(dy)
    const repeat = direction===this.turnedDirection
    if (!canTurn || (repeat && (now-this.turnedAt<(this.fineTurn ? gap : repeatDelay) || step<Math.abs(previous)))) {
      this.distance = 0
      return false
    }
    this.distance += step
    if (this.distance < (repeat ? 2*turnDistance : turnDistance)) return false
    this.distance = 0
    this.turnedDirection = direction
    this.fineTurn = step < 4
    this.turnedAt = now
    return true
  }
}
