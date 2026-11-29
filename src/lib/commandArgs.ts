/**
 * Splits command arguments on whitespace, keeping `[...]` and `{...}` groups (block states, NBT) in one argument:
 * `~ ~1 ~ furnace[ lit = true ] keep` -> ['~', '~1', '~', 'furnace[ lit = true ]', 'keep'].
 */
export function splitCommandArgs (str: string): string[] {
  const args: string[] = []
  let current = ''
  let depth = 0
  for (const ch of str.trim()) {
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
