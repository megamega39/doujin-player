import { api, type Track } from '../api';

/** このセッションで記録した最新の再生位置（画面が保持する一覧の値より新しい） */
const recentPositions = new Map<string, number>();

/** 再生位置を記録し、DB に保存する */
export function savePosition(trackId: string, positionSec: number): void {
  if (!isFinite(positionSec)) return;
  recentPositions.set(trackId, positionSec);
  api.savePlaybackPosition(trackId, positionSec).catch(console.error);
}

/** 続きから再生する位置。ほぼ聴き終えている場合は先頭に戻す */
export function getResumePosition(track: Track): number {
  const position = recentPositions.get(track.id) ?? track.last_position_sec ?? 0;
  const duration = track.duration_sec ?? 0;
  // 残り5秒以内（短いトラックでは残り10%以内）は聴き終えたとみなす
  const margin = Math.min(5, duration * 0.1);
  if (duration > 0 && position >= duration - margin) return 0;
  return position;
}

/** 再生ファイルを解放する（フォルダ改名時に Windows のファイルロックを外すため） */
export function releaseMediaElements(): void {
  document.querySelectorAll<HTMLMediaElement>('audio, video').forEach(unloadMedia);
}

/** src='' は error イベントになるため、属性を外してから load する */
export function unloadMedia(media: HTMLMediaElement): void {
  media.pause();
  media.removeAttribute('src');
  media.load();
}
