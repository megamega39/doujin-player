import { useRef, useEffect, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { usePlayerStore } from '../stores/playerStore';
import { usePlaybackSettingsStore } from '../stores/playbackSettingsStore';
import { useEffectiveTrackIndex } from './useEffectiveTrackIndex';
import { isVideoTrack } from '../utils/media';
import { savePosition, unloadMedia } from '../utils/playbackPosition';
import { api } from '../api';

export function useMediaPlayer() {
  const audioRef = useRef<HTMLAudioElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const isPlayingRef = useRef(false);
  const playbackRateRef = useRef(1);
  const appliedTokenRef = useRef(0);
  const startupHandledRef = useRef(false);
  const [displayTime, setDisplayTime] = useState(0);
  const [displayDuration, setDisplayDuration] = useState(0);

  const {
    currentTrack,
    isPlaying,
    currentTime,
    duration,
    volume,
    playbackRate,
    loopSegment,
    loopEnabled,
    setLoopSegment,
    setLoopEnabled,
    trackLoopEnabled,
    playlistLoopEnabled,
    trackList,
    currentSourcePlaylistId,
    setPlaying,
    setPlayableItem,
    setTrackLoopEnabled,
    setPlaylistLoopEnabled,
    setCurrentTime,
    setDuration,
    setVolume,
    setPlaybackRate,
    playToken,
    setPlaybackError,
  } = usePlayerStore(
    useShallow((s) => ({
      currentTrack: s.currentTrack,
      isPlaying: s.isPlaying,
      currentTime: s.currentTime,
      duration: s.duration,
      volume: s.volume,
      playbackRate: s.playbackRate,
      loopSegment: s.loopSegment,
      loopEnabled: s.loopEnabled,
      setLoopSegment: s.setLoopSegment,
      setLoopEnabled: s.setLoopEnabled,
      trackLoopEnabled: s.trackLoopEnabled,
      playlistLoopEnabled: s.playlistLoopEnabled,
      trackList: s.trackList,
      currentSourcePlaylistId: s.currentSourcePlaylistId,
      setPlaying: s.setPlaying,
      setPlayableItem: s.setPlayableItem,
      setTrackLoopEnabled: s.setTrackLoopEnabled,
      setPlaylistLoopEnabled: s.setPlaylistLoopEnabled,
      setCurrentTime: s.setCurrentTime,
      setDuration: s.setDuration,
      setVolume: s.setVolume,
      setPlaybackRate: s.setPlaybackRate,
      playToken: s.playToken,
      setPlaybackError: s.setPlaybackError,
    }))
  );

  const effectiveIndex = useEffectiveTrackIndex();
  const isVideo = currentTrack ? isVideoTrack(currentTrack.file_path) : false;
  const getMedia = () => (isVideo ? videoRef.current : audioRef.current) as HTMLMediaElement | null;

  // 動画トラックに切り替えた時に動画ビューを展開（フラグのみ返す）
  isPlayingRef.current = isPlaying;
  playbackRateRef.current = playbackRate;

  // play() の拒否を処理する。読み込みの失敗は error イベント側で通知する
  function safePlay(media: HTMLMediaElement) {
    media.play().catch((e: unknown) => {
      // トラック切替や一時停止による中断は正常
      if (e instanceof DOMException && (e.name === 'AbortError' || e.name === 'NotSupportedError')) return;
      console.error('play() failed:', e);
      setPlaying(false);
    });
  }

  // 起動時: 自動再生設定に応じて isPlaying を制御
  useEffect(() => {
    if (startupHandledRef.current) return;
    startupHandledRef.current = true;
    const autoPlay = usePlaybackSettingsStore.getState().autoPlayOnStart;
    if (!autoPlay && isPlaying) {
      setPlaying(false);
    }
  }, []);

  // 音量制御
  useEffect(() => {
    const media = isVideo ? videoRef.current : audioRef.current;
    if (!media || !currentTrack) return;
    const v = Math.min(1, Math.max(0, volume));
    media.volume = v;
    media.muted = false;
  }, [currentTrack, isVideo, volume]);

  // 再生速度
  useEffect(() => {
    const audio = audioRef.current;
    const video = videoRef.current;
    if (audio) audio.playbackRate = playbackRate;
    if (video) video.playbackRate = playbackRate;
  }, [playbackRate]);

  // トラック切替時のメディアソース設定
  useEffect(() => {
    const media = isVideo ? videoRef.current : audioRef.current;
    const other = isVideo ? audioRef.current : videoRef.current;
    if (!media || !currentTrack) return;
    const src = convertFileSrc(currentTrack.file_path);
    // 再生要求があればその開始位置、起動時の復元なら前回の位置から
    const startTime =
      usePlayerStore.getState().pendingStart ??
      (loopSegment && loopEnabled ? loopSegment.start : currentTime);
    appliedTokenRef.current = playToken;
    const trackDuration = currentTrack.duration_sec ?? 0;

    if (other) unloadMedia(other);
    media.src = src;
    media.currentTime = startTime;
    setDisplayTime(startTime);
    setCurrentTime(startTime);
    setDisplayDuration(trackDuration);
    setDuration(trackDuration);

    const onLoadedMetadata = () => {
      const d = media.duration;
      if (isFinite(d) && d >= 0) {
        setDisplayDuration(d);
        setDuration(d);
      }
    };
    const onCanPlay = () => {
      setDisplayTime(media.currentTime);
      setCurrentTime(media.currentTime);
      media.playbackRate = playbackRateRef.current;
      if (isPlayingRef.current) safePlay(media);
    };
    const onError = () => {
      // src を外したとき（解放時）は対象外
      if (!media.getAttribute('src')) return;
      setPlaying(false);
      setPlaybackError(currentTrack.title);
    };
    media.addEventListener('loadedmetadata', onLoadedMetadata);
    media.addEventListener('canplay', onCanPlay, { once: true });
    media.addEventListener('error', onError);
    return () => {
      media.removeEventListener('loadedmetadata', onLoadedMetadata);
      media.removeEventListener('canplay', onCanPlay);
      media.removeEventListener('error', onError);
    };
  }, [currentTrack?.id, currentTrack?.file_path, isVideo]);

  // 同じトラックへの再生要求: 読み込み直さずに頭出しする
  useEffect(() => {
    if (appliedTokenRef.current === playToken) return;
    appliedTokenRef.current = playToken;
    const media = getMedia();
    if (!media || !currentTrack) return;
    const start = usePlayerStore.getState().pendingStart ?? 0;
    media.currentTime = start;
    setDisplayTime(start);
    setCurrentTime(start);
    if (isPlayingRef.current) safePlay(media);
  }, [playToken]);

  // 再生・一時停止の同期
  useEffect(() => {
    const media = getMedia();
    if (!media) return;
    if (isPlaying) {
      // 失敗後に再度再生されたときは読み込みからやり直す
      if (media.error && media.getAttribute('src')) media.load();
      safePlay(media);
      const sync = () => {
        const t = media.currentTime;
        const d = media.duration;
        setDisplayTime(t);
        setCurrentTime(t);
        if (isFinite(d) && d > 0) {
          setDisplayDuration(d);
          setDuration(d);
        }
      };
      const t1 = setTimeout(sync, 50);
      const t2 = setTimeout(sync, 200);
      const t3 = setTimeout(sync, 500);
      return () => {
        clearTimeout(t1);
        clearTimeout(t2);
        clearTimeout(t3);
      };
    } else {
      media.pause();
    }
  }, [isPlaying, setCurrentTime, setDuration, isVideo]);

  // タイムアップデート、終了時の処理
  useEffect(() => {
    const media = getMedia();
    if (!media || !currentTrack) return;
    const updateTime = () => {
      const t = media.currentTime;
      setDisplayTime(t);
      setCurrentTime(t);
    };
    const updateDuration = () => {
      const d = media.duration;
      if (isFinite(d) && d >= 0) {
        setDisplayDuration(d);
        setDuration(d);
      }
    };
    const onEnded = () => {
      // 再生回数をインクリメント
      if (currentTrack) {
        api.incrementPlayCount(currentTrack.id).catch(console.error);
      }
      if (loopEnabled && loopSegment) {
        media.currentTime = loopSegment.start;
        safePlay(media);
      } else if (trackLoopEnabled) {
        media.currentTime = 0;
        safePlay(media);
      } else {
        // ループ OFF でも次のトラックへは進み、最後のトラックで停止する
        const hasNext = effectiveIndex >= 0 && effectiveIndex < trackList.length - 1;
        const nextIdx = hasNext ? effectiveIndex + 1 : playlistLoopEnabled ? 0 : -1;
        const nextItem = trackList[nextIdx];
        if (nextItem) {
          setPlayableItem(nextItem, nextIdx);
          setPlaying(true);
        } else {
          setPlaying(false);
        }
      }
    };
    const onPlaying = () => {
      updateTime();
      updateDuration();
    };
    media.addEventListener('timeupdate', updateTime);
    media.addEventListener('durationchange', updateDuration);
    media.addEventListener('loadedmetadata', updateDuration);
    media.addEventListener('loadeddata', updateDuration);
    media.addEventListener('playing', onPlaying);
    media.addEventListener('ended', onEnded);

    const pollTime = () => {
      const t = media.currentTime;
      if (isFinite(t)) {
        setDisplayTime(t);
        setCurrentTime(t);
      }
      const d = media.duration;
      if (isFinite(d) && d > 0) {
        setDisplayDuration(d);
        setDuration(d);
      }
    };
    const intervalId = setInterval(pollTime, 250);

    return () => {
      clearInterval(intervalId);
      media.removeEventListener('timeupdate', updateTime);
      media.removeEventListener('durationchange', updateDuration);
      media.removeEventListener('loadedmetadata', updateDuration);
      media.removeEventListener('loadeddata', updateDuration);
      media.removeEventListener('playing', onPlaying);
      media.removeEventListener('ended', onEnded);
    };
  }, [currentTrack?.id, effectiveIndex, loopEnabled, loopSegment, trackLoopEnabled, playlistLoopEnabled, trackList, setCurrentTime, setDuration, setPlaying, setPlayableItem, isVideo]);

  // 再生位置を保存
  useEffect(() => {
    const media = getMedia();
    // 再生していない間は保存しない（起動しただけで履歴が更新されるのを防ぐ）
    if (!currentTrack || !isPlaying || !media) return;
    const trackId = currentTrack.id;
    const save = () => {
      if (!media.getAttribute('src') || media.error) return;
      savePosition(trackId, media.ended ? 0 : media.currentTime);
    };
    save();
    const intervalId = setInterval(save, 5000);
    return () => {
      clearInterval(intervalId);
      // 一時停止・トラック切替の直前の位置を保存（クリーンアップは次の src 設定より先に走る）
      save();
    };
  }, [currentTrack?.id, isPlaying, isVideo]);

  // 区間終端処理: 区間ループON時は常にA点に戻る
  useEffect(() => {
    const media = getMedia();
    if (!media || !loopSegment || !loopEnabled) return;
    const t = media.currentTime;
    if (t < loopSegment.end) return;
    media.currentTime = loopSegment.start;
  }, [displayTime, loopEnabled, loopSegment, isVideo]);

  function seekToTime(newTime: number) {
    const media = getMedia();
    if (!media || !currentTrack) return;
    media.currentTime = newTime;
    setDisplayTime(newTime);
    setCurrentTime(newTime);
    savePosition(currentTrack.id, newTime);
  }

  function seekBy(seconds: number) {
    const media = getMedia();
    if (!media || !currentTrack) return;
    const d = media.duration;
    if (!isFinite(d) || d <= 0) return;
    const newTime = Math.max(0, Math.min(d, media.currentTime + seconds));
    media.currentTime = newTime;
    setDisplayTime(newTime);
    setCurrentTime(newTime);
    savePosition(currentTrack.id, newTime);
  }

  // MediaSession API: メディアキー対応
  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    if (currentTrack) {
      ms.metadata = new MediaMetadata({
        title: currentTrack.title,
      });
    }
    ms.playbackState = isPlaying ? 'playing' : 'paused';
  }, [currentTrack?.id, currentTrack?.title, isPlaying]);

  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;

    ms.setActionHandler('play', () => {
      if (currentTrack) setPlaying(true);
    });
    ms.setActionHandler('pause', () => {
      setPlaying(false);
    });
    ms.setActionHandler('previoustrack', () => {
      if (!trackList.length || !currentTrack) return;
      const idx = effectiveIndex;
      const prevIdx = idx > 0 ? idx - 1 : trackList.length - 1;
      const prevItem = trackList[prevIdx];
      if (prevItem) { setPlayableItem(prevItem, prevIdx); setPlaying(true); }
    });
    ms.setActionHandler('nexttrack', () => {
      if (!trackList.length || !currentTrack) return;
      const idx = effectiveIndex;
      const nextIdx = idx < trackList.length - 1 ? idx + 1 : 0;
      const nextItem = trackList[nextIdx];
      if (nextItem) { setPlayableItem(nextItem, nextIdx); setPlaying(true); }
    });
    ms.setActionHandler('seekbackward', () => seekBy(-10));
    ms.setActionHandler('seekforward', () => seekBy(10));

    return () => {
      ms.setActionHandler('play', null);
      ms.setActionHandler('pause', null);
      ms.setActionHandler('previoustrack', null);
      ms.setActionHandler('nexttrack', null);
      ms.setActionHandler('seekbackward', null);
      ms.setActionHandler('seekforward', null);
    };
  }, [currentTrack?.id, effectiveIndex, trackList, setPlaying, setPlayableItem]);

  // タスクバー サムネイルツールバーのボタン操作を受信
  const thumbbarUnlistenRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    // 前回のリスナーを同期的に解除
    if (thumbbarUnlistenRef.current) {
      thumbbarUnlistenRef.current();
      thumbbarUnlistenRef.current = null;
    }
    let cancelled = false;
    listen<string>('thumbbar-command', (event) => {
      if (cancelled) return;
      const cmd = event.payload;
      if (cmd === 'play-pause') {
        if (isPlayingRef.current) {
          setPlaying(false);
        } else if (currentTrack) {
          setPlaying(true);
        }
      } else if (cmd === 'prev') {
        if (!trackList.length || !currentTrack) return;
        const idx = effectiveIndex;
        const prevIdx = idx > 0 ? idx - 1 : trackList.length - 1;
        const prevItem = trackList[prevIdx];
        if (prevItem) { setPlayableItem(prevItem, prevIdx); setPlaying(true); }
      } else if (cmd === 'next') {
        if (!trackList.length || !currentTrack) return;
        const idx = effectiveIndex;
        const nextIdx = idx < trackList.length - 1 ? idx + 1 : 0;
        const nextItem = trackList[nextIdx];
        if (nextItem) { setPlayableItem(nextItem, nextIdx); setPlaying(true); }
      }
    }).then((fn) => {
      if (cancelled) { fn(); } else { thumbbarUnlistenRef.current = fn; }
    });
    return () => {
      cancelled = true;
      if (thumbbarUnlistenRef.current) {
        thumbbarUnlistenRef.current();
        thumbbarUnlistenRef.current = null;
      }
    };
  }, [currentTrack?.id, effectiveIndex, trackList, setPlaying, setPlayableItem]);

  // タスクバー サムネイルツールバーの再生/一時停止アイコンを同期
  useEffect(() => {
    invoke('update_thumbbar_playing_state', { isPlaying }).catch(() => {});
  }, [isPlaying]);

  return {
    audioRef,
    videoRef,
    displayTime,
    displayDuration,
    currentTrack,
    isPlaying,
    currentTime,
    duration,
    volume,
    playbackRate,
    loopSegment,
    loopEnabled,
    trackLoopEnabled,
    playlistLoopEnabled,
    trackList,
    currentSourcePlaylistId,
    effectiveIndex,
    isVideo,
    setPlaying,
    setPlayableItem,
    setTrackLoopEnabled,
    setPlaylistLoopEnabled,
    setCurrentTime,
    setVolume,
    setPlaybackRate,
    setLoopSegment,
    setLoopEnabled,
    seekToTime,
    seekBy,
    getMedia,
  };
}
