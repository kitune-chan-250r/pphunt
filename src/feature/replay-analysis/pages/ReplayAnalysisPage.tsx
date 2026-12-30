import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Alert,
  Box,
  Button,
  Container,
  CssBaseline,
  LinearProgress,
  Stack,
  TextField,
  ThemeProvider,
  Typography,
  useMediaQuery,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import i18n, { getAppLanguage } from "../../../i18n";
import { AsciiBackdrop } from "../../../common/ascii/AsciiBackdrop";
import { SiteFooter } from "../../../common/layout/SiteFooter";
import { SiteHeader } from "../../../common/layout/SiteHeader";
import { AsciiPanel } from "../../../common/ascii/AsciiPanel";
import { createPPHuntThemeV2 } from "../../player-search/components/pphuntThemeV2";
import { difficultyLabel } from "../lib/replayApi";
import { PlayerPicker } from "../components/PlayerPicker";
import { LeaderboardCandidates } from "../components/LeaderboardCandidates";
import { ComparisonView } from "../components/ComparisonView";
import {
  useReplayAnalysis,
  type ScoreCheck,
} from "../hooks/useReplayAnalysis";

/**
 * PPHunt Replay Analysis ページ。
 * 状態・副作用・データ取得・URL 復元/同期・解析実行は
 * useReplayAnalysis が持ち、このページはテーマ・レイアウト・描画のみを担う。
 */
export const ReplayAnalysisPage = () => {
  const { t } = useTranslation();
  const language = getAppLanguage(i18n.resolvedLanguage);
  useEffect(() => {
    document.documentElement.lang = language;
    document.title = t("replay.title");
  }, [language, t]);

  const prefersDarkMode = useMediaQuery("(prefers-color-scheme: dark)");
  const [modeOverride, setModeOverride] = useState<"light" | "dark" | null>(
    null,
  );
  const themeMode = modeOverride ?? (prefersDarkMode ? "dark" : "light");
  const isDark = themeMode === "dark";
  const theme = useMemo(() => createPPHuntThemeV2(themeMode), [themeMode]);

  const {
    playerA,
    playerB,
    restoreErrorA,
    restoreErrorB,
    hashInput,
    hash,
    hashInvalid,
    hashResolving,
    hashResolveFailed,
    mapStatus,
    mapInfo,
    mode,
    difficulties,
    noSoloStandard,
    difficulty,
    playedDifficulties,
    difficultyCheckStatus,
    leaderboardEntries,
    leaderboardStatus,
    countries,
    scope,
    currentCheckA,
    currentCheckB,
    isSamePlayer,
    canStart,
    startHint,
    analyzing,
    analysisProgress,
    analysisError,
    visibleResult,
    resultRef,
    selectPlayerAManually,
    selectPlayerBManually,
    changeHashInputManually,
    selectDifficulty,
    changeScope,
    retryHashResolution,
    retryMap,
    retryLeaderboard,
    retryDifficultyCheck,
    retryScoreA,
    retryScoreB,
    runAnalysis,
  } = useReplayAnalysis();

  const scoreStatusText = (
    check: ScoreCheck,
    onRetry: () => void,
  ): ReactNode => {
    switch (check.status) {
      case "checking":
        return (
          <Typography variant="body2" color="text.secondary">
            {t("replay.score.checking")}
          </Typography>
        );
      case "ready":
        return (
          <Typography variant="body2" color="success.main">
            {t("replay.score.ready", {
              accuracy: check.info ? (check.info.accuracy * 100).toFixed(2) : "",
              rank: check.info?.rank ?? "",
            })}
          </Typography>
        );
      case "noScore":
        return (
          <Typography variant="body2" color="error">
            {t("replay.score.noScore")}
          </Typography>
        );
      case "noReplay":
        return (
          <Typography variant="body2" color="error">
            {t("replay.score.noReplay", {
              accuracy: check.info ? (check.info.accuracy * 100).toFixed(2) : "",
              rank: check.info?.rank ?? "",
            })}
          </Typography>
        );
      case "failed":
        return (
          <Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
            <Typography variant="body2" color="error">
              {t("replay.score.failed")}
            </Typography>
            <Button size="small" variant="outlined" onClick={onRetry}>
              {t("replay.form.retry")}
            </Button>
          </Stack>
        );
      default:
        return null;
    }
  };

  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <Box
        sx={{
          minHeight: "100svh",
          position: "relative",
          display: "flex",
          flexDirection: "column",
          color: "text.primary",
        }}
      >
        <AsciiBackdrop />
        <SiteHeader
          isDark={isDark}
          onToggleTheme={() => setModeOverride(isDark ? "light" : "dark")}
        />
        <Container
          component="main"
          maxWidth={false}
          sx={{
            position: "relative",
            zIndex: 1,
            flex: 1,
            width: "100%",
            maxWidth: 1720,
            mx: "auto",
            px: { xs: 2, sm: 3, lg: 4 },
            py: { xs: 2, lg: 2 },
          }}
        >
          {/* 見出しは1行に圧縮し、説明文は置かない（入力を1画面に収める） */}
          <Typography
            variant="h5"
            component="h1"
            sx={{
              fontWeight: 700,
              letterSpacing: "0.01em",
              fontSize: { xs: "1.25rem", md: "1.5rem" },
              lineHeight: 1.2,
              mb: 1.5,
            }}
          >
            {t("replay.title")}
          </Typography>

          {/*
            入力を1画面に収めるための2カラム配置（ワイド画面）:
            左列に ①A・②hash（難易度も同じセクション内）、
            右列に ③B を置き、hashセクションの下辺とBセクションの
            下辺を揃える。解析開始は両列の下に全幅で置き、
            入力完了時にスクロールなしで見えるようにする。
            DOM順は①〜開始のままで、配置だけ grid-area で変える
            （モバイルでは1カラムで同じ順に積む）。
          */}
          <Box
            sx={{
              display: "grid",
              gap: { xs: 2, lg: 2 },
              gridTemplateColumns: {
                xs: "minmax(0, 1fr)",
                lg: "minmax(0, 1fr) minmax(0, 1fr)",
              },
              gridTemplateAreas: {
                xs: '"a" "hash" "b" "start"',
                lg: '"a b" "hash b" "start start"',
              },
              gridTemplateRows: { lg: "auto 1fr auto" },
              alignItems: "stretch",
              mb: 2,
            }}
          >
            <AsciiPanel testId="input-a" sx={{ gridArea: "a", px: 2, py: 1.25 }}>
              <PlayerPicker
                heading={t("replay.form.playerAHeading")}
                placeholder={t("replay.form.playerAPlaceholder")}
                ariaLabel={t("replay.form.playerALabel")}
                player={playerA}
                onSelect={selectPlayerAManually}
                autoFocus
              />
              {restoreErrorA ? (
                <Alert severity="warning" sx={{ mt: 1 }}>
                  {t(
                    restoreErrorA === "fallback"
                      ? "replay.form.restoreFailedAFallback"
                      : "replay.form.restoreFailedA",
                  )}
                </Alert>
              ) : null}
              <Box data-testid="score-status-a" sx={{ mt: 0.5 }}>
                {scoreStatusText(currentCheckA, retryScoreA)}
              </Box>
            </AsciiPanel>

            <AsciiPanel testId="input-hash" sx={{ gridArea: "hash", px: 2, py: 1.25 }}>
              <Typography variant="subtitle2" component="h2" sx={{ mb: 0.5 }}>
                {t("replay.form.hashHeading")}
              </Typography>
              <TextField
                fullWidth
                size="small"
                value={hashInput}
                onChange={(event) =>
                  changeHashInputManually(event.target.value)
                }
                placeholder={t("replay.form.hashPlaceholder")}
                label={t("replay.form.hashLabel")}
                error={hashInvalid}
                helperText={
                  hashInvalid ? t("replay.form.hashInvalid") : undefined
                }
                slotProps={{
                  htmlInput: { "aria-label": t("replay.form.hashLabel") },
                }}
              />
              {hashResolving ? (
                <Typography
                  variant="body2"
                  color="text.secondary"
                  sx={{ mt: 1 }}
                >
                  {t("replay.form.hashResolving")}
                </Typography>
              ) : null}
              {hashResolveFailed ? (
                <Alert
                  severity="error"
                  sx={{ mt: 1.5 }}
                  action={
                    <Button
                      color="inherit"
                      size="small"
                      onClick={retryHashResolution}
                    >
                      {t("replay.form.retry")}
                    </Button>
                  }
                >
                  {t("replay.form.hashResolveFailed")}
                </Alert>
              ) : null}
              {mapStatus === "loading" ? (
                <Typography
                  variant="body2"
                  color="text.secondary"
                  sx={{ mt: 1 }}
                >
                  {t("replay.form.mapLoading")}
                </Typography>
              ) : null}
              {mapStatus === "notFound" ? (
                <Alert severity="warning" sx={{ mt: 1.5 }}>
                  {t("replay.form.mapNotFound")}
                </Alert>
              ) : null}
              {mapStatus === "failed" ? (
                <Alert
                  severity="error"
                  sx={{ mt: 1.5 }}
                  action={
                    <Button
                      color="inherit"
                      size="small"
                      onClick={retryMap}
                    >
                      {t("replay.form.retry")}
                    </Button>
                  }
                >
                  {t("replay.form.mapFailed")}
                </Alert>
              ) : null}
              {mapInfo && mapStatus === "ready" ? (
                <Stack
                  direction="row"
                  spacing={1.5}
                  sx={{ alignItems: "center", mt: 1 }}
                >
                  {mapInfo.coverURL ? (
                    <Box
                      component="img"
                      src={mapInfo.coverURL}
                      alt=""
                      sx={{
                        width: 40,
                        height: 40,
                        objectFit: "cover",
                        border: (muiTheme) =>
                          `1px solid ${muiTheme.palette.divider}`,
                      }}
                    />
                  ) : null}
                  <Box sx={{ minWidth: 0 }}>
                    <Typography variant="body2" sx={{ fontWeight: 700, lineHeight: 1.3 }}>
                      {mapInfo.songName || mapInfo.name}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {[mapInfo.songAuthorName, mapInfo.levelAuthorName]
                        .filter(Boolean)
                        .join(" / ")}
                      {mapInfo.bpm ? ` · BPM ${mapInfo.bpm}` : ""}
                    </Typography>
                  </Box>
                </Stack>
              ) : null}
              {mapStatus === "ready" ? (
                <Box
                  sx={{
                    mt: 1,
                    pt: 1,
                    borderTop: (muiTheme) =>
                      `1px solid ${muiTheme.palette.divider}`,
                  }}
                >
                  <Stack
                    direction="row"
                    spacing={1}
                    sx={{ alignItems: "center", flexWrap: "wrap", gap: 1 }}
                  >
                    <Typography variant="subtitle2" component="h3">
                      {t("replay.form.difficultyHeading")}
                    </Typography>
                    <Stack
                      direction="row"
                      spacing={0.75}
                      sx={{ flexWrap: "wrap", gap: 0.75 }}
                      role="group"
                      aria-label={t("replay.form.difficultyLabel")}
                    >
                      {difficulties.map((option) => {
                        // Aがプレイした難易度だけ選択可能。判定中は
                        // 未プレイ難易度を誤って選ばせないよう全て止める
                        const disabled =
                          difficultyCheckStatus === "checking" ||
                          (playedDifficulties !== null &&
                            !playedDifficulties.includes(option.difficulty));
                        return (
                          <Button
                            key={option.id}
                            size="small"
                            variant={
                              difficulty === option.difficulty
                                ? "contained"
                                : "outlined"
                            }
                            aria-pressed={difficulty === option.difficulty}
                            disabled={disabled}
                            onClick={() =>
                              selectDifficulty(option.difficulty)
                            }
                            sx={{ px: 1.25, py: 0.25, minWidth: 0 }}
                          >
                            {difficultyLabel(option.difficulty)}
                          </Button>
                        );
                      })}
                    </Stack>
                    {difficultyCheckStatus === "checking" ? (
                      <Typography variant="caption" color="text.secondary">
                        {t("replay.form.difficultyChecking")}
                      </Typography>
                    ) : null}
                  </Stack>
                  {noSoloStandard ? (
                    <Alert severity="warning" sx={{ mt: 1 }}>
                      {t("replay.form.noSoloStandard")}
                    </Alert>
                  ) : null}
                  {playedDifficulties !== null &&
                  playedDifficulties.length === 0 ? (
                    <Alert severity="info" sx={{ mt: 1 }}>
                      {t("replay.form.noPlayedDifficulty")}
                    </Alert>
                  ) : null}
                  {difficultyCheckStatus === "failed" ? (
                    <Stack
                      direction="row"
                      spacing={1}
                      sx={{ alignItems: "center", mt: 0.5 }}
                    >
                      <Typography variant="caption" color="error">
                        {t("replay.form.difficultyCheckFailed")}
                      </Typography>
                      <Button
                        size="small"
                        variant="text"
                        onClick={retryDifficultyCheck}
                        sx={{ px: 0.5, py: 0, minWidth: 0 }}
                      >
                        {t("replay.form.retry")}
                      </Button>
                    </Stack>
                  ) : null}
                </Box>
              ) : null}
            </AsciiPanel>

            <AsciiPanel testId="input-b" sx={{ gridArea: "b", px: 2, py: 1.25 }}>
              <PlayerPicker
                heading={t("replay.form.playerBHeading")}
                placeholder={t("replay.form.playerBPlaceholder")}
                ariaLabel={t("replay.form.playerBLabel")}
                player={playerB}
                onSelect={selectPlayerBManually}
              />
              {restoreErrorB ? (
                <Alert severity="warning" sx={{ mt: 1 }}>
                  {t("replay.form.restoreFailedB")}
                </Alert>
              ) : null}
              {isSamePlayer ? (
                <Alert severity="warning" sx={{ mt: 1 }}>
                  {t("replay.form.samePlayer")}
                </Alert>
              ) : null}
              <Box data-testid="score-status-b" sx={{ mt: 0.5, mb: 1 }}>
                {scoreStatusText(currentCheckB, retryScoreB)}
              </Box>
              {hash && mode && difficulty !== null ? (
                <LeaderboardCandidates
                  entries={leaderboardEntries}
                  isLoading={leaderboardStatus === "loading"}
                  hasError={leaderboardStatus === "failed"}
                  countries={countries}
                  scope={scope}
                  onScopeChange={changeScope}
                  selectedPlayerId={playerB?.id ?? null}
                  onSelect={(entry) =>
                    selectPlayerBManually(entry.player)
                  }
                  playerAId={playerA?.id ?? null}
                  onRetry={retryLeaderboard}
                />
              ) : null}
            </AsciiPanel>

            <AsciiPanel testId="input-start" sx={{ gridArea: "start", px: 2, py: 1.25 }}>
              <Stack
                direction={{ xs: "column", sm: "row" }}
                spacing={1.5}
                sx={{ alignItems: { sm: "center" } }}
              >
                <Button
                  variant="contained"
                  size="large"
                  disabled={!canStart}
                  onClick={() => void runAnalysis()}
                  sx={{ flex: 1, py: 1 }}
                >
                  {analyzing
                    ? t("replay.form.analyzing")
                    : t("replay.form.start")}
                </Button>
                {startHint && !analyzing ? (
                  <Typography variant="body2" color="text.secondary">
                    {startHint}
                  </Typography>
                ) : null}
              </Stack>
              {analyzing ? (
                <Box sx={{ mt: 1.5 }}>
                  <LinearProgress />
                  <Typography
                    variant="body2"
                    color="text.secondary"
                    sx={{ mt: 1 }}
                  >
                    {analysisProgress}
                  </Typography>
                </Box>
              ) : null}
              {analysisError ? (
                <Alert severity="error" sx={{ mt: 1.5 }}>
                  {analysisError}
                </Alert>
              ) : null}
            </AsciiPanel>
          </Box>

          {visibleResult ? (
            <Box ref={resultRef}>
              <AsciiPanel sx={{ mb: 3 }}>
                <ComparisonView
                  key={`${visibleResult.key}|${visibleResult.hash}`}
                  hash={visibleResult.hash}
                  replayA={visibleResult.replayA}
                  replayB={visibleResult.replayB}
                  playerA={visibleResult.playerA}
                  playerB={visibleResult.playerB}
                  scoreA={visibleResult.scoreA}
                  scoreB={visibleResult.scoreB}
                />
              </AsciiPanel>
            </Box>
          ) : null}
        </Container>
        <SiteFooter isDark={isDark} />
      </Box>
    </ThemeProvider>
  );
};
