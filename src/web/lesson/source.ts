export interface Source { name: string; /** What goes in a frame, or a file to play. */ frame?: string; file?: string; /** Where else it can be watched. Their own recording is nowhere else. */ link?: string }

/** Where the part of a video from `from` to `to` can be watched, in seconds. A page we do not know is only linked to. */
export function sourceOf(url: string, from: number, to: number): Source | null {
  const start = Math.max(0, Math.floor(from)) || 0, end = Math.ceil(to) || 0, part = `#t=${start}${end > start ? `,${end}` : ''}`;
  if (/^media\/file\/f_[0-9a-z]+$/.test(url)) return { name: '', file: url + part };
  let u: URL; try { u = new URL(url); } catch { return null; } if (u.protocol !== 'https:' || u.username) return null;
  const host = u.hostname.replace(/^(www|m|music)\./, ''), id = host === 'youtu.be' ? u.pathname.slice(1) : /^youtube(-nocookie)?\.com$/.test(host) ? (u.searchParams.get('v') ?? /^\/(?:embed|shorts|live)\/([^/]+)/.exec(u.pathname)?.[1] ?? '') : '';
  // The address that sets no cookies until something is played.
  if (/^[\w-]{11}$/.test(id)) return { name: 'YouTube', frame: `https://www.youtube-nocookie.com/embed/${id}?${new URLSearchParams({ start: String(start), ...(end > start ? { end: String(end) } : {}), autoplay: '1', playsinline: '1', rel: '0' })}`, link: `https://www.youtube.com/watch?v=${id}&t=${start}s` };
  if (/\.(mp4|webm|m4v|mov)$/i.test(u.pathname)) return { name: host, file: `${u.origin}${u.pathname}${u.search}${part}`, link: u.href };
  return { name: host, link: u.href };
}
