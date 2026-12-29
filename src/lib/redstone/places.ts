/** A map with block positions as keys. Two numbers instead of a text for each position, that is several times faster. */
export class Places<T> {
  private readonly levels = new Map<number, Map<number, T>>()
  size = 0
  get (x: number, y: number, z: number): T | undefined { return this.levels.get(y)?.get(column(x, z)) }
  has (x: number, y: number, z: number) { return this.levels.get(y)?.has(column(x, z)) ?? false }
  set (x: number, y: number, z: number, value: T) {
    let level = this.levels.get(y)
    if (!level) this.levels.set(y, level = new Map())
    const before = level.size
    level.set(column(x, z), value)
    this.size += level.size - before
  }
  delete (x: number, y: number, z: number) {
    const level = this.levels.get(y)
    if (!level?.delete(column(x, z))) return false
    this.size--
    if (!level.size) this.levels.delete(y)
    return true
  }
  * values (): IterableIterator<T> { for (const level of this.levels.values()) yield* level.values() }
  clear () { this.levels.clear(); this.size = 0 }
}
/** exact up to 33 million blocks from the middle, the world ends before */
const column = (x: number, z: number) => (x + 33554432) * 67108864 + z + 33554432
