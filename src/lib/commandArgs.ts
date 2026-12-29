/**
 * Splits command arguments on whitespace, keeping `[...]` and `{...}` groups (block states, NBT) in one argument:
 * `~ ~1 ~ furnace[ lit = true ] keep` -> ['~', '~1', '~', 'furnace[ lit = true ]', 'keep'].
 */
export function splitCommandArgs (str: string): string[] {
  const args: string[] = []
  let current = ''
  let depth = 0, quote = '', escaped = false
  for (const ch of str.trim()) {
    // a text in the data can have any character in it
    if (quote) {
      current += ch
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === quote) quote = ''
      continue
    }
    if (depth && (ch === '"' || ch === "'")) quote = ch
    if (ch === '[' || ch === '{') depth++
    else if ((ch === ']' || ch === '}') && depth > 0) depth--
    if (/\s/.test(ch) && depth === 0) {
      if (current) args.push(current)
      current = ''
      continue
    }
    current += ch
  }
  if (current) args.push(current)
  return args
}
