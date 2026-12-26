/** Short forms of a program's description, so a row stays one line; the full text is in its details. */
const sentences = (about: string) => about.split('。').filter(Boolean);

/** What stops working once it no longer runs by itself; every list says the same about one program. What it is stands in the details. */
export function ifItStops(about: string): string {
  const all = sentences(about);
  const s = all.find((x) => x.startsWith('不')) ?? all[0] ?? '';
  // "While it is not running," says nothing alone, so it keeps the clause after it.
  const [when, ...rest] = s.split('，');
  return /^不.{0,8}时$/.test(when) && rest.length > 1 ? `${when}，${rest[0]}` : s;
}
