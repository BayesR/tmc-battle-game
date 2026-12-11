import type { BattleStreetRarity, CardMaster, Legacy, NpcLevel } from '../types/card';
import { NPC_LEVELS } from '../types/card';
import { DECK_SIZE, REBEL_LIMIT, RESTRICTED_TOTAL_LIMIT, validateDeck } from './deckRules';
import { REAPER_CARD_ID, isGamble, isHolyOrEvil, isRebel, restrictedTotal, restrictedWeight } from './rebel';

/**
 * NPCレベルに応じて「使用可能なカードプール」を絞り込む。
 *
 * Phase 1の暫定仕様：NPCレベルは累積方式にしている
 * （例：Lv3のNPCは Lv1〜Lv3 のカードを使える）。
 * Phase 3のストーリーモードで「このNPCはこのカードプールのみ」という
 * 個別指定に差し替えたくなった場合も、この関数の呼び出し側を
 * 差し替えるだけで対応できるように、pool・level 以外の外部状態には依存しない。
 */
export function getPoolForNpcLevel(allCards: CardMaster[], level: NpcLevel): CardMaster[] {
  const levelIndex = NPC_LEVELS.indexOf(level);
  const allowedLevels = new Set(NPC_LEVELS.slice(0, levelIndex + 1));
  // 通常のNPCはギャンブルカードを使わない（ギャンブルを使うのはストリートの死神だけ）
  return allCards.filter((c) => allowedLevels.has(c.suggestedNpcLevel) && !isGamble(c));
}

function shuffle<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

const MAX_ATTEMPTS = 3000;

/**
 * カードプールから、BATTLE RULES（Rebel1枚まで・Rebel＋聖・邪は計3枚、Monster Pride合計15以下）
 * を満たすデッキ5枚をランダム抽選する。
 * 「条件を満たすまで抽選し直す」方式（引き継ぎドキュメント 4章の想定通り）。
 *
 * 抽選しきれない場合（プールが小さすぎる等）は null を返すので、
 * 呼び出し側でエラーハンドリングすること。
 */
export function generateNpcDeck(
  allCards: CardMaster[],
  level: NpcLevel
): CardMaster[] | null {
  const pool = getPoolForNpcLevel(allCards, level);
  if (pool.length < DECK_SIZE) return null;

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const candidate = shuffle(pool).slice(0, DECK_SIZE);
    if (validateDeck(candidate).isValid) {
      return candidate;
    }
  }

  // 完全ランダムで見つからない場合のフォールバック：
  // 制約を優先しながら貪欲に組み立てる（最低限、動く対戦は成立させる）
  return greedyFallbackDeck(pool);
}

function greedyFallbackDeck(pool: CardMaster[]): CardMaster[] | null {
  const shuffled = shuffle(pool);
  const deck: CardMaster[] = [];

  for (const card of shuffled) {
    if (deck.length >= DECK_SIZE) break;
    const trial = [...deck, card];
    // 途中段階でも「採用済み分だけ」で上限を超えないかをチェック
    const restrictedCount = restrictedTotal(trial);
    const rebelCount = trial.filter(isRebel).length;
    const mpTotal = trial.reduce((s, c) => s + c.monsterPride, 0);
    // 残り枠で最小Monster Pride(1)を積んでも15を超えないよう、緩めの見積りでガード
    const remainingSlots = DECK_SIZE - trial.length;
    if (restrictedCount > RESTRICTED_TOTAL_LIMIT || rebelCount > REBEL_LIMIT) continue;
    if (mpTotal + remainingSlots * 1 > 15 && trial.length < DECK_SIZE) {
      if (mpTotal > 15) continue;
    }
    deck.push(card);
  }

  return validateDeck(deck).isValid ? deck : null;
}

/* ---------------------------------------------------------------
   NPCレベル別プロファイル（デッキ構築ルール＋対戦時の出し方）
   ------------------------------------------------------------------
   要件（テスト実装）：
   Lv1：聖・邪不使用／MP合計12〜13／MP5不使用／Void不使用／出し方は完全ランダム
   Lv2：邪不使用／MP合計14〜15／MP5とVoidを必ず使用／出し方は完全ランダム
   Lv3：邪不使用／MP合計15／MP5・MP1・Voidを必ず使用／PPが高いものを優先／
        初手はMP5・MP1・MP4・Voidのいずれかをランダムに、以降はランダム
   Lv4：聖・邪を積極的に使用／MP合計15／MP5か6・MP1・Voidを必ず使用／PPが高いものを優先／
        初手はMP5か6・MP1・MP4・Voidのいずれかをランダムに、以降は相手のLegacyを予測して相性の良いカードを出す
--------------------------------------------------------------- */
export type NpcPlayStyle = 'random' | 'openSpecialThenRandom' | 'openSpecialThenMatchup' | 'reaperAI';

export interface NpcLevelProfile {
  excludeLegacies: Legacy[];
  excludeMP: number[];
  allowVoid: boolean;
  requireVoid: boolean;
  /** 各要素は「そのMonster Prideを持つカードを1枚以上含む」制約。配列を渡すといずれか一致でOK（例：[5,6]） */
  requireMP: (number | number[])[];
  requireLegacies: Legacy[];
  mpTotalRange: [number, number];
  preferHighPP: boolean;
  playStyle: NpcPlayStyle;
  /** 残り枠を埋める時の、MPごとの採用されやすさ（重み。未指定のMPは1）。Lv3・Lv4はMP4を採用されやすくする */
  fillMpWeight?: Record<number, number>;
  /** true の場合、採用するカードを「同じLegacy・同じMPの中でPP合計が最大のカード」に絞る（Lv3・Lv4） */
  maxPpOnly?: boolean;
  /** true の場合、「聖 MP2」のカードをデッキに入れない */
  excludeHolyMp2?: boolean;
  /** 指定した場合、独自レアリティ（battleStreetRarity）がこの値以上のカードだけからデッキを作る */
  minRarity?: BattleStreetRarity;
  /** 指定した場合、独自レアリティがこの値より上のカード（例：'SR' ならUR以上）はデッキに入れない */
  maxRarity?: BattleStreetRarity;
}

/** Lv3・Lv4：MP2・MP3よりもMP4のカードを採用しやすくする重み */
const FILL_MP_WEIGHT_LV34: Record<number, number> = { 2: 0.5, 3: 1, 4: 6 };

export const NPC_LEVEL_PROFILE: Partial<Record<NpcLevel, NpcLevelProfile>> = {
  Lv1: {
    excludeLegacies: ['聖', '邪'],
    excludeMP: [5],
    allowVoid: false,
    requireVoid: false,
    requireMP: [],
    requireLegacies: [],
    mpTotalRange: [12, 13],
    preferHighPP: false,
    playStyle: 'random',
  },
  Lv2: {
    excludeLegacies: ['邪'],
    excludeMP: [],
    allowVoid: true,
    requireVoid: true,
    requireMP: [5],
    requireLegacies: [],
    mpTotalRange: [14, 15],
    preferHighPP: false,
    playStyle: 'random',
  },
  Lv3: {
    excludeLegacies: ['邪'],
    excludeMP: [],
    allowVoid: true,
    requireVoid: true,
    requireMP: [5, 1],
    requireLegacies: [],
    mpTotalRange: [15, 15],
    preferHighPP: true,
    playStyle: 'openSpecialThenRandom',
    fillMpWeight: FILL_MP_WEIGHT_LV34,
    maxPpOnly: true,
    excludeHolyMp2: true,
    minRarity: 'R',
    maxRarity: 'SR',
  },
  Lv4: {
    excludeLegacies: [],
    excludeMP: [],
    allowVoid: true,
    requireVoid: true,
    requireMP: [[5, 6], 1],
    requireLegacies: ['聖', '邪'],
    mpTotalRange: [15, 15],
    preferHighPP: true,
    playStyle: 'openSpecialThenMatchup',
    fillMpWeight: FILL_MP_WEIGHT_LV34,
    maxPpOnly: true,
    excludeHolyMp2: true,
    minRarity: 'SR',
  },
  // Lv5：ボス級カード用に温存されていた枠。ストリートの死神の出し方（reaperAI）に使用。
  // デッキ自体は generateReaperDeck() で別途生成するため、ここでは出し方の情報のみ使う。
  Lv5: {
    excludeLegacies: [],
    excludeMP: [],
    allowVoid: true,
    requireVoid: false,
    requireMP: [[5, 6], 1],
    requireLegacies: [],
    mpTotalRange: [15, 15],
    preferHighPP: true,
    playStyle: 'reaperAI',
  },
};

function ppTotal(card: CardMaster): number {
  return card.potentialPoints.reduce((sum, pp) => sum + pp.value, 0);
}

/**
 * 「同じLegacy・同じMonster Prideのカードの中で、PP合計が最大のカード」だけに絞る（同点は全て残す）。
 * Void・ギャンブルを持つカードは、持たないカードとは別のグループとして比べる
 * （PPが少ない代わりにVoidを持つカードが、必須枠のVoidごと消えてしまわないようにするため）。
 */
/** 独自レアリティの強さ順（大きいほど希少） */
const RARITY_RANK: Record<string, number> = { N: 0, R: 1, SR: 2, UR: 3, SUR: 4, SSUR: 5, SSSUR: 6 };
export const rarityAtLeast = (c: CardMaster, min: BattleStreetRarity): boolean => (RARITY_RANK[c.battleStreetRarity] ?? 0) >= RARITY_RANK[min];

/** 次に希少なレアリティ（「SR以下」を「UR未満」として判定するため） */
const nextRarity = (r: BattleStreetRarity): BattleStreetRarity =>
  (Object.keys(RARITY_RANK).find((k) => RARITY_RANK[k] === RARITY_RANK[r] + 1) ?? 'SSSUR') as BattleStreetRarity;

/** 「聖 MP2」のカード（Lv3・Lv4・死神のデッキには入れない） */
export const isHolyMp2 = (c: CardMaster): boolean => c.legacy === '聖' && c.monsterPride === 2;

export function keepMaxPpPerGroup(pool: CardMaster[]): CardMaster[] {
  const groupKey = (c: CardMaster) => `${c.legacy}|${c.monsterPride}|${isRebel(c) ? (c.hasVoid ? 'void' : 'gamble') : 'plain'}`;
  const best = new Map<string, number>();
  for (const c of pool) best.set(groupKey(c), Math.max(best.get(groupKey(c)) ?? -Infinity, ppTotal(c)));
  return pool.filter((c) => ppTotal(c) === best.get(groupKey(c)));
}

/** PP合計が高いカードを優先的に前方へ寄せた順序を作る（完全な固定順ではなく上位群内でランダム性を残す） */
function biasedOrder(pool: CardMaster[], preferHighPP: boolean): CardMaster[] {
  if (!preferHighPP) return shuffle(pool);
  const sorted = [...pool].sort((a, b) => ppTotal(b) - ppTotal(a));
  const cut = Math.max(1, Math.ceil(sorted.length * 0.6));
  return [...shuffle(sorted.slice(0, cut)), ...shuffle(sorted.slice(cut))];
}

/**
 * 重み付きのランダムな並び順（重みが大きいほど前に来やすい）。
 * PP優先（preferHighPP）の場合は、PP合計の上位6割のカードの重みを2倍にして、従来の「PPが高いものを優先」を保つ。
 */
function weightedOrder(pool: CardMaster[], profile: NpcLevelProfile): CardMaster[] {
  const sorted = [...pool].sort((a, b) => ppTotal(b) - ppTotal(a));
  const cut = Math.max(1, Math.ceil(sorted.length * 0.6));
  const topIds = new Set(profile.preferHighPP ? sorted.slice(0, cut).map((c) => c.id) : []);
  return pool
    .map((c) => {
      const w = (profile.fillMpWeight?.[c.monsterPride] ?? 1) * (topIds.has(c.id) ? 2 : 1);
      return { c, key: Math.pow(Math.random(), 1 / w) };
    })
    .sort((a, b) => b.key - a.key)
    .map((x) => x.c);
}

/** 残り枠を、Monster Pride合計が目標範囲に収まるようランダム探索で埋める */
function searchFillForSum(
  fillPool: CardMaster[],
  count: number,
  minSum: number,
  maxSum: number,
  existingDeck: CardMaster[],
  preferHighPP: boolean,
  orderFn?: (pool: CardMaster[]) => CardMaster[]
): CardMaster[] | null {
  if (count === 0) return minSum <= 0 && 0 <= maxSum ? [] : null;

  for (let attempt = 0; attempt < 300; attempt++) {
    const order = orderFn ? orderFn(fillPool) : biasedOrder(fillPool, preferHighPP);
    const picked: CardMaster[] = [];
    let restrictedCount = restrictedTotal(existingDeck);
    let rebelCount = existingDeck.filter(isRebel).length;

    for (const card of order) {
      if (picked.length >= count) break;
      const nextRestricted = restrictedCount + restrictedTotal([card]);
      const nextRebel = rebelCount + (isRebel(card) ? 1 : 0);
      if (nextRestricted > RESTRICTED_TOTAL_LIMIT || nextRebel > REBEL_LIMIT) continue;
      picked.push(card);
      restrictedCount = nextRestricted;
      rebelCount = nextRebel;
    }

    if (picked.length !== count) continue;
    const sum = picked.reduce((s, c) => s + c.monsterPride, 0);
    if (sum >= minSum && sum <= maxSum) return picked;
  }
  return null;
}

/** プロファイルの必須条件（MP指定・Void必須・Legacy必須）を満たすカードを1枚ずつ埋めていく */
function buildLevelDeck(pool: CardMaster[], profile: NpcLevelProfile): CardMaster[] | null {
  const deck: CardMaster[] = [];
  const usedIds = new Set<string>();

  function addCard(card: CardMaster) {
    deck.push(card);
    usedIds.add(card.id);
  }
  function available(predicate: (c: CardMaster) => boolean): CardMaster[] {
    return pool.filter((c) => !usedIds.has(c.id) && predicate(c));
  }

  // 必須枠（MP指定・Void・Legacy）から1枚選ぶ。MPの重みがあるレベルは、MP4が選ばれやすい並び順を使う
  const pickFirst = (candidates: CardMaster[]) =>
    (profile.fillMpWeight ? weightedOrder(candidates, profile) : biasedOrder(candidates, profile.preferHighPP))[0];

  for (const req of profile.requireMP) {
    const mpSet = Array.isArray(req) ? req : [req];
    if (deck.some((c) => mpSet.includes(c.monsterPride))) continue;
    const candidates = available((c) => mpSet.includes(c.monsterPride));
    if (candidates.length === 0) return null;
    addCard(pickFirst(candidates));
  }

  if (profile.requireVoid && !deck.some((c) => c.hasVoid)) {
    const candidates = available((c) => c.hasVoid);
    if (candidates.length === 0) return null;
    addCard(pickFirst(candidates));
  }

  for (const legacy of profile.requireLegacies) {
    if (deck.some((c) => c.legacy === legacy)) continue;
    const candidates = available((c) => c.legacy === legacy);
    if (candidates.length === 0) return null;
    addCard(pickFirst(candidates));
  }

  if (deck.length > DECK_SIZE) return null;

  const [mpMin, mpMax] = profile.mpTotalRange;
  const currentSum = deck.reduce((s, c) => s + c.monsterPride, 0);
  const remainingSlots = DECK_SIZE - deck.length;
  const filled = searchFillForSum(
    available(() => true),
    remainingSlots,
    mpMin - currentSum,
    mpMax - currentSum,
    deck,
    profile.preferHighPP,
    profile.fillMpWeight ? (p) => weightedOrder(p, profile) : undefined
  );
  if (!filled) return null;
  filled.forEach(addCard);

  const validation = validateDeck(deck);
  if (!validation.isValid) return null;
  const totalMP = deck.reduce((s, c) => s + c.monsterPride, 0);
  if (totalMP < mpMin || totalMP > mpMax) return null;

  return deck;
}

/**
 * NPCレベルごとのデッキ構築プロファイルを考慮したデッキ生成。
 * 条件を満たせなかった場合は、既存の汎用ランダム生成（BATTLE RULESのみ考慮）にフォールバックする。
 */
export function generateLevelTunedNpcDeck(allCards: CardMaster[], level: NpcLevel): CardMaster[] | null {
  const profile = NPC_LEVEL_PROFILE[level];
  if (!profile) return generateNpcDeck(allCards, level);

  let pool = getPoolForNpcLevel(allCards, level);
  if (profile.excludeLegacies.length) pool = pool.filter((c) => !profile.excludeLegacies.includes(c.legacy));
  if (profile.excludeMP.length) pool = pool.filter((c) => !profile.excludeMP.includes(c.monsterPride));
  if (!profile.allowVoid) pool = pool.filter((c) => !c.hasVoid);
  if (profile.minRarity) pool = pool.filter((c) => rarityAtLeast(c, profile.minRarity!));
  if (profile.maxRarity) pool = pool.filter((c) => !rarityAtLeast(c, nextRarity(profile.maxRarity!)));
  if (profile.excludeHolyMp2) pool = pool.filter((c) => !isHolyMp2(c));
  if (profile.maxPpOnly) pool = keepMaxPpPerGroup(pool);
  if (pool.length < DECK_SIZE) return generateNpcDeck(allCards, level);

  for (let attempt = 0; attempt < 80; attempt++) {
    const deck = buildLevelDeck(pool, profile);
    if (deck) return shuffle(deck);
  }
  // レベル別条件で見つからない場合は、既存の汎用ランダム生成にフォールバック
  return generateNpcDeck(allCards, level);
}

/** NPCの表示名を軽く生成する（Phase 3のストーリーモードで固有名に差し替え予定） */
export function generateNpcName(level: NpcLevel): string {
  const prefixes: Record<NpcLevel, string[]> = {
    Lv1: ['見習いの', '駆け出しの', '新米'],
    Lv2: ['腕利きの', '経験豊富な', '慣れた'],
    Lv3: ['熟練の', '手練れの', '選ばれし'],
    Lv4: ['伝説の', '最強クラスの', '無敗の'],
    Lv5: ['未知なる', '規格外の', '禁断の'],
  };
  const list = prefixes[level];
  const prefix = list[Math.floor(Math.random() * list.length)];
  return `${prefix}ジャナー`;
}

/* ---------------------------------------------------------------
   ストリートの死神　専用デッキ生成
   ------------------------------------------------------------------
   MP合計15固定・使用カードの制限なし（全Legacy使用可）・REAPERは50%の確率で採用（なしの場合も制限枠3を使い切る）・聖MP2は不採用・聖か邪のMP6・5・4を1枚必須・MP5か6とMP1を必須。
   カードの採用優先度はPotential Point合計と独自レアリティ（battleStreetRarity）の
   両方を加味し、SUR・UR・SRなど希少なカードを優先的に採用する。
--------------------------------------------------------------- */
const REAPER_RARITY_RANK: Record<string, number> = { N: 0, R: 1, SR: 2, UR: 3, SUR: 4, SSUR: 5, SSSUR: 6 };

/**
 * カードの採用優先度スコア（レアリティ＋PP合計）。
 * Void・聖・邪のカードは、低レアリティのものだと大きく減点し、高レアリティ（SR以上）のものは
 * 逆に加点することで、「Void/聖/邪を使う時は高レアリティのカードを使う」傾向を強める。
 */
function reaperCardScore(card: CardMaster): number {
  const rarityRank = REAPER_RARITY_RANK[card.battleStreetRarity] ?? 0;
  let score = rarityRank * 10 + ppTotal(card);
  const isRestricted = card.legacy === '聖' || card.legacy === '邪' || isRebel(card);
  if (isRestricted) {
    score += rarityRank >= 2 ? 60 : -600; // SR未満のVoid/聖/邪は極力避ける
  }
  return score;
}

/** レアリティ優先度＋PP合計のスコアが高いカードを優先的に前方へ寄せた順序を作る */
export function reaperBiasedOrder<T extends CardMaster>(pool: T[]): T[] {
  const sorted = [...pool].sort((a, b) => reaperCardScore(b) - reaperCardScore(a));
  const cut = Math.max(1, Math.ceil(sorted.length * 0.5));
  return [...shuffle(sorted.slice(0, cut)), ...shuffle(sorted.slice(cut))];
}

/** ストリートの死神のデッキに REAPER ON THE STREET が入る確率 */
export const REAPER_USE_RATE = 0.5;

function buildReaperDeckAttempt(pool: CardMaster[], withReaper: boolean): CardMaster[] | null {
  const deck: CardMaster[] = [];
  const usedIds = new Set<string>();
  // 死神のデッキには REAPER ON THE STREET を REAPER_USE_RATE の確率で入れる（入れる場合、Rebelは1枚までなので他のVoid・ギャンブルは入らない）
  const reaperCard = withReaper ? pool.find((c) => c.id === REAPER_CARD_ID) : undefined;
  function addCard(c: CardMaster) {
    deck.push(c);
    usedIds.add(c.id);
  }
  function available(pred: (c: CardMaster) => boolean): CardMaster[] {
    return pool.filter((c) => !usedIds.has(c.id) && !isGamble(c) && pred(c));
  }

  if (reaperCard) {
    deck.push(reaperCard);
    usedIds.add(reaperCard.id);
  }
  // REAPERとは別に、聖か邪でMPが6・5・4のカードを必ず1枚入れる
  // （REAPERは邪でRebelなので2枠分。聖・邪の枠は残り1枠なので、ちょうど1枚入る）
  {
    const candidates = available((c) => isHolyOrEvil(c) && [4, 5, 6].includes(c.monsterPride));
    if (candidates.length === 0) return null;
    // 候補（PP最大の絞り込み後）の中から、レアリティの偏りを付けずに均等に選ぶ
    addCard(shuffle(candidates)[0]);
  }
  // REAPERを入れない場合は、REAPER（2枠分）が使うはずだった制限枠（Rebel＋聖・邪の合計3枠）も使い切る。
  // 残りの枠に収まる聖・邪（またはVoid）のカードを、レアリティの偏りなしで均等に選んで足す
  if (!withReaper) {
    while (restrictedTotal(deck) < 3) {
      const left = 3 - restrictedTotal(deck);
      const hasRebel = deck.some(isRebel);
      const candidates = available((c) => restrictedWeight(c) > 0 && restrictedWeight(c) <= left && !(hasRebel && isRebel(c)));
      if (candidates.length === 0) return null;
      addCard(shuffle(candidates)[0]);
    }
  }
  if (!deck.some((c) => [5, 6].includes(c.monsterPride))) {
    const candidates = available((c) => [5, 6].includes(c.monsterPride));
    if (candidates.length === 0) return null;
    addCard(reaperBiasedOrder(candidates)[0]);
  }
  if (!deck.some((c) => c.monsterPride === 1)) {
    const candidates = available((c) => c.monsterPride === 1);
    if (candidates.length === 0) return null;
    addCard(reaperBiasedOrder(candidates)[0]);
  }
  if (deck.length > DECK_SIZE) return null;

  const currentSum = deck.reduce((s, c) => s + c.monsterPride, 0);
  const remainingSlots = DECK_SIZE - deck.length;
  const filled = searchFillForSum(available(() => true), remainingSlots, 15 - currentSum, 15 - currentSum, deck, false, reaperBiasedOrder);
  if (!filled) return null;
  filled.forEach(addCard);

  const validation = validateDeck(deck);
  if (!validation.isValid) return null;
  const totalMP = deck.reduce((s, c) => s + c.monsterPride, 0);
  if (totalMP !== 15) return null;
  // 制限枠（Rebel＋聖・邪）は、REAPERあり・なしのどちらでも3枠ちょうど使い切る
  if (restrictedTotal(deck) !== 3) return null;
  return deck;
}

/**
 * ストリートの死神専用のデッキ生成。suggestedNpcLevelによる絞り込みは行わず、
 * 全カードプールから条件を満たすデッキを探す（レベル制限のない特別な相手のため）。
 */
export function generateReaperDeck(fullPool: CardMaster[], options: { withReaper?: boolean } = {}): CardMaster[] {
  // REAPER を入れるかどうか（既定は 50%。テスト用に options で固定できる）
  const withReaper = options.withReaper ?? Math.random() < REAPER_USE_RATE;
  // 採用するのは、同じLegacy・同じMPの中でPP合計が最大のカードだけ（REAPERは入れる時だけ別扱いで追加）
  const reaperCard = fullPool.find((c) => c.id === REAPER_CARD_ID);
  const pool = [...keepMaxPpPerGroup(fullPool.filter((c) => !isGamble(c) && !isHolyMp2(c) && rarityAtLeast(c, 'SR'))), ...(withReaper && reaperCard ? [reaperCard] : [])];
  for (let attempt = 0; attempt < 400; attempt++) {
    const deck = buildReaperDeckAttempt(pool, withReaper);
    if (deck) return shuffle(deck);
  }
  // 条件を満たすデッキが見つからない場合は、既存のLv4プロファイルにフォールバック（この場合は REAPER は入らない）
  return generateLevelTunedNpcDeck(fullPool, 'Lv4') ?? [];
}
