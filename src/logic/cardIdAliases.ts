import aliases from '../data/cardIdAliases.json';

/**
 * カードデータの更新で、同じカードとして統合された旧IDを新IDに置き換える
 * （所持カード・保存デッキの読み込み時に使う）。重複は除く。
 */
export function migrateCardIds(ids: string[]): string[] {
  const map = aliases as Record<string, string>;
  return Array.from(new Set(ids.map((id) => map[id] ?? id)));
}
