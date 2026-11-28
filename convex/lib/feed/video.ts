import { isTag, type Element } from 'domhandler';

/**
 * Videos in an Article that feedSmith can play in place (FEE-150): a video file, by its https address, played with
 * Android's own player; and a YouTube or Vimeo player, by its video id alone, played in their own player (T58). Only
 * the address or the id survives, never the iframe's markup or parameters. A thumbnail is never taken from the page:
 * YouTube's address is built from the id here, Vimeo's is asked of Vimeo when the Article is stored.
 */
export type Video =
  | { type: 'video'; kind: 'file'; src: string; width?: number; height?: number }
  | { type: 'video'; kind: 'youtube'; id: string; thumbnail: string }
  | { type: 'video'; kind: 'vimeo'; id: string; thumbnail?: string };

const YOUTUBE_HOSTS = new Set(['www.youtube.com', 'youtube.com', 'm.youtube.com', 'www.youtube-nocookie.com', 'youtube-nocookie.com']);
/** A YouTube video id: eleven letters, digits, `-` or `_`. */
const YOUTUBE_EMBED = /^\/embed\/([\w-]{11})\/?$/;
const VIMEO_PLAYER = /^\/video\/(\d{1,20})\/?$/;

function httpsUrl(value: string | undefined, base: string, maxLength: number): URL | undefined {
  if (!value || value.length > maxLength) return undefined;
  try {
    const url = new URL(value.trim(), base);
    return url.protocol === 'https:' && url.href.length <= maxLength ? url : undefined;
  } catch {
    return undefined;
  }
}

function dimension(value: string | undefined): number | undefined {
  const n = Number(value);
  return value !== undefined && Number.isFinite(n) && n > 0 ? Math.round(n) : undefined;
}

/** The video a `<video>` or `<iframe>` is, or undefined when it isn't one feedSmith can play. */
export function videoOf(element: Element, base: string, maxUrl: number): Video | undefined {
  const name = element.name.toLowerCase();
  if (name === 'video') {
    const source = element.children.find((child): child is Element => isTag(child) && child.name.toLowerCase() === 'source');
    const src = httpsUrl(element.attribs.src ?? source?.attribs.src, base, maxUrl);
    if (!src) return undefined;
    const video: Video = { type: 'video', kind: 'file', src: src.href };
    const width = dimension(element.attribs.width);
    const height = dimension(element.attribs.height);
    if (width) video.width = width;
    if (height) video.height = height;
    return video;
  }
  if (name !== 'iframe') return undefined;
  const src = httpsUrl(element.attribs.src, base, maxUrl);
  if (!src) return undefined;
  const youtube = YOUTUBE_HOSTS.has(src.hostname) ? YOUTUBE_EMBED.exec(src.pathname) : null;
  if (youtube) return { type: 'video', kind: 'youtube', id: youtube[1]!, thumbnail: `https://i.ytimg.com/vi/${youtube[1]}/hqdefault.jpg` };
  const vimeo = src.hostname === 'player.vimeo.com' ? VIMEO_PLAYER.exec(src.pathname) : null;
  if (vimeo) return { type: 'video', kind: 'vimeo', id: vimeo[1]! };
  return undefined;
}
