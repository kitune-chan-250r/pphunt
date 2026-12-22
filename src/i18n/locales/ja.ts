const ja = {
  language: {
    selector: "表示言語",
    japanese: "日本語",
    english: "English",
  },
  theme: {
    switchToLight: "ライトモードに切り替え",
    switchToDark: "ダークモードに切り替え",
    selector: "カラーテーマを切り替え",
  },
  page: {
    title: "PPHunt | ScoreSaber PP稼ぎ向けおすすめ譜面ツール（Beat Saber）",
    guide: "PPガイド：ScoreSaberのPPの仕組みと効率的な上げ方",
    examples: "順位帯別の分析事例",
    replayAnalysis: "PPHunt Replay Analysis",
  },
  replay: {
    title: "PPHunt Replay Analysis",
    description:
      "2人のプレイヤーのリプレイからセイバーの振り方を比較するページです。現在開発中です。",
    backToTop: "トップページへ戻る",
  },
  notFound: {
    title: "ページが見つかりません",
    backToTop: "トップページへ戻る",
  },
  search: {
    placeholder: "検索するプレイヤー名を入力",
    label: "検索するプレイヤー名",
    clear: "検索欄をクリア",
    searching: "検索中…",
    minLength: "3文字以上で検索",
    noResults: "該当するプレイヤーがありません",
    failed: "プレイヤーの検索に失敗しました。再度お試しください。",
    star: "お気に入りに追加",
    unstar: "お気に入りから解除",
  },
  country: {
    unknown: "不明",
    flag: "国旗: {{country}}",
  },
  ascii: {
    searching: "検索中",
    analyzing: "分析中",
    progress: "進捗 {{percent}}%",
  },
  analysis: {
    players: "プレイヤースコア取得中 {{completed}}/{{total}}",
    maps: "譜面のプレイ状況を確認中 {{checked}}/{{total}}",
    preparing: "準備中",
    complete: "分析完了",
    status: "分析状況",
    ariaLabel: "譜面のおすすめ",
    playerFetchFailed:
      "ScoreSaberからプレイヤー情報を取得できませんでした。時間をおいて再度お試しください。",
  },
  profile: {
    ariaLabel: "{{name}} のプレイヤープロフィール",
    openProfile: "{{name}} の ScoreSaber プロフィールを新しいタブで開く",
    globalRank: "グローバル順位",
    countryRank: "{{country}}順位",
    country: "国",
    averageAccuracy: "平均精度",
    totalPp: "合計PP",
    strongStyles: "得意傾向",
  },
  recommendations: {
    sortRecommended: "推薦順",
    sortDeltaPp: "予測+ΔPP順",
    sortStars: "stars順",
    sortAccuracy: "予測精度順",
    radar: "レーダー",
    loading: "スコアを集めながら候補を解析しています…",
    noImprovements:
      "周辺プレイヤーより高いスコアの譜面は見つかりませんでした。",
    noUnplayed: "条件に合う未プレイ譜面は見つかりませんでした。",
    starting: "分析を開始しています…",
    improveCandidates: "スコア更新候補",
    unplayedCandidates: "未プレイ・PP候補",
    strongTab: "得意な系統の譜面",
    noStrongResults: "得意な系統に合う候補は見つかりませんでした。",
    categoryLabel: "系統",
    categoryAll: "すべて",
    categorySpeed: "スピード",
    categoryTech: "テック",
    categoryAccuracy: "精度",
    categoryBalanced: "バランス",
    categoryAnalyzing: "系統を解析中…（{{loaded}} / {{total}}）",
    categoryUnavailableFetchFailed:
      "系統データを取得できなかったため、得意な系統の表示は利用できません。時間をおいて再度お試しください。",
    categoryUnavailableLowCoverage:
      "系統データが取得できた譜面が少なかったため、得意な系統を判定できませんでした。",
    categoryUnavailableInsufficientSamples:
      "プレイ済み譜面のサンプルが不足しているため、得意な系統を判定できませんでした。",
    categoryUnavailableNoStrongAxis:
      "突出して得意な系統は見つかりませんでした。",
    playlistDescription:
      "PPHuntで生成したプレイリスト（{{tabLabel}} / {{count}}譜面）",
    specifyPlayer: "プレイヤーIDを指定すると分析を開始します。",
    failedPlayers:
      "{{count}}人分のスコアを取得できませんでした。取得できたデータで分析を続けています。",
    failedMaps: "{{count}}譜面のプレイ状況を確認できませんでした。",
    missingPlusOnePp:
      "ScoreSaberから plusOnePP が提供されていないため、未プレイ譜面のPP条件を判定できません。スコア更新候補は引き続き表示します。",
    tabsLabel: "譜面のおすすめ分類",
    filtersLabel: "表示の絞り込みと並び替え",
    sortLabel: "並び順",
    groupSongs: "同じ曲をまとめる",
    reset: "リセット",
    count: "{{count}}件",
    countShown: "{{total}}件中 {{shown}}件を表示",
    collapseDifficulties: "同じ曲の他の難易度を閉じる",
    otherDifficulties: "同じ曲の他の難易度 ({{count}}件)",
    noFilteredResults:
      "条件に合う候補がありません。フィルターを緩めてください。",
    resetFilters: "フィルターをリセット",
    apiUsage:
      "分析に使用したAPI呼び出し: 約{{count}}回（周辺{{players}}人のスコアを集計）",
  },
  map: {
    unplayed: "未プレイ",
    improvement: "更新候補",
    mapper: "マップ: {{name}}",
    nearbyPlayers: "周辺 {{count}}人がプレイ",
    recentPlayers: "直近90日に {{count}}人",
    aboveCurve: "格上",
    badgeTrending: "今伸びてる",
    badgeStaple: "定番",
    badgeInReach: "射程内",
    badgeBigGain: "伸びしろ大",
    badgeAlmostThere: "あと少し",
    badgeStrongSpeed: "得意なスピード譜面",
    badgeStrongTech: "得意なテック譜面",
    badgeStrongAccuracy: "得意な精度譜面",
    categorySpeedMap: "スピード譜面",
    categoryTechMap: "テック譜面",
    categoryAccuracyMap: "精度譜面",
    categoryBalancedMap: "バランス譜面",
    badgeCategoryReason:
      "系統の内訳（BeatLeader解析）: スピード {{speed}}% / テック {{tech}}% / 精度 {{accuracy}}%",
    badgeCategorySpeedOnly:
      "系統: スピード寄り {{value}}%（BeatSaverのNPS基準）",
    badgeReason:
      "根拠は周辺 {{total}}人の実スコアです（直近90日に {{recent}}人が更新）",
    targetMedian: "目標精度 {{accuracy}}%（周辺の中央値）: +{{value}} PP",
    targetStretch: "目標精度 {{accuracy}}%（ストレッチ）: +{{value}} PP",
    targetBest: "目標精度 {{accuracy}}%（周辺の最高）: +{{value}} PP",
    competitorBestDetail:
      "競合者最高: {{name}}（#{{rank}} / 精度 {{accuracy}}%）",
    referencePp: "参考 PP",
    bestNearby: "周辺最高: {{score}}",
    myScore: "自分: {{score}}",
    predictedBestDelta: "予測 +ΔPP（周辺最高ベース）: {{value}} PP",
    predictedMedianDelta: "予測 +ΔPP（中央値ベース）: {{value}} PP",
    predictedAccuracy: "予測精度（目安）: {{value}}%",
  },
  playlist: {
    lookup: "BeatSaverを照会中 {{resolved}}/{{total}}",
    preparing: "プレイリストを作成中",
    download: "表示中の候補をBeat Saberプレイリストとしてダウンロード",
    preparingShort: "準備中",
    saving: "保存中",
    savingAria: "プレイリストを保存中",
    saved: "出力済み",
    export: "書き出す",
    noSongs: "プレイリストに出力できる譜面がありません。",
    saveFailed: "プレイリストの保存に失敗しました。",
    partialFailure:
      "{{count}}曲を出力しました。{{failed}}曲はBeatSaver Keyを解決できなかったため、所持している譜面のみ再生できます。",
  },
} as const;

type Widen<T> = T extends string ? string : { [K in keyof T]: Widen<T[K]> };
export type TranslationResource = Widen<typeof ja>;

export default ja;
