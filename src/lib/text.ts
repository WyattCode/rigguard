/** Short forms of a program's description, so a row stays one line; the full text is in its details. */
const sentences = (about: string) => about.split('。').filter(Boolean);
const clause = (s: string) => s.split('，')[0];
const plain = (s: string) => s.toLowerCase().replace(/\s/g, '');

/** What the program is. Skips a description that only repeats the name standing above it. */
export function whatItIs(about: string, name: string): string {
  const all = sentences(about);
  const first = clause(all[0] ?? '');
  return plain(first) === plain(name) && all[1] ? clause(all[1]) : first;
}

/** What stops working once it no longer starts by itself. */
export function ifItStops(about: string): string {
  const all = sentences(about);
  const s = all.find((x) => x.startsWith('不')) ?? all[0] ?? '';
  // "While it is not running," says nothing alone, so it keeps the clause after it.
  const [when, ...rest] = s.split('，');
  return /^不.{0,8}时$/.test(when) && rest.length > 1 ? `${when}，${rest[0]}` : s;
}

/** "AMD Ryzen 9 9950X3D 16-Core Processor" as people say it: "Ryzen 9 9950X3D". */
export const shortHardware = (name: string) =>
  name
    .replace(/\((R|TM)\)/gi, '')
    .replace(/\b(AMD|Intel|NVIDIA|GeForce|Core|Processor|CPU)\b(?= \S)/g, (w) => (w === 'Core' ? w : ''))
    .replace(/\b\d+-Core Processor\b|\bProcessor\b|@.*$/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
