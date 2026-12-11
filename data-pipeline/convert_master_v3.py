"""
TMC カードプール変換スクリプト（v3）
=====================================
TMC Database の「10_CardMaster」CSV から、アプリ用の src/data/cardPool.json を作る。

v2 からの変更点
  - Verified が TRUE の行だけを使う（未確認カードはゲームに入れない）
  - GambleCoin 列を読み、gambleCoin（0 = ギャンブルなし／2・3 = コインの数）を出力
  - 「同じカード」とみなす条件に GambleCoin を追加
    （SUNNY SCOTCH の通常版と Another Edition のギャンブル版を別カードとして残すため）
  - 再録で同じカードが複数行ある場合、前回の cardPool.json に載っていた ID を優先して残す
    （所持カード・保存デッキの ID がずれないようにする）。統合されて消える旧IDは
    cardIdAliases.json に「旧ID → 新ID」で書き出す
  - xlsx の出力はやめた（アプリが使うのは JSON のみ）

使い方
  python3 data-pipeline/convert_master_v3.py <CardMaster.csv> [前回のcardPool.json]
  例: python3 data-pipeline/convert_master_v3.py "TMC Database - 10_CardMaster.csv" src/data/cardPool.json
"""

import json
import sys
import pandas as pd

if len(sys.argv) < 2:
    sys.exit(__doc__)

SRC_CSV = sys.argv[1]
PREV_JSON = sys.argv[2] if len(sys.argv) > 2 else 'src/data/cardPool.json'
OUT_JSON = 'src/data/cardPool.json'
OUT_ALIASES = 'src/data/cardIdAliases.json'

df = pd.read_csv(SRC_CSV, header=1)
df = df.drop(df.columns[0], axis=1)

# 説明行・空行を除く
real = df[df['REGACY'].notna() & (df['REGACY'] != 'REGACY（愛・制・環・聖・邪）')].copy()
real = real[real['MonsterName'].notna()]

# 確認済み（Verified = TRUE）の行だけを使う
verified = real['Verified'].astype(str).str.upper() == 'TRUE'
print(f"全{len(real)}行 → 確認済み{int(verified.sum())}行（未確認 {int((~verified).sum())}行を除外: {list(real[~verified]['CardID'])}）")
real = real[verified].copy()

PP_COLS = ['PP1_Regacy', 'PP1_Value', 'PP2_Regacy', 'PP2_Value', 'PP3_Regacy', 'PP3_Value']
for c in PP_COLS:
    real[c] = real[c].fillna('')
real['GambleCoin'] = pd.to_numeric(real['GambleCoin'], errors='coerce').fillna(0).astype(int)

rarity_rank = {'N': 0, 'R': 1, 'SR': 2, 'UR': 3}
real['rarity_rank'] = real['Rarity'].map(rarity_rank).fillna(0)
real = real.sort_values(['rarity_rank', 'CardID'], kind='stable')

KEY = ['MonsterName', 'REGACY', 'MonsterPride'] + PP_COLS + ['Void', 'GambleCoin']

prev_ids = set()
try:
    with open(PREV_JSON, encoding='utf-8') as f:
        prev_ids = {c['id'] for c in json.load(f)}
except Exception:
    print('前回のcardPool.jsonが読めないため、ID優先の引き継ぎは行いません')

rarity_to_level = {'N': 'Lv1', 'R': 'Lv2', 'SR': 'Lv3', 'UR': 'Lv4'}


def to_num(v):
    if v is None or v == '':
        return 0
    try:
        return float(v)
    except Exception:
        return 0


cards = []
aliases = {}
for _, g in real.groupby(KEY, dropna=False, sort=False):
    ids = list(g['CardID'])
    keep = next((i for i in ids if i in prev_ids), ids[0])
    first = g.iloc[0]
    for i in ids:
        if i != keep and i in prev_ids:
            aliases[i] = keep

    def slot(n):
        legacy = first[f'PP{n}_Regacy']
        return {'legacy': legacy if legacy else '未使用', 'value': to_num(first[f'PP{n}_Value'])}

    cards.append({
        'id': keep,
        'name': first['MonsterName'],
        'legacy': first['REGACY'],
        'monsterPride': int(to_num(first['MonsterPride'])),
        'potentialPoints': [slot(1), slot(2), slot(3)],
        'hasVoid': str(first['Void']).strip().upper() == 'TRUE',
        'gambleCoin': int(first['GambleCoin']),
        'rarity': first['Rarity'] if pd.notna(first['Rarity']) else 'N',
        'suggestedNpcLevel': rarity_to_level.get(first['Rarity'], 'Lv1'),
        'battleStreetRarity': first['tmc-battle-gameRarity'],
    })

cards.sort(key=lambda c: (c['name'], c['id']))

with open(OUT_JSON, 'w', encoding='utf-8') as f:
    json.dump(cards, f, ensure_ascii=False, indent=2)
    f.write('\n')
with open(OUT_ALIASES, 'w', encoding='utf-8') as f:
    json.dump(aliases, f, ensure_ascii=False, indent=2, sort_keys=True)
    f.write('\n')

print(f'カード数: {len(cards)}（ギャンブル {sum(1 for c in cards if c["gambleCoin"])}枚）→ {OUT_JSON}')
print(f'旧ID→新IDの引き継ぎ: {aliases}')
from collections import Counter
print('独自レアリティ:', dict(Counter(c['battleStreetRarity'] for c in cards)))
