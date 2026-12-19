import { Image } from 'expo-image';
import { useVideoPlayer, VideoView } from 'expo-video';
import { createContext, use, useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { WebView, type WebViewNavigation } from 'react-native-webview';

import { AppSymbol } from '@/components/app-symbol';
import { AppText } from '@/components/app-text';
import { useEnvironment } from '@/environment';
import type { Block } from '@/feeds/feeds-data';
import { openLink } from '@/feeds/open-link';
import { themes } from '@/theme/tokens';

type Video = Extract<Block, { type: 'video' }>;

/** The play mark on a poster, and the disc it sits on. */
const PLAY = 32;
const DISC = 56;
/** YouTube's and Vimeo's own players: the only pages a video's WebView may load (T58). */
const PLAYER_HOSTS = new Set(['www.youtube-nocookie.com', 'player.vimeo.com']);
/** TikTok's player lives among TikTok's other pages, so only its path is allowed there (FEED-222). */
const TIKTOK = 'www.tiktok.com';
const TIKTOK_PLAYER = '/player/';
/**
 * Who's embedding the player, as YouTube asks an app to say (it refuses to play without a referrer): feedPad's app
 * id, never a website it doesn't own.
 */
const REFERER = 'https://app.feedpad';

/** Which of an Article's videos is playing: starting one puts the one playing back to its poster (FEE-150). */
const PlayingVideo = createContext<{ playing: number | null; play: (at: number) => void }>({ playing: null, play: () => {} });

/** Holds which of an Article's videos is playing, for the videos below. */
export function PlayingVideoProvider({ children }: { children: ReactNode }) {
  const [playing, play] = useState<number | null>(null);
  return <PlayingVideo value={{ playing, play }}>{children}</PlayingVideo>;
}

const SITES = { youtube: 'YouTube', vimeo: 'Vimeo', tiktok: 'TikTok', file: undefined } as const;
const siteOf = (video: Video) => SITES[video.kind];

/** The player's own page for a YouTube, Vimeo or TikTok video, playing as it opens since the person just tapped. */
function playerUrl(video: Exclude<Video, { kind: 'file' }>): string {
  if (video.kind === 'youtube') return `https://www.youtube-nocookie.com/embed/${video.id}?autoplay=1&playsinline=1&rel=0`;
  if (video.kind === 'vimeo') return `https://player.vimeo.com/video/${video.id}?autoplay=1&dnt=1`;
  return `https://${TIKTOK}/player/v1/${video.id}?autoplay=1&description=0&music_info=0&rel=0`;
}

/** The player's WebView stays on the player: any other page, a link in it included, opens in the browser (Q8). */
function onlyPlayers(request: Pick<WebViewNavigation, 'url'>): boolean {
  try {
    const url = new URL(request.url);
    if (url.protocol === 'https:' && (PLAYER_HOSTS.has(url.hostname) || (url.hostname === TIKTOK && url.pathname.startsWith(TIKTOK_PLAYER)))) return true;
  } catch {
    return false;
  }
  openLink(request.url);
  return false;
}

/** The frame a video sits in: a file's own shape, never taller than square; TikTok's square; another player's 16:9. */
function frameRatio(video: Video): number {
  if (video.kind === 'tiktok') return 1;
  if (video.kind !== 'file' || !video.width || !video.height) return 16 / 9;
  return Math.max(video.width / video.height, 1);
}

function FilePlayer({ src }: { src: string }) {
  const player = useVideoPlayer(src, (created) => created.play());
  return <VideoView player={player} nativeControls contentFit="contain" style={{ width: '100%', height: '100%' }} />;
}

function Poster({ video, onPlay }: { video: Video; onPlay: () => void }) {
  const { colorScheme } = useEnvironment();
  const site = siteOf(video);
  const thumbnail = video.kind === 'file' ? video.poster : video.kind === 'tiktok' ? undefined : video.thumbnail;
  return (
    <Pressable role="button" aria-label={site ? `Play video, from ${site}` : 'Play video'} onPress={onPlay} className="size-full items-center justify-center">
      {thumbnail ? (
        <Image testID="video-poster-image" source={{ uri: thumbnail }} contentFit="cover" accessible={false} style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }} />
      ) : null}
      <View className="items-center justify-center rounded-full bg-background" style={{ width: DISC, height: DISC, opacity: 0.9 }}>
        <AppSymbol name={{ ios: 'play.fill', android: 'play_arrow' }} size={PLAY} tintColor={themes[colorScheme].text} />
      </View>
    </Pressable>
  );
}

/**
 * A video in an Article (FEE-150, T58): a poster until it's tapped, so nothing plays or loads a player before then
 * (its thumbnail aside). A file then plays with Android's own player; a YouTube, Vimeo or TikTok video in its own
 * player, in a private WebView that loads only those players. One plays at a time. Under a player's video, a quiet
 * line says where it's from.
 */
export function VideoBlock({ video, at }: { video: Video; at: number }) {
  const { playing, play } = use(PlayingVideo);
  const site = siteOf(video);
  const live = playing === at;
  return (
    <View testID="block-video" className="gap-related">
      <View testID={`video-frame-${video.kind}`} className="w-full overflow-hidden rounded-lg bg-surface" style={{ aspectRatio: frameRatio(video) }}>
        {!live ? (
          <Poster video={video} onPlay={() => play(at)} />
        ) : video.kind === 'file' ? (
          <FilePlayer src={video.src} />
        ) : (
          <WebView
            source={{ uri: playerUrl(video), headers: { Referer: REFERER } }}
            onShouldStartLoadWithRequest={onlyPlayers}
            incognito
            thirdPartyCookiesEnabled={false}
            setSupportMultipleWindows={false}
            allowsFullscreenVideo
            mediaPlaybackRequiresUserAction={false}
          />
        )}
      </View>
      {site ? <AppText variant="label" className="text-text-muted">{`Video on ${site}`}</AppText> : null}
    </View>
  );
}
