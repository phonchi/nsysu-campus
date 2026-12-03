/** Nicknames: 1–8 characters, no markup or braces (they are substituted into dialogue). */
export function cleanNickname(v: unknown) {
  return typeof v === 'string' ? [...v.replace(/[<>{}&"'`\\]/g, '').trim()].slice(0, 8).join('') : '';
}
