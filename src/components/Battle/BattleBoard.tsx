import { useEffect, useRef } from 'react';
import type { DeckCard } from '../../types/card';
import type { RoundRecord } from '../../types/game';
import { computeRoundEffects, type RoundEffect } from '../../logic/battleEffects';
import { CardView } from '../common/CardView';
import type { GambleGate } from '../../hooks/useGambleGate';
import { GambleReveal } from './GambleReveal';

type SlotOverride = 'up' | 'down' | undefined;

/** CardView内のCARD_WIDTH.boardと合わせておく */
const BOARD_SLOT_WIDTH = 96;
const BOARD_SLOT_GAP = 6; // gap-1.5 = 0.375rem = 6px

const RESULT_STAMP: Record<'WIN' | 'LOSE' | 'DRAW', { text: string; color: string }> = {
  WIN: { text: 'WIN', color: '#34d399' },
  LOSE: { text: 'LOSE', color: '#f43f5e' },
  DRAW: { text: 'DRAW', color: '#94a3b8' },
};

interface SlotProps {
  record: { selfCard: DeckCard; enemyCard: DeckCard; result: RoundRecord['result'] | null } | null;
  side: 'enemy' | 'self';
  override: SlotOverride;
  onClick?: () => void;
  roundEffect?: RoundEffect;
  /** 裏向きに置いた自分のカードに表示する文言（既定は「PULL UP」。オンライン対戦では「確定」など） */
  pendingLabel?: string | null;
  /** ギャンブルのコイン演出中（勝敗スタンプ・演出を伏せる） */
  resultHeld?: boolean;
  /** このカードがいまギャンブルのコインを投げている（光らせる） */
  gambling?: boolean;
}

/** 盤面の1マス（表 or 裏でカード、まだ出ていなければ空き枠）。自分・相手ともに同じサイズで表示する */
function BoardSlot({ record, side, override, onClick, roundEffect, pendingLabel = 'PULL UP', resultHeld, gambling }: SlotProps) {
  // CardView内のCARD_WIDTH.boardと合わせておく（空き枠のプレースホルダー用）
  const width = BOARD_SLOT_WIDTH;
  const height = Math.round(width * 1.4);

  if (!record) {
    return (
      <div
        className="shrink-0 rounded-xl border border-dashed"
        style={{ width, height, borderColor: 'rgba(255,255,255,0.18)', background: 'rgba(0,0,0,0.08)' }}
      />
    );
  }

  const card = side === 'enemy' ? record.enemyCard : record.selfCard;
  // 勝ち・引き分けは表、負けは裏で表示。overrideがある場合はそれに従う
  // （選択直後～Pull upまでは"down"で裏向き固定、Pull up直後～NEXTまでは"up"で両方表向き）
  let faceDown: boolean;
  if (override === 'up') faceDown = false;
  else if (override === 'down') faceDown = true;
  else {
    const winner = record.result?.winner;
    faceDown = side === 'enemy' ? winner === 'self' : winner === 'enemy';
  }

  // 勝敗スタンプ：表向きの間だけ「WIN/LOSE/DRAW」を盤面のカードに表示する
  let stampKey: 'WIN' | 'LOSE' | 'DRAW' | null = null;
  if (!faceDown && record.result && !resultHeld) {
    if (record.result.winner === 'draw') stampKey = 'DRAW';
    else if (side === 'enemy') stampKey = record.result.winner === 'enemy' ? 'WIN' : 'LOSE';
    else stampKey = record.result.winner === 'self' ? 'WIN' : 'LOSE';
  }
  const stamp = stampKey ? RESULT_STAMP[stampKey] : null;

  // 裏向きでまだPull upしていない自分側のカードには「PULL UP」を表示し、タップを促す
  const isPendingSelfCard = override === 'down' && side === 'self';
  const stampText = stamp?.text ?? (isPendingSelfCard ? pendingLabel : null);
  const stampColor = stamp?.color ?? (isPendingSelfCard && pendingLabel ? '#fbbf24' : undefined);

  return (
    <CardView
      card={card}
      size="board"
      faceDown={faceDown}
      stampText={stampText}
      stampColor={stampColor}
      roundEffect={resultHeld ? null : roundEffect}
      gambleGlow={gambling}
      onClick={onClick}
    />
  );
}

interface PendingCards {
  selfCard: DeckCard;
  enemyCard: DeckCard;
}

interface Props {
  board: RoundRecord[];
  /** Pull up直後（NEXTを押す前）のラウンドのインデックス。そのラウンドだけ両方表向きで公開する */
  revealIndex?: number;
  /** カード選択直後（Pull up前）に裏向きで置いておくプレビュー（自分・相手両方） */
  pendingCards?: PendingCards | null;
  /** 裏向きに置かれたカード（自分・相手）をタップした際にPull upを実行するハンドラ */
  onPullUp?: () => void;
  /** 裏向きに置いた自分のカードに表示する文言（既定は「PULL UP」。null なら何も表示しない） */
  pendingLabel?: string | null;
  /**
   * 裏向きのカードのうち、タップで onPullUp を実行する側。既定は両方（NPC対戦・バトルストリート）。
   * オンライン対戦では、相手側の裏向きのカードをタップしても決定されないよう、'self'（自分のカードだけ）にする
   */
  pullUpSides?: 'both' | 'self';
  /** ギャンブル演出の保留状態。held の間は公開中のラウンドの勝敗を伏せ、コインを投げているカードを光らせる */
  gate?: GambleGate;
}

/**
 * 対戦盤面（ブラウン基調のマット・斜め見下ろし式）。
 * 対戦で使われたカードはこの盤面に残り続け、サドンデス突入時にのみクリアされる（手札に戻る）。
 * 自分・相手のカードは同じサイズで表示する。画面幅が足りない場合は横スクロールするが、
 * 相手列・自分列は1つの共有スクロール領域にまとめてあり、常に一緒に動く（列がずれない）。
 */
export function BattleBoard({ board, revealIndex = -1, pendingCards = null, onPullUp, pendingLabel, pullUpSides = 'both', gate }: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);

  const slots: { record: SlotProps['record']; override: SlotOverride; pending: boolean }[] = Array.from({
    length: 5,
  }).map((_, i) => {
    if (i < board.length) {
      return { record: board[i], override: i === revealIndex ? 'up' : undefined, pending: false };
    }
    if (i === board.length && pendingCards) {
      return {
        record: { selfCard: pendingCards.selfCard, enemyCard: pendingCards.enemyCard, result: null },
        override: 'down',
        pending: true,
      };
    }
    return { record: null, override: undefined, pending: false };
  });

  // 対戦が進むにつれて、最新の対戦（Pull up前ならプレビュー中のカード、それ以外は直近のラウンド）が
  // なるべく画面内に収まるよう、その位置までなめらかにスクロールする（最初は左端からスタート）
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const targetIndex = pendingCards ? board.length : Math.max(board.length - 1, 0);
    const targetRightEdge = targetIndex * (BOARD_SLOT_WIDTH + BOARD_SLOT_GAP) + BOARD_SLOT_WIDTH;
    const nextScrollLeft = Math.max(0, targetRightEdge - el.clientWidth);
    el.scrollTo({ left: nextScrollLeft, behavior: 'smooth' });
  }, [board.length, pendingCards]);

  // 対戦演出（雷／Root Counterの光／切り裂き爪）：直近公開中のラウンドにのみ適用される
  const roundEffects = computeRoundEffects(board, revealIndex);

  // ギャンブルのコイン演出：公開中のラウンドで、まだ終わっていない側を1つずつ盤面の中央に重ねて表示する
  const gambleOwner = gate?.active[0];
  const gambleOutcome = gambleOwner && revealIndex >= 0 ? board[revealIndex]?.result.gamble?.[gambleOwner] : undefined;

  return (
    <div
      className="relative overflow-hidden rounded-2xl"
      style={{
        background: 'linear-gradient(180deg, #71502f 0%, #4d3520 55%, #2c1e12 100%)',
        boxShadow: 'inset 0 0 46px rgba(0,0,0,0.55), 0 10px 22px rgba(0,0,0,0.4)',
        padding: '16px 8px 20px',
      }}
    >
      {/* マットの布目テクスチャ */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'repeating-linear-gradient(45deg, rgba(255,255,255,0.025) 0 2px, transparent 2px 5px), repeating-linear-gradient(-45deg, rgba(0,0,0,0.05) 0 2px, transparent 2px 5px)',
        }}
      />

      {/* 相手列・自分列を1つの共有スクロール領域にまとめ、横スクロール時に両方が一緒に動くようにする */}
      <div ref={scrollRef} style={{ overflowX: 'auto', paddingBottom: 2 }}>
        <div style={{ position: 'relative', width: 'max-content', minWidth: '100%' }}>
          <div className="mb-2.5 flex justify-center gap-1.5" style={{ filter: 'brightness(0.82)' }}>
            {slots.map((s, i) => (
              <BoardSlot
                key={`e-${i}`}
                record={s.record}
                side="enemy"
                override={s.override}
                onClick={s.pending && pullUpSides === 'both' ? onPullUp : undefined}
                roundEffect={i === revealIndex ? roundEffects.enemy : null}
                pendingLabel={pendingLabel}
                resultHeld={i === revealIndex && !!gate?.held}
                gambling={i === revealIndex && !!gate?.active.includes('enemy')}
              />
            ))}
          </div>
          <div className="flex justify-center gap-1.5">
            {slots.map((s, i) => (
              <BoardSlot
                key={`s-${i}`}
                record={s.record}
                side="self"
                override={s.override}
                onClick={s.pending ? onPullUp : undefined}
                roundEffect={i === revealIndex ? roundEffects.self : null}
                pendingLabel={pendingLabel}
                resultHeld={i === revealIndex && !!gate?.held}
                gambling={i === revealIndex && !!gate?.active.includes('self')}
              />
            ))}
          </div>
        </div>
      </div>

      {gambleOwner && gambleOutcome && (
        <div className="pointer-events-none absolute inset-x-0 top-1/2 flex -translate-y-1/2 justify-center px-3" style={{ zIndex: 20 }}>
          <div className="pointer-events-auto" style={{ width: 'min(250px, 100%)' }}>
            <GambleReveal
              key={`${revealIndex}-${gambleOwner}`}
              gamble={gambleOutcome}
              owner={gambleOwner}
              onDone={() => gate?.onOwnerDone(gambleOwner)}
              overlay
            />
          </div>
        </div>
      )}
    </div>
  );
}
