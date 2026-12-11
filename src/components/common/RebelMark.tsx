import type { ReactNode } from 'react';
import type { CardMaster } from '../../types/card';
import { isGamble } from '../../logic/rebel';

interface Props {
  card: Pick<CardMaster, 'hasVoid' | 'gambleCoin'>;
  /** 表示サイズの基準になる幅（カード幅） */
  width: number;
  /** カードの右端中央に置く時の位置調整用 */
  right?: number;
}

/**
 * Rebel Card（Void・ギャンブル）のマーク。
 *   Void    ：紫の丸に「V」
 *   ギャンブル：金の菱形（白・黒・金の縁取り）に黒の「777」、その下にコインの数だけ金のコイン
 */
export function RebelMark({ card, width, right = 4 }: Props) {
  if (isGamble(card)) return <GambleMark coin={card.gambleCoin ?? 0} width={width} right={right} />;
  if (card.hasVoid) {
    const d = Math.max(18, width * 0.22);
    return (
      <span
        className="absolute inline-flex items-center justify-center rounded-full border-2 font-black text-white"
        style={{
          top: '50%',
          right,
          transform: 'translateY(-50%)',
          width: d,
          height: d,
          fontSize: Math.max(11, width * 0.14),
          background: '#c026d3',
          borderColor: 'rgba(255,255,255,0.6)',
          boxShadow: '0 1px 4px rgba(0,0,0,0.5)',
        }}
        title="Void"
      >
        V
      </span>
    );
  }
  return null;
}

const DIAMOND = 'polygon(50% 0, 100% 50%, 50% 100%, 0 50%)';
const GOLD_FILL = 'linear-gradient(160deg, #fff3a3 0%, #facc15 45%, #b45309 100%)';

/** 菱形（白の外縁→黒の縁→金の縁→金地）に黒の「777」、その下にコインの数だけ金のコインを並べる */
function GambleMark({ coin, width, right }: { coin: number; width: number; right: number }) {
  const dw = Math.round(Math.max(30, width * 0.38));
  const dh = Math.round(dw * 0.88);
  const u = Math.max(1.5, dw * 0.05);
  const f = dw * 0.27;
  const small = f * 0.8;
  const big = f * 1.25;
  const coinSize = Math.max(5, Math.round(width * 0.06));
  const layer = (inset: number, background: string, children?: ReactNode) => (
    <span
      className="absolute flex items-center justify-center"
      style={{ inset, background, clipPath: DIAMOND }}
    >
      {children}
    </span>
  );
  const seven = (size: number, key: string) => (
    <i key={key} style={{ fontStyle: 'normal', fontSize: size, lineHeight: 1, fontWeight: 900, color: '#111' }}>
      7
    </i>
  );
  return (
    <span
      className="absolute flex flex-col items-center"
      style={{ top: '50%', right, transform: 'translateY(-50%)', gap: 1, filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.75))' }}
      title={`ギャンブル（コイン${coin}）`}
    >
      <span className="relative" style={{ width: Math.round(dh * 1.14), height: dh, background: '#ffffff', clipPath: DIAMOND }}>
        {layer(u, '#000000', layer(u * 1.4, '#facc15', layer(u * 1.1, GOLD_FILL, (
          <span className="inline-flex items-center" style={{ letterSpacing: -0.5 }}>
            {seven(small, 'a')}
            {seven(big, 'b')}
            {seven(small, 'c')}
          </span>
        ))))}
      </span>
      <span className="inline-flex" style={{ gap: 2, marginTop: -2 }}>
        {Array.from({ length: coin }).map((_, i) => (
          <span
            key={i}
            style={{
              width: coinSize,
              height: coinSize,
              borderRadius: '50%',
              background: 'radial-gradient(circle at 35% 30%, #fff8c4, #facc15 55%, #a16207)',
              border: '1px solid #451a03',
            }}
          />
        ))}
      </span>
    </span>
  );
}
