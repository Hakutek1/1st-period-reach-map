# QAレポート保存場所

大学データ（`data/universities.json`）の地域別QA・キャンパス名調査・修正確認の成果物を保存しています。

## ディレクトリ構成

- `index.json`: 各レポートの件数・action集計・現在のデータ反映状況のサマリー
- `audit/<region>.json`: 8地域の初回QA監査レポート
- `campus-names/campus-names-<region>.json`: 8地域のキャンパス実名・メインキャンパス調査
- `fixes/qa-fixes-<region>.json`: 8地域のQA残課題修正レポート（公式サイト確認済み）
- `research/research-*.json`: 未収録3大学（青森公立大学・茨城県立医療大学・SBI大学院大学）の公式調査

## fixes の action 種別

- `add`: 未収録大学・欠落キャンパスの追加
- `rename`: 大学名・キャンパス名・属性の修正
- `main`: メインキャンパス（`isMain`）の確定
- `drop`: 旧キャンパス・学内施設・重複レコードの除外
- `name_en`: 公式英語名の補完・修正
- `keep`: 公式確認のうえ現状維持
- `needsReview`: 公式情報が曖昧・座標未確認などのため保留

## 現在の反映先

- `data/university-overrides.json`: 大学・キャンパスの追加、大学属性（name_en / prefecture 等）
- `data/university-name-overrides.json`: 大学名の変更（例: 桐生大学→ぐんま未来大学）
- `data/campus-name-overrides.json`: キャンパス名・メイン判定・大学name_en
- `data/campus-drop-overrides.json`: 除外するキャンパス（大学+OSM id等で照合）
- `scripts/qa-report.json`: `npm run qa:universities` が出力する最新の機械チェック結果

## 更新手順

1. 地域別QA・修正調査のJSONを `audit/` / `campus-names/` / `fixes/` に追加・更新する
2. 確認済み修正を上記 override JSON に反映する
3. `cd map-site && node scripts/merge-universities.mjs && node scripts/qa-universities.mjs` を実行する
4. `index.json` の集計・データ件数を更新する

## 最新の集計（index.json より）

- 修正レポート: 8地域 / fixes 299件 / needsReview 135件
- action内訳: add 88、drop 61、rename 23、keep 33、name_en 81、main 13
- データ: 1,022大学 / 1,479キャンパス（`campusDropped` 57、大学名変更 3）
