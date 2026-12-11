import { useEffect, useRef, useState } from 'react';
import type { GambleOutcome } from '../../types/game';

/** コイン1枚がめくれる間隔（ms）。3枚で約2秒＋結果表示 */
export const COIN_FLIP_INTERVAL_MS = 650;
export const GAMBLE_ANIMATION_MS = COIN_FLIP_INTERVAL_MS * 3 + 600;

interface Props {
  gamble: GambleOutcome;
  /** どちら側のカードのギャンブルか（表示の文言用） */
  owner: 'self' | 'enemy';
  /** アニメーション完了（またはタップでスキップ）で呼ばれる */
  onDone?: () => void;
  /** 盤面の中央に重ねて表示する（コンパクトで、背景を不透明に近くして盤面のカードの上でも読めるようにする） */
  overlay?: boolean;
}

const HIT_COLOR = '#facc15';
const MISS_COLOR = '#27272a';
const CRIMSON = '#b91c1c';

/**
 * ギャンブル演出（案A）：コイン3枚が順にめくれ、必要な当たり数に届いたかを表示する。
 * - 当たり＝金のコイン、外れ＝黒いコイン（ストリートの死神のコインは真紅）
 * - 成功：全体が光る／失敗：暗くなってひびが入る
 * - 結果はサーバー（またはNPC対戦の判定）で既に決まっている。ここは見せ方だけを担当する
 * - タップでスキップできる
 */
export function GambleReveal({ gamble, owner, onDone, overlay }: Props) {
  const [revealed, setRevealed] = useState(0);
  const finished = revealed >= 3;
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  useEffect(() => {
    if (revealed >= 3) {
      const t = setTimeout(() => onDoneRef.current?.(), 600);
      return () => clearTimeout(t);
    }
    const t = setTimeout(() => setRevealed((n) => n + 1), COIN_FLIP_INTERVAL_MS);
    return () => clearTimeout(t);
  }, [revealed]);

  const hits = gamble.tosses.slice(0, revealed).filter(Boolean).length;
  const who = owner === 'self' ? 'あなた' : '相手';
  const coinColor = gamble.guaranteed ? CRIMSON : HIT_COLOR;

  return (
    <div
      onClick={() => setRevealed(3)}
      className="relative flex w-full flex-col items-center gap-2 overflow-hidden rounded-xl border p-3"
      style={{
        borderColor: finished ? (gamble.success ? HIT_COLOR : '#7f1d1d') : '#52525b',
        background: finished && !gamble.success ? 'rgba(10,10,10,0.94)' : overlay ? 'rgba(24,24,27,0.94)' : 'rgba(39,39,42,0.9)',
        backdropFilter: overlay ? 'blur(3px)' : undefined,
        boxShadow: finished && gamble.success ? `0 0 28px ${coinColor}aa` : overlay ? '0 8px 24px rgba(0,0,0,0.6)' : undefined,
        transition: 'all 0.4s ease',
        cursor: finished ? 'default' : 'pointer',
      }}
    >
      <p className="text-[11px] font-bold tracking-wider text-zinc-300">
        {who}のギャンブル　必要：{gamble.coin} / 3
      </p>
      <div className="flex gap-3">
        {gamble.tosses.map((hit, i) => {
          const shown = i < revealed;
          return (
            <span
              key={i}
              className="inline-flex items-center justify-center rounded-full text-sm font-black"
              style={{
                width: 44,
                height: 44,
                background: shown ? (hit ? coinColor : MISS_COLOR) : '#52525b',
                color: shown ? (hit ? '#451a03' : '#71717a') : '#a1a1aa',
                border: `2px solid ${shown && hit ? '#fff7' : '#71717a'}`,
                transform: shown ? 'rotateY(0deg)' : 'rotateY(180deg)',
                transition: 'transform 0.35s ease, background 0.2s ease',
                boxShadow: shown && hit ? `0 0 10px ${coinColor}aa` : undefined,
              }}
            >
              {shown ? (hit ? '◎' : '×') : '?'}
            </span>
          );
        })}
      </div>
      <p
        className="text-xs font-extrabold"
        style={{ color: finished ? (gamble.success ? HIT_COLOR : '#f87171') : '#d4d4d8', minHeight: 16 }}
      >
        {finished ? (gamble.success ? `成功！（${hits} / ${gamble.coin}）` : `失敗…（${hits} / ${gamble.coin}）`) : `当たり ${hits}`}
      </p>
      {finished && !gamble.success && (
        <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden>
          <path d="M45 0 L52 12 L46 18 L56 30 L50 40" stroke="#ef4444" strokeWidth="0.6" fill="none" opacity="0.8" />
          <path d="M52 12 L64 10 M46 18 L36 22" stroke="#ef4444" strokeWidth="0.4" fill="none" opacity="0.7" />
        </svg>
      )}
    </div>
  );
}
