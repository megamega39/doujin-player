import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Track, PlayableItem } from '../api';
import { getResumePosition } from '../utils/playbackPosition';
import { createThrottledStorage } from '../utils/throttledStorage';

export interface PlayerState {
  currentTrack: Track | null;
  currentTrackIndex: number;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  playbackRate: number;
  loopSegment: { start: number; end: number } | null;
  loopEnabled: boolean;
  trackLoopEnabled: boolean;
  playlistLoopEnabled: boolean;
  trackList: PlayableItem[];
  currentSourcePlaylistId: string | null;
  /** 再生要求の通し番号。同じトラックでも頭出しし直すために使う */
  playToken: number;
  /** 直近の再生要求の開始位置。起動時の復元では null */
  pendingStart: number | null;
  /** 再生に失敗したトラック名 */
  playbackError: string | null;

  /** 再生中のトラックと区間を変えずに、一覧と番号だけを更新する */
  setQueue: (items: PlayableItem[], index: number) => void;
  /** フォルダ改名後などに、ID が同じトラックの情報を差し替える */
  replaceTracks: (tracks: Track[]) => void;
  setPlaybackError: (title: string | null) => void;
  setCurrentTrack: (track: Track | null, index?: number) => void;
  setPlayableItem: (item: PlayableItem, index: number) => void;
  setPlaying: (playing: boolean) => void;
  setCurrentTime: (time: number) => void;
  setDuration: (dur: number) => void;
  setVolume: (v: number) => void;
  setPlaybackRate: (r: number) => void;
  setLoopSegment: (seg: { start: number; end: number } | null) => void;
  setLoopEnabled: (enabled: boolean) => void;
  setTrackLoopEnabled: (enabled: boolean) => void;
  setPlaylistLoopEnabled: (enabled: boolean) => void;
  setTrackList: (items: PlayableItem[], sourcePlaylistId?: string | null) => void;
}

export const usePlayerStore = create<PlayerState>()(
  persist(
    (set) => ({
      currentTrack: null,
      currentTrackIndex: -1,
      isPlaying: false,
      currentTime: 0,
      duration: 0,
      volume: 1,
      playbackRate: 1,
      loopSegment: null,
      loopEnabled: false,
      trackLoopEnabled: false,
      playlistLoopEnabled: true,
      trackList: [],
      currentSourcePlaylistId: null,
      playToken: 0,
      pendingStart: null,
      playbackError: null,

      setCurrentTrack: (t, index) =>
        set((s) => {
          // 同じトラックの再開では読み込み直さず、今の位置を維持する
          const isSameSource =
            !!t && s.currentTrack?.id === t.id && s.currentTrack.file_path === t.file_path;
          const start = isSameSource ? s.currentTime : t ? getResumePosition(t) : 0;
          return {
          currentTrack: t,
          currentTrackIndex:
            index !== undefined
              ? index
              : t && s.trackList.length > 0
                ? s.trackList.findIndex(
                    (it) =>
                      it.track.id === t.id &&
                      !it.segment
                  )
                : -1,
          currentTime: start,
          pendingStart: start,
          playToken: isSameSource ? s.playToken : s.playToken + 1,
          playbackError: null,
          loopSegment: null,
          loopEnabled: false,
          };
        }),
      setPlayableItem: (item, index) =>
        set((s) => {
          const hasSegment = item.segment && item.segment.start < item.segment!.end;
          // 前へ/次へ・自動送り・区間の再生では、続きからではなく頭出しする
          const start = hasSegment ? item.segment!.start : 0;
          return {
            currentTrack: item.track,
            currentTrackIndex: index,
            currentTime: start,
            pendingStart: start,
            playToken: s.playToken + 1,
            playbackError: null,
            loopSegment: hasSegment
              ? { start: item.segment!.start, end: item.segment!.end }
              : null,
            loopEnabled: !!hasSegment,
          };
        }),
      setQueue: (items, index) =>
        set((s) => ({
          trackList: items,
          currentTrackIndex: index >= 0 ? index : s.currentTrackIndex,
        })),
      replaceTracks: (tracks) =>
        set((s) => {
          const byId = new Map(tracks.map((tr) => [tr.id, tr]));
          const current = s.currentTrack ? byId.get(s.currentTrack.id) : undefined;
          return {
            trackList: s.trackList.map((it) => {
              const tr = byId.get(it.track.id);
              return tr ? { ...it, track: tr } : it;
            }),
            currentTrack: current ?? s.currentTrack,
          };
        }),
      setPlaybackError: (title) => set({ playbackError: title }),
      setPlaying: (p) => set(p ? { isPlaying: true, playbackError: null } : { isPlaying: false }),
      setCurrentTime: (t) => set({ currentTime: t }),
      setDuration: (d) => set({ duration: d }),
      setVolume: (v) => set({ volume: v }),
      setPlaybackRate: (r) => set({ playbackRate: r }),
      setLoopSegment: (s) => set({ loopSegment: s }),
      setLoopEnabled: (e) => set({ loopEnabled: e }),
      setTrackLoopEnabled: (e) => set({ trackLoopEnabled: e }),
      setPlaylistLoopEnabled: (e) => set({ playlistLoopEnabled: e }),
      setTrackList: (items, sourcePlaylistId) =>
        set({
          trackList: items,
          currentSourcePlaylistId: sourcePlaylistId ?? null,
        }),
    }),
    {
      name: 'player-state',
      storage: createThrottledStorage(1000),
      partialize: (s) => ({
        currentTrack: s.currentTrack,
        currentTrackIndex: s.currentTrackIndex,
        currentTime: s.currentTime,
        isPlaying: s.isPlaying,
        trackList: s.trackList,
        volume: s.volume,
        trackLoopEnabled: s.trackLoopEnabled,
        playlistLoopEnabled: s.playlistLoopEnabled,
        loopSegment: s.loopSegment,
        loopEnabled: s.loopEnabled,
      }),
      migrate: (persisted, _version) => {
        const p = persisted as Record<string, unknown>;
        const list = p?.trackList;
        if (Array.isArray(list) && list.length > 0) {
          const first = list[0];
          if (first && typeof first === 'object' && 'id' in first && !('track' in first)) {
            (p as { trackList: PlayableItem[] }).trackList = (list as { id: string }[]).map(
              (t) => ({ track: t as Track, workId: '' })
            );
          }
        }
        return p as typeof persisted;
      },
    }
  )
);
