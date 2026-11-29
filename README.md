# PPHunt

[![PPHunt](https://pphunt.rakas.cc/og.png)](https://pphunt.rakas.cc/)

PPHunt は、ScoreSaber で PP を稼ぎたい人向けのおすすめ譜面ツールです。プレイヤー名を検索すると、その人のスコア履歴をもとに、次に伸びそうなランク譜面を表示します。

サイト: https://pphunt.rakas.cc/
ガイド: [ScoreSaberでPPを稼ぐには？仕組みと効率的な上げ方ガイド](https://pphunt.rakas.cc/guide/)

## できること

- アカウント登録はいりません。プレイヤー名の検索だけで使えます。
- おすすめには2種類あります。プレイ済みの譜面は「精度をあとどれくらい上げれば何PP伸びるか」、未プレイの譜面は「取れそうなPP」で並びます。
- 並び順は、93人のプレイヤーのデータでバックテストして決めました。以前の並び順より良い結果が出た方法を採用しています。
- 予測+ΔPP、stars、予測精度で並び替えができます。stars の範囲で絞ることもできます。同じ曲の別難易度は1つにまとめて表示されます。
- 結果は .bplist で書き出せます。PlaylistManager などの MOD で取り込めば、ゲーム内ですぐプレイできます。

ScoreSaber 専用です。BeatLeader には対応していません。

## 使い方

1. [PPHunt](https://pphunt.rakas.cc/) で ScoreSaber のプレイヤー名を検索する
2. 分析が終わると、おすすめ譜面が伸びやすい順に表示される
3. 必要なら並び替えや絞り込みをして、.bplist で書き出す

PP の計算方法（重み付け `0.965^(順位-1)` や精度カーブ）は[ガイドページ](https://pphunt.rakas.cc/guide/)に書いています。

## 技術構成

- React + TypeScript + Vite。UI は Material UI です
- Cloudflare Pages にデプロイしています（Direct Upload 方式）
- ScoreSaber と BeatSaver の API は、Pages Functions の `/api/scoresaber/*` と `/api/beatsaver/*` を挟んで呼んでいます
- Cloudflare のリソースは Terraform で管理しています
- ビルドと Playwright の E2E テストは Jenkins で回していて、通ったものだけが `main` から本番に上がります

開発環境の構築やデプロイ手順は [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) を参照してください。

## ドキュメント

- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md): 開発環境、Terraform、デプロイ手順（旧 README）
- [docs/ASCII_DESIGN.md](docs/ASCII_DESIGN.md): 背景の ASCII アートの設計メモ
