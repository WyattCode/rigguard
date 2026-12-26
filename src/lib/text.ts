/** Short forms of a program's description, so a row stays one line; the full text is in its details. */
const sentences = (about: string) => about.split('。').filter(Boolean);

/**
 * How it was stopped. Each page names its own action: a description written for "disabled" would
 * otherwise stand next to a switch that only stops it from starting with Windows, and the other way round.
 */
export type Stop = '关闭自启后' | '禁用后';
const EITHER = /(^|。)(禁用后|关闭自启后)/g;

/** The whole description, in the words of the page it is on. */
export const aboutWhen = (about: string, stop: Stop) => about.replace(EITHER, (_, start: string) => `${start}${stop}`);

/** What stops working once it no longer runs by itself; every list says the same about one program. What it is stands in the details. */
export function ifItStops(about: string, stop: Stop): string {
  const all = sentences(aboutWhen(about, stop));
  const s = all.find((x) => x.startsWith(stop)) ?? all[0] ?? '';
  // "Once it is disabled," says nothing alone, so it keeps the clause after it.
  const [when, ...rest] = s.split('，');
  return when === stop && rest.length > 1 ? `${when}，${rest[0]}` : s;
}

/** What the program is in a few words, where nothing is being stopped; nothing when its name already says so ("Google Chrome", "Chrome 浏览器"). */
export function whatItIs(name: string, about: string | undefined): string | undefined {
  const s = sentences(about ?? '').find((x) => !/^(禁用后|关闭自启后)/.test(x));
  if (!s) return undefined;
  const short = s.length > 20 ? s.split('，')[0] : s;
  const [first, ...rest] = short.split(' ');
  const said = name.includes(first) && rest.every((w) => w.length <= 3 || name.includes(w));
  return said ? undefined : short;
}

/** Something stops working, and opening it by hand does not bring it back: listed, but never ticked in advance. */
export const breaksSomething = (about: string | undefined) =>
  sentences(about ?? '').some((s) => /^(禁用后|关闭自启后).*(无法|失效|不生效|才能进入)/.test(s) && !s.includes('手动打开后恢复'));
