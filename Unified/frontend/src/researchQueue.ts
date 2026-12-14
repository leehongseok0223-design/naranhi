// Keep only the latest unsent edit for each paper/section. A failed write
// stays pending until explicitly retried or superseded by a new value.
export class ResearchQueue {
  private unsaved = new Map<string, () => Promise<void>>()
  private running?: Promise<void>

  put(key: string, save: () => Promise<void>) {
    this.unsaved.set(key, save)
    return this.flush()
  }

  flush(): Promise<void> {
    if (!this.unsaved.size) return Promise.resolve()
    if (!this.running) this.running = this.drain()
    return this.running
  }

  private async drain() {
    // A validation error on one paper must not keep other papers or the
    // manuscript from being saved. Keep the failing job available for retry.
    const failed = new Map<() => Promise<void>, unknown>()
    try {
      while (this.unsaved.size) {
        let job: [string, () => Promise<void>] | undefined
        for (const entry of this.unsaved) {
          if (!failed.has(entry[1])) { job = entry; break }
        }
        if (!job) throw failed.values().next().value
        const [key, save] = job
        try {
          await Promise.resolve().then(save)
          if (save === this.unsaved.get(key)) this.unsaved.delete(key)
        } catch (error) {
          failed.set(save, error)
        }
      }
    } finally {
      this.running = undefined
    }
  }
}
