import type { CardMaster } from '../types/card';
import { isRebel, restrictedTotal } from './rebel';

/** 1デッキの必要枚数（Phase 1固定。将来ルール可変にする場合はここを起点に拡張） */
export const DECK_SIZE = 5;

/** Rebel（Void・ギャンブル）と聖・邪の合計の上限（聖・邪でもあるRebelは2枚分） */
export const RESTRICTED_TOTAL_LIMIT = 3;
/** Rebel Card（Void・ギャンブル）の上限枚数 */
export const REBEL_LIMIT = 1;
/** 旧名（Voidだけだった頃の名前）。REBEL_LIMIT と同じ */
export const VOID_LIMIT = REBEL_LIMIT;
/** Monster Pride合計の上限 */
export const MONSTER_PRIDE_TOTAL_LIMIT = 15;

export interface DeckValidationResult {
  isValid: boolean;
  errors: string[];
  monsterPrideTotal: number;
  restrictedCount: number; // Rebel＋聖・邪の合計（聖・邪でもあるRebelは2として数える）
  /** Rebel Card（Void・ギャンブル）の枚数 */
  rebelCount: number;
  /** Voidを持つカードの枚数 */
  voidCount: number;
}

/**
 * デッキ構築ルールの検証（プレイヤー・NPC共通で使用）
 *
 * BATTLE RULES:
 * 1. Rebel Card（Void・ギャンブル）は1デッキ1枚まで。Rebelと聖・邪は合計3枚まで
 *    （聖・邪でもあるRebelは2枚として数える）
 * 2. Monster Pride合計は1デッキ15以下
 * 3. 同一カード内でPotential Pointの重複Legacy不可 → これはカードデータ自体の制約
 *    （カードマスターの時点で保証されている前提のため、ここではデッキ内の
 *    重複カード採用のチェックは行わない）
 */
export function validateDeck(cards: CardMaster[]): DeckValidationResult {
  const errors: string[] = [];

  if (cards.length !== DECK_SIZE) {
    errors.push(`デッキは${DECK_SIZE}枚である必要があります（現在${cards.length}枚）`);
  }

  const monsterPrideTotal = cards.reduce((sum, c) => sum + c.monsterPride, 0);
  if (monsterPrideTotal > MONSTER_PRIDE_TOTAL_LIMIT) {
    errors.push(
      `Monster Pride合計は${MONSTER_PRIDE_TOTAL_LIMIT}以下である必要があります（現在${monsterPrideTotal}）`
    );
  }

  const restrictedCount = restrictedTotal(cards);
  if (restrictedCount > RESTRICTED_TOTAL_LIMIT) {
    errors.push(
      `Rebel・聖・邪のカードは合計${RESTRICTED_TOTAL_LIMIT}枚までです（現在${restrictedCount}枚。聖・邪のRebelは2枚分）`
    );
  }

  const rebelCount = cards.filter(isRebel).length;
  if (rebelCount > REBEL_LIMIT) {
    errors.push(`Rebel Card（Void・ギャンブル）は${REBEL_LIMIT}枚までです（現在${rebelCount}枚）`);
  }
  const voidCount = cards.filter((c) => c.hasVoid).length;

  return {
    isValid: errors.length === 0,
    errors,
    monsterPrideTotal,
    restrictedCount,
    rebelCount,
    voidCount,
  };
}
