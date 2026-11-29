# PPHunt

[![PPHunt](https://pphunt.rakas.cc/og.png)](https://pphunt.rakas.cc/)

**PPHunt** は、ScoreSaber のプレイヤーデータを分析し、今の実力で PP（パフォーマンスポイント）を稼ぎやすいおすすめのランク譜面を提案する、無料の Beat Saber 向けツールです。

▶ **使う:** https://pphunt.rakas.cc/
▶ **ガイド:** [ScoreSaberでPPを稼ぐには？仕組みと効率的な上げ方ガイド](https://pphunt.rakas.cc/guide/)

## 特徴

- **ログイン不要・無料** — ScoreSaber のプレイヤー名を検索するだけですぐに分析が始まります
- **2つの観点でおすすめ** — 「すでにプレイした譜面のスコア更新でどれだけ PP が伸びるか」と「未プレイ譜面でどれだけ PP を獲得できそうか」を見積もって提案します
- **検証済みの並び順** — おすすめの並び順は、93 人のプレイヤーを対象にしたバックテストで、従来の並び順より良い結果が得られることを確認した方法を使っています
- **絞り込みと並び替え** — 予測 +ΔPP / stars / 予測精度での並び替え、stars 範囲での絞り込み、同じ曲の難易度まとめ表示に対応しています
- **.bplist 書き出し** — おすすめ結果はプレイリストファイル（.bplist 形式）で書き出せるので、PlaylistManager などの MOD でゲーム内に取り込んでそのまま順番にプレイできます

※ PPHunt は ScoreSaber 専用です。BeatLeader の PP や譜面には対応していません。

## 使い方

1. [PPHunt](https://pphunt.rakas.cc/) で ScoreSaber のプレイヤー名を検索する
2. 分析が終わると、PP が伸びやすい順におすすめ譜面が表示される
3. 必要に応じて並び替え・絞り込みをして、.bplist で書き出す

PP が決まる仕組み（重み付け `0.965^(順位-1)` や精度カーブ）から知りたい場合は、[ガイドページ](https://pphunt.rakas.cc/guide/) で解説しています。

## 技術構成

- フロントエンド: React + TypeScript + Vite（Material UI）
- 配信: Cloudflare Pages（Direct Upload）
- API: ScoreSaber / BeatSaver の API はブラウザから直接呼ばず、Pages Functions の `/api/scoresaber/*`・`/api/beatsaver/*` 経由でアクセス
- インフラ: Terraform で Cloudflare Pages プロジェクトと DNS を管理
- CI/CD: Jenkins でビルド・テスト（Playwright E2E）成功後に `main` を本番デプロイ

開発環境の構築、Terraform、Google Analytics、E2E テストなどの詳細は [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) を参照してください。

## ドキュメント

- [開発ドキュメント](docs/DEVELOPMENT.md) — 旧 README。開発環境・Terraform・デプロイ手順
- [ASCII デザイン](docs/ASCII_DESIGN.md) — 背景の ASCII アートまわりの設計メモ
