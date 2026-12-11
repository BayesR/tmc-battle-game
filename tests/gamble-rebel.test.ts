import test from 'node:test';
import assert from 'node:assert/strict';
import { compareCards, resolveGamble } from '../src/logic/compareCards';
import { validateDeck } from '../src/logic/deckRules';
import { generateLevelTunedNpcDeck, generateReaperDeck, getPoolForNpcLevel, rarityAtLeast } from '../src/logic/npcDeckGenerator';
import { isGamble, isRebel, restrictedTotal, restrictedWeight, REAPER_CARD_ID } from '../src/logic/rebel';
import { openPack, rollRareWinReward, rollReaperWinReward } from '../src/logic/battleStreetRewards';
import { createInitialMatchState, matchReducer } from '../src/logic/battleEngine';
import { migrateCardIds } from '../src/logic/cardIdAliases';
import { onlineReducer, viewFor, flipResult, createInitialOnlineState, type OnlineContext } from '../src/online/match';
import { describeCard } from '../src/online/statsFormat';
import { buildMatchLog } from '../src/online/matchLog';
import { toDeckCard } from '../src/types/card';
import type { CardMaster, Legacy } from '../src/types/card';
import { CARD_POOL, seededRandom, withSeededMath } from './helpers';

const NONE = { legacy: '未使用', value: 0 } as const;
const mk = (id: string, mp: number, legacy: Legacy, pp: [Legacy, number][] = [], extra: Partial<CardMaster> = {}): CardMaster => ({
  id,
  name: id,
  legacy,
  monsterPride: mp,
  potentialPoints: [
    pp[0] ? { legacy: pp[0][0], value: pp[0][1] } : NONE,
    pp[1] ? { legacy: pp[1][0], value: pp[1][1] } : NONE,
    NONE,
  ],
  hasVoid: false,
  rarity: 'N',
  suggestedNpcLevel: 'Lv1',
  battleStreetRarity: 'N',
  ...extra,
});

const ALWAYS_HIT = () => 0; // 3回とも当たり
const ALWAYS_MISS = () => 0.99; // 3回とも外れ
const NO_TOSS = () => {
  throw new Error('コイントスは行われないはず');
};

const byId = (id: string) => CARD_POOL.find((c) => c.id === id)!;

// ---------------------------------------------------------------------------
// 確率
// ---------------------------------------------------------------------------
test('ギャンブルの確率：コイン3回の全8通りで、コイン2は50%・コイン3は12.5%', () => {
  const all: boolean[][] = [];
  for (let m = 0; m < 8; m++) all.push([Boolean(m & 1), Boolean(m & 2), Boolean(m & 4)]);
  assert.equal(all.length, 8);
  assert.equal(all.filter((t) => resolveGamble(2, t).success).length, 4); // 4/8 = 50%
  assert.equal(all.filter((t) => resolveGamble(3, t).success).length, 1); // 1/8 = 12.5%
  // コイン2は「2連続」でなくてよい（当たり・外れ・当たり でも成功）
  assert.equal(resolveGamble(2, [true, false, true]).success, true);
  assert.equal(resolveGamble(2, [true, false, false]).success, false);
});

test('ギャンブルの確率：実際の判定を乱数で多数回回すと、おおむね50%／12.5%', () => {
  const sunny = byId('C000532');
  const reaper = byId(REAPER_CARD_ID);
  const rng = seededRandom(123);
  const target2 = mk('t2', 1, '環');
  const target3 = mk('t3', 1, '制');
  let ok2 = 0;
  let ok3 = 0;
  const N = 20000;
  for (let i = 0; i < N; i++) {
    if (compareCards(sunny, target2, { rng }).gamble?.self?.success) ok2++;
    if (compareCards(reaper, target3, { rng }).gamble?.self?.success) ok3++;
  }
  assert.ok(Math.abs(ok2 / N - 0.5) < 0.02, `コイン2: ${ok2 / N}`);
  assert.ok(Math.abs(ok3 / N - 0.125) < 0.015, `コイン3: ${ok3 / N}`);
});

// ---------------------------------------------------------------------------
// 判定
// ---------------------------------------------------------------------------
test('ギャンブル成功：PPが加算され、通常どおりMPを比べる', () => {
  const g = mk('g', 3, '制', [['環', 1]], { gambleCoin: 2 });
  const r = compareCards(g, mk('x', 3, '環'), { rng: ALWAYS_HIT });
  assert.equal(r.gamble?.self?.success, true);
  assert.equal(r.selfPower, 4);
  assert.equal(r.winner, 'self');
});

test('ギャンブル失敗：MPが上回っていても負け（PPは加算されない）', () => {
  const g = mk('g', 4, '制', [['環', 1]], { gambleCoin: 2 });
  const r = compareCards(g, mk('x', 2, '環'), { rng: ALWAYS_MISS });
  assert.equal(r.gamble?.self?.success, false);
  assert.equal(r.winner, 'enemy');
  assert.equal(r.selfPower, 4);
});

test('一致するPPがなければトスしない（PPが複数あっても、合うものがなければ振らない）', () => {
  const g = mk('g', 4, '制', [['環', 1], ['愛', 1]], { gambleCoin: 3 });
  const r = compareCards(g, mk('x', 2, '聖'), { rng: NO_TOSS });
  assert.equal(r.gamble, undefined);
  assert.equal(r.winner, 'self');
});

test('PPが複数あっても、1つでも合えばトスは1回だけ（3枚投げる）', () => {
  let calls = 0;
  const rng = () => {
    calls++;
    return 0;
  };
  const g = mk('g', 3, '制', [['環', 1], ['愛', 1]], { gambleCoin: 2 });
  compareCards(g, mk('x', 2, '愛'), { rng });
  assert.equal(calls, 3);
});

test('Root Counterはギャンブルより優先（トスしない）', () => {
  const g5 = mk('g5', 5, '制', [['環', 1]], { gambleCoin: 3 });
  const one = mk('one', 1, '環');
  const r = compareCards(g5, one, { rng: NO_TOSS });
  assert.equal(r.rootCounter, true);
  assert.equal(r.winner, 'enemy');
  assert.equal(r.gamble, undefined);

  const g1 = mk('g1', 1, '制', [['環', 1]], { gambleCoin: 3 });
  const five = mk('five', 5, '環');
  const r2 = compareCards(g1, five, { rng: NO_TOSS });
  assert.equal(r2.winner, 'self');
  assert.equal(r2.rootCounter, true);
});

test('ギャンブルのPPはVoidで打ち消せない（成功時）。通常のPPはこれまでどおり打ち消される', () => {
  const g = mk('g', 3, '制', [['環', 1]], { gambleCoin: 2 });
  const v = mk('v', 3, '環', [], { hasVoid: true });
  const r = compareCards(g, v, { rng: ALWAYS_HIT });
  assert.equal(r.selfPower, 4);
  assert.equal(r.winner, 'self');
  assert.equal(r.enemyVoidNullifiedSelfBonus, false);

  const normal = mk('n', 3, '制', [['環', 1]]);
  const r2 = compareCards(normal, v);
  assert.equal(r2.selfPower, 3);
  assert.equal(r2.enemyVoidNullifiedSelfBonus, true);
});

test('死神（guaranteedGamble）：発動したら必ず成功し、乱数は使わない', () => {
  const reaper = byId(REAPER_CARD_ID);
  const target = mk('x', 4, '制');
  const r = compareCards(target, reaper, { rng: NO_TOSS, guaranteedGamble: { enemy: true } });
  assert.equal(r.gamble?.enemy?.success, true);
  assert.equal(r.gamble?.enemy?.guaranteed, true);
  assert.equal(r.enemyPower, 6); // MP4 + 制PP+2
  assert.equal(r.winner, 'enemy');
});

test('反転：flipResultは判定の席を入れ替えた結果と一致する（ギャンブルあり）', () => {
  const sunny = byId('C000532');
  const x = mk('x', 3, '環');
  const a = flipResult(compareCards(sunny, x, { rng: seededRandom(5) }));
  const b = compareCards(x, sunny, { rng: seededRandom(5) });
  assert.deepEqual(a, b);
  assert.ok(b.gamble?.enemy);
  assert.equal('self' in (b.gamble ?? {}), false);
});

test('現在のカードで、両者が同時にギャンブルになる組み合わせは存在しない', () => {
  const gambles = CARD_POOL.filter(isGamble);
  for (const a of gambles) {
    for (const b of gambles) {
      const both =
        a.potentialPoints.some((p) => p.legacy === b.legacy) && b.potentialPoints.some((p) => p.legacy === a.legacy);
      assert.equal(both, false, `${a.id} vs ${b.id}`);
    }
  }
});

// ---------------------------------------------------------------------------
// カードデータ
// ---------------------------------------------------------------------------
test('カードデータ：確認済みのみ・ギャンブル2枚・SUNNY SCOTCHは通常版とギャンブル版が別カード', () => {
  assert.equal(CARD_POOL.length, 272);
  assert.equal(CARD_POOL.some((c) => c.id === 'C000498'), false, '未確認（Verified=FALSE）のカードは入れない');
  assert.equal(new Set(CARD_POOL.map((c) => c.id)).size, CARD_POOL.length);
  const gambles = CARD_POOL.filter(isGamble);
  assert.deepEqual(gambles.map((c) => [c.id, c.gambleCoin]).sort(), [['C000532', 2], ['C000541', 3]]);
  const sunny = CARD_POOL.filter((c) => c.name === 'SUNNY SCOTCH');
  assert.equal(sunny.length, 2);
  assert.notEqual(describeCard(sunny[0]), describeCard(sunny[1]));
  assert.ok(sunny.some((c) => describeCard(c).includes('Gamble2')));
});

test('旧IDの引き継ぎ：統合されたカードのIDは新IDに置き換わり、重複は除かれる', () => {
  assert.deepEqual(migrateCardIds(['C000279', 'C000100', 'C000001']), ['C000100', 'C000001']);
  assert.deepEqual(migrateCardIds(['C000364']), ['C000184']);
  for (const id of migrateCardIds(['C000279', 'C000364'])) assert.ok(CARD_POOL.some((c) => c.id === id));
});

// ---------------------------------------------------------------------------
// デッキルール
// ---------------------------------------------------------------------------
test('デッキルール：Rebelは1枚まで。Rebel＋聖・邪は3枚まで（聖・邪のRebelは2枚分）', () => {
  const plain = (n: number) => mk(`p${n}`, 1, '環');
  const void1 = mk('v1', 1, '環', [], { hasVoid: true });
  const void2 = mk('v2', 1, '愛', [], { hasVoid: true });
  const gamble = mk('g1', 1, '制', [], { gambleCoin: 2 });
  const evilGamble = mk('eg', 1, '邪', [], { gambleCoin: 3 });
  const holy = mk('h1', 1, '聖');
  const evil = mk('e1', 1, '邪');
  const holy2 = mk('h2', 1, '聖');

  assert.equal(restrictedWeight(evilGamble), 2);
  assert.equal(restrictedWeight(void1), 1);
  assert.equal(restrictedWeight(holy), 1);
  assert.equal(restrictedWeight(plain(1)), 0);
  assert.ok(isRebel(void1) && isRebel(gamble) && !isRebel(holy));

  assert.equal(validateDeck([void1, plain(1), plain(2), plain(3), plain(4)]).isValid, true);
  assert.equal(validateDeck([void1, void2, plain(1), plain(2), plain(3)]).isValid, false, 'Void2枚は不可');
  assert.equal(validateDeck([void1, gamble, plain(1), plain(2), plain(3)]).isValid, false, 'VoidとギャンブルもRebel2枚で不可');
  assert.equal(validateDeck([void1, holy, evil, plain(1), plain(2)]).isValid, true, 'Void1＋聖1＋邪1 = 3');
  assert.equal(validateDeck([void1, holy, evil, holy2, plain(2)]).isValid, false, 'Rebel＋聖・邪が4');
  assert.equal(validateDeck([evilGamble, holy, plain(1), plain(2), plain(3)]).isValid, true, '邪のRebel(2)＋聖(1) = 3');
  assert.equal(validateDeck([evilGamble, holy, evil, plain(2), plain(3)]).isValid, false, '邪のRebel(2)＋聖＋邪 = 4');
  assert.equal(validateDeck([gamble, holy, evil, plain(2), plain(3)]).isValid, true, '制のRebel(1)＋聖＋邪 = 3');
});

test('既存の保存デッキは新ルールでも有効：Voidカードは全て環・愛・制で、聖・邪と重ならない', () => {
  for (const c of CARD_POOL.filter((x) => x.hasVoid)) assert.ok(!(c.legacy === '聖' || c.legacy === '邪'), c.id);
});

// ---------------------------------------------------------------------------
// NPC・死神・パック
// ---------------------------------------------------------------------------
test('通常のNPCのデッキにギャンブルカードは入らない（全レベル）', () => {
  withSeededMath(11, () => {
    for (const level of ['Lv1', 'Lv2', 'Lv3', 'Lv4'] as const) {
      for (let i = 0; i < 60; i++) {
        const deck = generateLevelTunedNpcDeck(CARD_POOL, level) ?? [];
        assert.equal(deck.length, 5);
        assert.equal(deck.some(isGamble), false, level);
        assert.equal(validateDeck(deck).isValid, true, level);
      }
    }
  });
});

test('ストリートの死神のデッキ（REAPERあり）：REAPER ON THE STREET が入り、デッキルールも満たす', () => {
  withSeededMath(21, () => {
    for (let i = 0; i < 80; i++) {
      const deck = generateReaperDeck(CARD_POOL, { withReaper: true });
      assert.equal(deck.length, 5);
      assert.ok(deck.some((c) => c.id === REAPER_CARD_ID), 'REAPERが入っている');
      assert.equal(deck.filter(isRebel).length, 1, 'Rebelは1枚だけ');
      assert.equal(validateDeck(deck).isValid, true);
    }
  });
});

test('パック・通常報酬に REAPER ON THE STREET は出ない', () => {
  withSeededMath(31, () => {
    for (let i = 0; i < 4000; i++) {
      assert.equal(openPack(CARD_POOL, []).some((c) => c.id === REAPER_CARD_ID), false);
      assert.notEqual(rollRareWinReward(CARD_POOL, [], 30).id, REAPER_CARD_ID);
    }
  });
});

test('死神に勝った報酬：REAPERが未所持なら必ず1枚もらえる。所持済みなら通常報酬（REAPERは重ねて出ない）', () => {
  withSeededMath(41, () => {
    for (let i = 0; i < 200; i++) assert.equal(rollReaperWinReward(CARD_POOL, ['C000001'], 5).id, REAPER_CARD_ID);
    for (let i = 0; i < 200; i++) {
      const reward = rollReaperWinReward(CARD_POOL, [REAPER_CARD_ID], 30);
      assert.notEqual(reward.id, REAPER_CARD_ID);
    }
  });
});

test('NPC対戦（死神）：REAPERのギャンブルは発動したら必ず成功する', () => {
  const reaper = byId(REAPER_CARD_ID);
  const filler = CARD_POOL.filter((c) => !isRebel(c) && c.legacy === '制' && c.monsterPride === 2).slice(0, 5);
  assert.equal(filler.length, 5);
  const enemyFill = CARD_POOL.filter((c) => !isRebel(c) && c.legacy === '環' && c.monsterPride === 1).slice(0, 4);
  let state = matchReducer(createInitialMatchState(), {
    type: 'INIT',
    selfHand: filler.map(toDeckCard),
    enemyHand: [reaper, ...enemyFill].map(toDeckCard),
    npc: { name: '死神', level: 'Lv4', personality: 'random', guaranteedGamble: true },
  });
  const self = state.selfRemaining[0];
  const enemy = state.enemyRemaining.find((c) => c.id === REAPER_CARD_ID)!;
  state = { ...state, phase: 'ready', selectedSelfCardId: self.instanceId, pendingEnemyCard: enemy };
  const next = matchReducer(state, { type: 'PULL_UP' });
  const res = next.lastRound!.result;
  assert.equal(res.gamble?.enemy?.success, true);
  assert.equal(res.gamble?.enemy?.guaranteed, true);
});

// ---------------------------------------------------------------------------
// オンライン：サーバーが1回だけトスし、両者に同じ結果を配る
// ---------------------------------------------------------------------------
test('オンライン：ギャンブルの結果は両者の視点で同じ内容になり、試合ログにも残る', () => {
  const plain2 = CARD_POOL.filter((c) => !isRebel(c) && c.legacy !== '聖' && c.legacy !== '邪' && c.monsterPride === 2);
  const sunny = byId('C000532'); // 制 MP3、PP 環+1、コイン2
  const deckA = [sunny, ...plain2.filter((c) => c.legacy === '愛').slice(0, 4)];
  const deckB = plain2.filter((c) => c.legacy === '環').slice(0, 5);
  assert.equal(deckA.length, 5);
  assert.equal(deckB.length, 5);
  assert.equal(validateDeck(deckA).isValid, true);

  const ctx: OnlineContext = { pool: CARD_POOL, rng: ALWAYS_MISS };
  const apply = (s: ReturnType<typeof createInitialOnlineState>, a: Parameters<typeof onlineReducer>[1]) => {
    const r = onlineReducer(s, a, ctx);
    assert.equal(r.error, null);
    return r.state;
  };
  let s = createInitialOnlineState();
  s = apply(s, { type: 'SEAT', seat: 'A', name: 'a' });
  s = apply(s, { type: 'SEAT', seat: 'B', name: 'b' });
  s = apply(s, { type: 'SUBMIT_DECK', seat: 'A', cardIds: deckA.map((c) => c.id) });
  s = apply(s, { type: 'SUBMIT_DECK', seat: 'B', cardIds: deckB.map((c) => c.id) });
  s = apply(s, { type: 'PICK', seat: 'A', instanceId: `A:${sunny.id}` });
  s = apply(s, { type: 'PICK', seat: 'B', instanceId: `B:${deckB[0].id}` });
  assert.equal(s.phase, 'reveal');

  const vA = viewFor(s, 'A').lastRound!.result;
  const vB = viewFor(s, 'B').lastRound!.result;
  assert.equal(vA.gamble?.self?.success, false);
  assert.deepEqual(vA.gamble?.self, vB.gamble?.enemy, '両者に同じトス結果が配られる');
  assert.equal(vA.winner, 'enemy', 'Aはギャンブル失敗で負け');
  assert.equal(vB.winner, 'self');
  assert.equal(viewFor(s, 'spectator').lastRound!.result.gamble?.self?.hits, 0);

  // 試合ログ：ギャンブルの成否を記録する
  const finished = { ...s, phase: 'finished' as const, endReason: 'normal' as const, winner: 'B' as const };
  const log = buildMatchLog(finished, 0)!;
  assert.equal(log.rounds[0].g, 'A-');
});

test('オンライン：REAPER入りのデッキも提出できる（Rebel1枚・邪のRebelは2枚分）が、Rebelの重ね持ちは拒否される', () => {
  const ctx: OnlineContext = { pool: CARD_POOL, rng: ALWAYS_HIT };
  const plain = CARD_POOL.filter((c) => !isRebel(c) && c.legacy !== '聖' && c.legacy !== '邪' && c.monsterPride <= 3);
  const reaper = byId(REAPER_CARD_ID);
  const sunny = byId('C000532');
  const seated = (() => {
    let s = createInitialOnlineState();
    s = onlineReducer(s, { type: 'SEAT', seat: 'A', name: 'a' }, ctx).state;
    return onlineReducer(s, { type: 'SEAT', seat: 'B', name: 'b' }, ctx).state;
  })();
  const ok = onlineReducer(seated, { type: 'SUBMIT_DECK', seat: 'A', cardIds: [reaper, ...plain.slice(0, 4)].map((c) => c.id) }, ctx);
  assert.equal(ok.error, null);
  const bad = onlineReducer(seated, { type: 'SUBMIT_DECK', seat: 'A', cardIds: [reaper, sunny, ...plain.slice(0, 3)].map((c) => c.id) }, ctx);
  assert.equal(bad.error?.code, 'invalid-deck');
});

// ---------------------------------------------------------------------------
// NPCの初手：Lv3・Lv4はMP4のカードも初手の候補になる
// ---------------------------------------------------------------------------
test('NPCの初手：Lv3・Lv4は、MP4のカードも初手に出すことがある（Lv2は常に完全ランダム）', () => {
  const mkHand = (mps: number[]) => mps.map((mp, i) => toDeckCard(mk(`e${i}-${mp}`, mp, '環')));
  const firstEnemyMp = (level: 'Lv2' | 'Lv3' | 'Lv4', seed: number): number =>
    withSeededMath(seed, () => {
      let st = matchReducer(createInitialMatchState(), {
        type: 'INIT',
        selfHand: mkHand([2, 2, 3, 3, 3]),
        enemyHand: mkHand([4, 5, 1, 3, 2]),
        npc: { name: 'x', level, personality: 'random' },
      });
      st = matchReducer(st, { type: 'SELECT_SELF_CARD', instanceId: st.selfRemaining[0].instanceId });
      return st.pendingEnemyCard!.monsterPride;
    });
  for (const level of ['Lv3', 'Lv4'] as const) {
    const seen = new Set<number>();
    for (let seed = 1; seed <= 300; seed++) seen.add(firstEnemyMp(level, seed));
    assert.ok(seen.has(4), `${level}: MP4が初手に出る`);
    assert.ok(seen.has(5) || seen.has(1), `${level}: これまでの候補（MP5・MP1）も出る`);
    assert.equal(seen.has(3), false, `${level}: 候補外のMP3は初手に出ない`);
    assert.equal(seen.has(2), false, `${level}: 候補外のMP2は初手に出ない`);
  }
  const lv2 = new Set<number>();
  for (let seed = 1; seed <= 300; seed++) lv2.add(firstEnemyMp('Lv2', seed));
  assert.ok(lv2.has(3) && lv2.has(2), 'Lv2は従来どおり全カードから');
});

test('NPCのデッキ：Lv3・Lv4は、MP2・MP3よりもMP4のカードを採用しやすい（デッキルールは常に満たす）', () => {
  withSeededMath(77, () => {
    for (const level of ['Lv3', 'Lv4'] as const) {
      const count: Record<number, number> = {};
      const N = 1500;
      for (let i = 0; i < N; i++) {
        const deck = generateLevelTunedNpcDeck(CARD_POOL, level) ?? [];
        assert.equal(validateDeck(deck).isValid, true, level);
        for (const c of deck) count[c.monsterPride] = (count[c.monsterPride] ?? 0) + 1;
      }
      assert.ok(count[4] > count[3] * 1.3, `${level}: MP4(${count[4]}) は MP3(${count[3]}) より多い`);
      assert.ok(count[4] > count[2] * 1.3, `${level}: MP4(${count[4]}) は MP2(${count[2]}) より多い`);
    }
  });
});

test('NPCのデッキ：Lv3・Lv4・死神は、同じLegacy・同じMPの中でPP合計が最大のカードだけを採用する', () => {
  const ppSum = (c: CardMaster) => c.potentialPoints.reduce((s, p) => s + p.value, 0);
  const kind = (c: CardMaster) => (c.hasVoid ? 'void' : isGamble(c) ? 'gamble' : 'plain');
  const bestOf = (pool: CardMaster[]) => {
    const m = new Map<string, number>();
    for (const c of pool) m.set(`${c.legacy}|${c.monsterPride}|${kind(c)}`, Math.max(m.get(`${c.legacy}|${c.monsterPride}|${kind(c)}`) ?? -1, ppSum(c)));
    return (c: CardMaster) => ppSum(c) === m.get(`${c.legacy}|${c.monsterPride}|${kind(c)}`);
  };
  withSeededMath(88, () => {
    for (const level of ['Lv3', 'Lv4'] as const) {
      // 最大PPの比較は、レアリティの制限（Lv3：R〜SR／Lv4：SR以上）で絞ったカードの中で行う
      const allowed = getPoolForNpcLevel(CARD_POOL, level).filter((c) => (level === 'Lv3' ? rarityAtLeast(c, 'R') && !rarityAtLeast(c, 'UR') : rarityAtLeast(c, 'SR')));
      const isBest = bestOf(allowed);
      for (let i = 0; i < 150; i++) {
        const deck = generateLevelTunedNpcDeck(CARD_POOL, level) ?? [];
        for (const c of deck) assert.ok(isBest(c), `${level}: ${c.name}(${c.legacy}・MP${c.monsterPride}・PP${ppSum(c)}) は同条件で最大のPPではない`);
      }
    }
    const isBestReaper = bestOf(CARD_POOL.filter((c) => !isGamble(c) && rarityAtLeast(c, 'SR')));
    for (let i = 0; i < 150; i++) {
      for (const c of generateReaperDeck(CARD_POOL)) {
        if (c.id === REAPER_CARD_ID) continue;
        assert.ok(isBestReaper(c), `死神: ${c.name} は同条件で最大のPPではない`);
      }
    }
  });
});

test('死神のデッキ：REAPERとは別に、聖か邪でMP6・5・4のカードが必ず1枚入る', () => {
  withSeededMath(99, () => {
    for (let i = 0; i < 200; i++) {
      const deck = generateReaperDeck(CARD_POOL);
      const extra = deck.filter((c) => c.id !== REAPER_CARD_ID && (c.legacy === '聖' || c.legacy === '邪') && [4, 5, 6].includes(c.monsterPride));
      assert.equal(extra.length >= 1, true, deck.map((c) => c.name).join(','));
      assert.ok(deck.some((c) => c.monsterPride === 5 || c.monsterPride === 6));
      assert.ok(deck.some((c) => c.monsterPride === 1));
      assert.equal(validateDeck(deck).isValid, true);
    }
  });
});

test('死神のデッキ：聖か邪のMP4〜6の枠には、聖MP4・聖MP5・邪MP4・邪MP5・邪MP6の全てが採用されうる', () => {
  const seen = new Set<string>();
  withSeededMath(123, () => {
    for (let i = 0; i < 600; i++) {
      for (const c of generateReaperDeck(CARD_POOL)) {
        if (c.id !== REAPER_CARD_ID && (c.legacy === '聖' || c.legacy === '邪') && [4, 5, 6].includes(c.monsterPride)) seen.add(`${c.legacy}${c.monsterPride}`);
      }
    }
  });
  assert.deepEqual([...seen].sort(), ['聖4', '聖5', '邪4', '邪5', '邪6']);
});

test('死神のデッキ：REAPERなしの場合も、MP合計15・デッキルール・聖/邪MP4〜6を1枚満たす。既定ではおよそ半々でREAPERが入る', () => {
  for (let i = 0; i < 100; i++) {
    const deck = generateReaperDeck(CARD_POOL, { withReaper: false });
    assert.equal(deck.length, 5);
    assert.equal(deck.some((c) => c.id === REAPER_CARD_ID), false);
    assert.equal(deck.reduce((s, c) => s + c.monsterPride, 0), 15);
    assert.equal(validateDeck(deck).isValid, true);
    assert.equal(restrictedTotal(deck), 3, '制限枠を使い切る');
    assert.ok(deck.some((c) => (c.legacy === '聖' || c.legacy === '邪') && [4, 5, 6].includes(c.monsterPride)));
  }
  let withReaper = 0;
  const N = 600;
  for (let i = 0; i < N; i++) if (generateReaperDeck(CARD_POOL).some((c) => c.id === REAPER_CARD_ID)) withReaper++;
  assert.ok(withReaper > N * 0.42 && withReaper < N * 0.58, `REAPER採用率 ${withReaper / N}`);
});

test('死神のデッキに「聖 MP2」のカードは入らない', () => {
  for (let i = 0; i < 300; i++) {
    for (const c of generateReaperDeck(CARD_POOL)) assert.equal(c.legacy === '聖' && c.monsterPride === 2, false, c.name);
  }
});

test('Lv3・Lv4のデッキにも「聖 MP2」のカードは入らない（Lv1・Lv2は対象外）', () => {
  for (const level of ['Lv3', 'Lv4'] as const) {
    for (let i = 0; i < 300; i++) {
      for (const c of generateLevelTunedNpcDeck(CARD_POOL, level) ?? []) assert.equal(c.legacy === '聖' && c.monsterPride === 2, false, `${level}: ${c.name}`);
    }
  }
});

test('レアリティ制限：Lv3はR〜SR（UR以上は使わない）、Lv4と死神（REAPER以外）はSR以上のカードだけでデッキを作る', () => {
  for (let i = 0; i < 200; i++) {
    for (const c of generateLevelTunedNpcDeck(CARD_POOL, 'Lv3') ?? []) {
      assert.ok(rarityAtLeast(c, 'R'), `Lv3: ${c.name} ${c.battleStreetRarity}`);
      assert.equal(rarityAtLeast(c, 'UR'), false, `Lv3はUR以上を使わない: ${c.name} ${c.battleStreetRarity}`);
    }
    for (const c of generateLevelTunedNpcDeck(CARD_POOL, 'Lv4') ?? []) assert.ok(rarityAtLeast(c, 'SR'), `Lv4: ${c.name} ${c.battleStreetRarity}`);
    for (const c of generateReaperDeck(CARD_POOL)) if (c.id !== REAPER_CARD_ID) assert.ok(rarityAtLeast(c, 'SR'), `死神: ${c.name} ${c.battleStreetRarity}`);
  }
});
