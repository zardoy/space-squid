import UserError from './user_error'

/** Reads the data of a command, `{Command:"say hi",auto:1b}`, into plain objects, lists, texts and numbers (`true` is 1). */
export function parseSnbt (text: string): any {
  let at = 0
  const fail = (what: string): never => { throw new UserError(`Invalid data, ${what} at "${text.slice(at, at + 20)}"`) }
  const space = () => { while (/\s/.test(text[at] ?? '')) at++ }
  const take = (char: string) => { space(); if (text[at] !== char) return false; at++; return true }
  function word () {
    space()
    const quote = text[at]
    if (quote !== '"' && quote !== "'") {
      const plain = /^[\w.+-]+/.exec(text.slice(at))?.[0] ?? fail('expected a value')
      at += plain.length
      return { plain }
    }
    let out = ''
    for (at++; text[at] !== quote; at++) {
      if (at >= text.length) fail('a text has no end')
      if (text[at] === '\\') at++
      out += text[at]
    }
    at++
    return { text: out }
  }
  function value (depth: number): any {
    if (depth > 50) fail('too deep')
    if (take('{')) {
      const out: Record<string, any> = Object.create(null)
      while (!take('}')) {
        const key = word()
        if (!take(':')) fail('expected ":"')
        out[key.text ?? key.plain] = value(depth + 1)
        if (!take(',')) { if (!take('}')) fail('expected "," or "}"'); break }
      }
      return out
    }
    if (take('[')) {
      const kind = /^\s*[BIL];/.exec(text.slice(at)), out: any[] = []
      if (kind) at += kind[0].length
      while (!take(']')) {
        out.push(value(depth + 1))
        if (!take(',')) { if (!take(']')) fail('expected "," or "]"'); break }
      }
      return out
    }
    const { text: quoted, plain } = word()
    if (quoted !== undefined) return quoted
    if (/^(true|false)$/.test(plain!)) return plain === 'true' ? 1 : 0
    return /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?[bslfd]?$/i.test(plain!) ? parseFloat(plain!) : plain
  }
  const out = value(0)
  space()
  if (at < text.length) fail('something is left')
  return out
}
