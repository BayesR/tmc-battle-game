import { useCallback, useState } from 'react';
import type { RoundRecord } from '../types/game';

export type GambleOwner = 'self' | 'enemy';

export interface GambleGate {
  /** true の間は、勝敗（盤面のスタンプ・演出・スコア・結果バナー）を伏せておく */
  held: boolean;
  /** 今ギャンブルのコインを投げているカードの側（盤面のカードを光らせる用） */
  active: GambleOwner[];
  /** コイン演出が終わった（またはスキップされた）時に呼ぶ */
  onOwnerDone: (owner: GambleOwner) => void;
}

/** 同じラウンドかどうかの判定キー（オンライン対戦のスナップショットで RoundRecord の参照が変わってもリセットされないようにする） */
function roundKey(round: RoundRecord | null | undefined, roundsPlayed: number): string | null {
  if (!round) return null;
  return `${roundsPlayed}|${round.selfCard.instanceId}|${round.enemyCard.instanceId}`;
}

/**
 * ギャンブルが発動したラウンドの結果公開を、コイン演出が終わるまで保留するためのフック。
 * 盤面（BattleBoard）・スコアボード・結果バナー（RoundResult）が同じ gate を見ることで、
 * コインがめくれる前に勝敗が見えてしまわないようにする。
 * ギャンブルが両者に発動した場合は、両方の演出が終わるまで保留する。
 */
export function useGambleGate(round: RoundRecord | null | undefined, roundsPlayed: number): GambleGate {
  const key = roundKey(round, roundsPlayed);
  const owners: GambleOwner[] = [];
  if (round?.result.gamble?.self) owners.push('self');
  if (round?.result.gamble?.enemy) owners.push('enemy');

  const [done, setDone] = useState<{ key: string | null; owners: GambleOwner[] }>({ key: null, owners: [] });
  const doneOwners = done.key === key ? done.owners : [];

  const onOwnerDone = useCallback(
    (owner: GambleOwner) => {
      setDone((prev) => {
        const base = prev.key === key ? prev.owners : [];
        return base.includes(owner) ? prev : { key, owners: [...base, owner] };
      });
    },
    [key]
  );

  const active = owners.filter((o) => !doneOwners.includes(o));
  return { held: active.length > 0, active, onOwnerDone };
}
