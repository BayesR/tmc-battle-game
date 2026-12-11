import type { CardMaster } from '../types/card';

/**
 * Rebel Card（反逆のカード）= Void または ギャンブルを持つカード。
 * デッキ構築ルール：Rebelは1デッキ1枚まで。Rebelと聖・邪の合計は3枚まで
 * （聖・邪でもあるRebelは2枚分として数える）。
 */
export const isGamble = (c: Pick<CardMaster, 'gambleCoin'>): boolean => (c.gambleCoin ?? 0) > 0;
export const isRebel = (c: Pick<CardMaster, 'hasVoid' | 'gambleCoin'>): boolean => c.hasVoid || isGamble(c);
export const isHolyOrEvil = (c: Pick<CardMaster, 'legacy'>): boolean => c.legacy === '聖' || c.legacy === '邪';

/** 制限枠（Rebel＋聖・邪）での、このカード1枚の数え方。聖・邪でもあるRebelは2、それ以外のRebel・聖・邪は1、通常カードは0 */
export function restrictedWeight(c: Pick<CardMaster, 'legacy' | 'hasVoid' | 'gambleCoin'>): number {
  const rebel = isRebel(c);
  const special = isHolyOrEvil(c);
  if (rebel && special) return 2;
  return rebel || special ? 1 : 0;
}

export const restrictedTotal = (cards: Pick<CardMaster, 'legacy' | 'hasVoid' | 'gambleCoin'>[]): number =>
  cards.reduce((s, c) => s + restrictedWeight(c), 0);

/** ストリートの死神が必ずデッキに入れるギャンブルカード（REAPER ON THE STREET）。パックには入らない */
export const REAPER_CARD_ID = 'C000541';
