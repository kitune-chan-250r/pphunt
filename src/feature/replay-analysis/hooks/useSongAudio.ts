import { useEffect, useRef, useState } from "react";
import {
  audioTargetForReplayTime,
  fetchSongAudio,
  type SongAudio,
} from "../lib/songAudio";

export type SongAudioStatus = "loading" | "ready" | "unavailable";

export interface SongAudioInterface {
  status: SongAudioStatus;
  /** 0〜1。localStorage に保存し次回も引き継ぐ。 */
  volume: number;
  setVolume: (volume: number) => void;
  muted: boolean;
  toggleMuted: () => void;
}

const VOLUME_STORAGE_KEY = "pphunt-replay-volume";
const DEFAULT_VOLUME = 0.8;
/** この秒数以上ずれたら音声位置を合わせ直す（シーク・区間ループ・ドリフト）。 */
const RESYNC_THRESHOLD_SECONDS = 0.35;

const loadVolume = (): number => {
  try {
    const stored = window.localStorage.getItem(VOLUME_STORAGE_KEY);
    const value = stored === null ? Number.NaN : Number(stored);
    return Number.isFinite(value)
      ? Math.min(1, Math.max(0, value))
      : DEFAULT_VOLUME;
  } catch {
    return DEFAULT_VOLUME;
  }
};

/**
 * 曲音声の取得とリプレイ再生への同期。
 *
 * 音声は解析結果の表示後にブラウザから直接取得する（数MB）。
 * 取得失敗・音声なしの場合は status="unavailable" で無音のまま
 * 再生を継続し、画面は壊さない。
 *
 * 同期は「再生/一時停止・速度・シーク・区間ループ」に追随する。
 * 再生中は毎フレームの時刻変化では音声を触らず、0.35 秒以上の
 * ずれ（シーク・ループ折り返し・ドリフト）を検知したときだけ
 * 音声位置を合わせ直す。速度変更時は音程を維持する
 * （preservesPitch。0.25x でも音程が下がらず、振りのタイミングを
 * 音で追いやすいため）。
 */
export const useSongAudio = ({
  hash,
  playing,
  time,
  speed,
}: {
  hash: string;
  playing: boolean;
  time: number;
  speed: number;
}): SongAudioInterface => {
  // hash と紐付けて持ち、hash が変わったら loading に戻ったものとして扱う
  const [statusState, setStatusState] = useState<{
    hash: string;
    status: SongAudioStatus;
  }>({ hash, status: "loading" });
  const status: SongAudioStatus =
    statusState.hash === hash ? statusState.status : "loading";
  const [volume, setVolumeState] = useState<number>(loadVolume);
  const [muted, setMuted] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const offsetRef = useRef(0);
  // 自動再生ポリシーで play() が弾かれたら、再操作（再生切替・音量・
  // ミュート）があるまで繰り返し試行しない
  const playBlockedRef = useRef(false);
  // 音量0からのミュート解除で戻す音量
  const lastNonZeroVolumeRef = useRef(volume > 0 ? volume : DEFAULT_VOLUME);
  // 最新の再生状態を、取得完了時の初期同期にも使えるよう保持する
  const playbackRef = useRef({ playing, time, speed });
  useEffect(() => {
    playbackRef.current = { playing, time, speed };
  });

  /**
   * 現在のリプレイ時刻に合わせて再生を試みる。
   * 負のオフセットでまだ曲開始前なら再生せず位置0で待つ。
   * 自動再生ポリシーで弾かれたら playBlocked にし、再操作で再試行する。
   */
  const attemptPlay = () => {
    const audio = audioRef.current;
    if (!audio) return;
    const target = audioTargetForReplayTime(
      playbackRef.current.time,
      offsetRef.current,
    );
    if (target === null) {
      audio.pause();
      if (!audio.seeking && audio.currentTime > RESYNC_THRESHOLD_SECONDS) {
        audio.currentTime = 0;
      }
      return;
    }
    // シーク完了前に currentTime を書き換え続けると低スペック機で
    // 音声が途切れるため、シーク中は位置合わせをしない
    if (
      !audio.seeking &&
      Math.abs(audio.currentTime - target) > RESYNC_THRESHOLD_SECONDS
    ) {
      audio.currentTime = target;
    }
    void audio
      .play()
      .then(() => {
        playBlockedRef.current = false;
      })
      .catch(() => {
        playBlockedRef.current = true;
      });
  };

  // 音声の取得（hash 単位キャッシュは fetchSongAudio 側）
  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    playBlockedRef.current = false;
    const setStatus = (next: SongAudioStatus) =>
      setStatusState({ hash, status: next });
    void fetchSongAudio(hash).then((song: SongAudio | null) => {
      if (cancelled) return;
      if (!song) {
        setStatus("unavailable");
        return;
      }
      objectUrl = URL.createObjectURL(song.blob);
      const audio = new Audio();
      audio.preload = "auto";
      // preservesPitch は速度変更時のみ有効化する（下の再生/速度effect）。
      // 1x では不要なうえ、低スペック機では音声処理の負荷になりうる
      audio.preservesPitch = false;
      // デコード不能（Safari/iOS は Ogg Vorbis 再生不可等）では
      // ready 表示のまま無音にせず unavailable に落としてUIを無効化する
      audio.addEventListener("error", () => {
        if (audioRef.current === audio) {
          audio.pause();
          setStatus("unavailable");
        }
      });
      audio.src = objectUrl;
      offsetRef.current = song.offsetSeconds;
      audioRef.current = audio;
      setStatus("ready");
    });
    return () => {
      cancelled = true;
      const audio = audioRef.current;
      if (audio) {
        audio.pause();
        audio.removeAttribute("src");
        audioRef.current = null;
      }
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [hash]);

  // 音量・ミュート
  useEffect(() => {
    const audio = audioRef.current;
    if (audio) {
      audio.volume = volume;
      audio.muted = muted;
    }
  }, [volume, muted, status]);

  const setVolume = (nextVolume: number) => {
    const clamped = Math.min(1, Math.max(0, nextVolume));
    setVolumeState(clamped);
    if (clamped > 0) {
      setMuted(false);
      lastNonZeroVolumeRef.current = clamped;
    }
    try {
      window.localStorage.setItem(VOLUME_STORAGE_KEY, String(clamped));
    } catch {
      // 保存できなくても再生には影響しない
    }
    // ユーザー操作なので、自動再生で弾かれていたら鳴らし直す
    playBlockedRef.current = false;
    if (playbackRef.current.playing) attemptPlay();
  };

  const toggleMuted = () => {
    if (muted) {
      setMuted(false);
    } else if (volume === 0) {
      // 音量0からの解除は、ミュート状態にするのではなく音量を復帰させる
      setVolume(lastNonZeroVolumeRef.current);
      return;
    } else {
      setMuted(true);
    }
    playBlockedRef.current = false;
    if (playbackRef.current.playing) attemptPlay();
  };

  // 再生/一時停止・速度
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || status !== "ready") return;
    audio.playbackRate = speed;
    audio.preservesPitch = speed !== 1;
    if (playing) {
      // 再生操作はユーザー操作なので、弾かれていた分も再試行する
      playBlockedRef.current = false;
      attemptPlay();
    } else {
      audio.pause();
    }
  }, [playing, speed, status]);

  // シーク・区間ループ・ドリフト補正
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || status !== "ready") return;
    const target = audioTargetForReplayTime(time, offsetRef.current);
    // シーク中は位置合わせを繰り返さない（低スペック機で音声が途切れる）
    if (audio.seeking) return;
    if (target === null) {
      // 負のオフセットで曲開始前: 再生せず位置0で待つ
      if (!audio.paused) audio.pause();
      if (audio.currentTime > RESYNC_THRESHOLD_SECONDS) {
        audio.currentTime = 0;
      }
      return;
    }
    if (Math.abs(audio.currentTime - target) > RESYNC_THRESHOLD_SECONDS) {
      audio.currentTime = target;
    }
    // 曲開始位置に到達した／シークで開始後へ跳んだ場合は再生を始める
    if (playing && audio.paused && !playBlockedRef.current) {
      attemptPlay();
    }
  }, [time, status, playing]);

  return {
    status,
    volume,
    setVolume,
    muted,
    toggleMuted,
  };
};
