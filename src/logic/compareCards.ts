import type { CardMaster } from '../types/card';
import type { CompareResult, GambleOutcome } from '../types/game';
import { isGamble } from './rebel';

/** ギャンブルで投げるコインの数（常に3回投げる） */
export const GAMBLE_TOSS_COUNT = 3;

export interface CompareOptions {
  /** 0以上1未満の乱数。ギャンブルのコイントスに使う（省略時は Math.random） */
  rng?: () => number;
  /** この側のギャンブルは、発動したら必ず成功する（ストリートの死神） */
  guaranteedGamble?: { self?: boolean; enemy?: boolean };
}

/** コイン3回分のトス結果から、ギャンブルの成否を決める（当たり数 ≥ カードのコイン数なら成功） */
export function resolveGamble(coin: number, tosses: boolean[], guaranteed = false): GambleOutcome {
  const hits = tosses.filter(Boolean).length;
  return { coin, tosses, hits, success: guaranteed || hits >= coin, ...(guaranteed ? { guaranteed: true } : {}) };
}

function tossGamble(coin: number, rng: () => number, guaranteed: boolean): GambleOutcome {
  if (guaranteed) return resolveGamble(coin, Array(GAMBLE_TOSS_COUNT).fill(true), true);
  const tosses = Array.from({ length: GAMBLE_TOSS_COUNT }, () => rng() < 0.5);
  return resolveGamble(coin, tosses);
}

/**
 * 勝敗判定ロジック
 * ------------------------------------------------------------------
 * ① Root Counter（最優先）: Monster Pride ① は ⑤ に必ず勝つ（ギャンブルより優先。コイントスも行わない）
 * ② Gamble: PPが相手のLegacyと一致するギャンブルカードは、PPを加算する前にコインを3回投げる。
 *    当たりが「コインの数」以上なら成功（2→50%、3→12.5%）、足りなければMPに関係なく負け。
 *    一致するPPが1つもなければトスしない。
 * ③ Potential Point: 自分のPPのうち「相手のLegacyと一致する枠」を自分のMPに加算
 * ④ Void: 相手のPP加算のみを無効化する（自分のPPは通常通り適用）。ギャンブルのPPは無効化できない
 * ⑤ 最終的なMonster Prideを比較
 * ⑥ 同値なら引き分け
 *
 * 乱数は options.rng で渡す。オンライン対戦ではサーバーが1回だけ判定し、結果を両者に同じ内容で配る。
 */
export function compareCards(self: CardMaster, enemy: CardMaster, options: CompareOptions = {}): CompareResult {
  // ① Root Counter
  if (self.monsterPride === 1 && enemy.monsterPride === 5) {
    return {
      winner: 'self',
      selfPower: self.monsterPride,
      enemyPower: enemy.monsterPride,
      rootCounter: true,
      rootCounterSide: 'self',
      selfVoidNullifiedEnemyBonus: false,
      enemyVoidNullifiedSelfBonus: false,
    };
  }
  if (enemy.monsterPride === 1 && self.monsterPride === 5) {
    return {
      winner: 'enemy',
      selfPower: self.monsterPride,
      enemyPower: enemy.monsterPride,
      rootCounter: true,
      rootCounterSide: 'enemy',
      selfVoidNullifiedEnemyBonus: false,
      enemyVoidNullifiedSelfBonus: false,
    };
  }

  const matchingSlots = (owner: CardMaster, opponent: CardMaster) =>
    owner.potentialPoints.filter((pp) => pp.legacy === opponent.legacy);
  const sumMatchingPP = (owner: CardMaster, opponent: CardMaster) =>
    matchingSlots(owner, opponent).reduce((sum, pp) => sum + pp.value, 0);

  // ② Gamble（PPを加算する前にトス。一致するPPがあるときだけ）
  const rng = options.rng ?? Math.random;
  const gamble: NonNullable<CompareResult['gamble']> = {};
  if (isGamble(self) && matchingSlots(self, enemy).length > 0) {
    gamble.self = tossGamble(self.gambleCoin ?? 0, rng, options.guaranteedGamble?.self === true);
  }
  if (isGamble(enemy) && matchingSlots(enemy, self).length > 0) {
    gamble.enemy = tossGamble(enemy.gambleCoin ?? 0, rng, options.guaranteedGamble?.enemy === true);
  }
  const selfGambleFailed = gamble.self !== undefined && !gamble.self.success;
  const enemyGambleFailed = gamble.enemy !== undefined && !gamble.enemy.success;
  const selfGambleActive = gamble.self?.success === true;
  const enemyGambleActive = gamble.enemy?.success === true;

  // ③ Potential Point（相手のLegacyと一致する自分のPP枠を合算。ギャンブル失敗時は加算しない）
  let selfBonus = selfGambleFailed ? 0 : sumMatchingPP(self, enemy);
  let enemyBonus = enemyGambleFailed ? 0 : sumMatchingPP(enemy, self);

  // ④ Void（相手のPP加算のみを無効化。ギャンブルが成功したPPは無効化できない）
  const selfVoidNullifiedEnemyBonus = self.hasVoid && enemyBonus !== 0 && !enemyGambleActive;
  const enemyVoidNullifiedSelfBonus = enemy.hasVoid && selfBonus !== 0 && !selfGambleActive;

  if (self.hasVoid && !enemyGambleActive) enemyBonus = 0;
  if (enemy.hasVoid && !selfGambleActive) selfBonus = 0;

  // ⑤ 最終的なMonster Prideを比較
  const selfPower = self.monsterPride + selfBonus;
  const enemyPower = enemy.monsterPride + enemyBonus;

  // ⑥ 同値なら引き分け。ギャンブルに失敗した側は、MPに関係なく負け（両方失敗なら引き分け）
  let winner: CompareResult['winner'] = 'draw';
  if (selfGambleFailed || enemyGambleFailed) {
    if (selfGambleFailed && !enemyGambleFailed) winner = 'enemy';
    else if (enemyGambleFailed && !selfGambleFailed) winner = 'self';
  } else if (selfPower > enemyPower) winner = 'self';
  else if (enemyPower > selfPower) winner = 'enemy';

  const result: CompareResult = {
    winner,
    selfPower,
    enemyPower,
    rootCounter: false,
    selfVoidNullifiedEnemyBonus,
    enemyVoidNullifiedSelfBonus,
  };
  if (gamble.self || gamble.enemy) result.gamble = gamble;
  return result;
}
