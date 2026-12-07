import { useState } from "react";
import {
  Avatar,
  Box,
  Chip,
  Stack,
  Typography,
} from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { AsciiPanel } from "../../../common/ascii/AsciiPanel";
import type { MapRecommendation } from "../hooks/useMapRecommendations";
import {
  BADGE_GLYPHS,
  type RecommendationBadgeKey,
} from "../lib/recommendationBadges";
import {
  CATEGORY_GLYPHS,
  categoryLabel,
  type CategoryAxis,
  type CategoryMix,
  type MapCategoryFeature,
} from "../lib/mapCategories";
import { designTokens } from "../../player-search/components/pphuntThemeV2";
import { trackEvent } from "../../../common/analytics/googleAnalytics";
import { useTranslation } from "react-i18next";

interface MapRecommendationCardProps {
  recommendation: MapRecommendation;
  /** 根拠バッヂ（優先順位つき、最大2つ）。未指定時は「格上」だけを従来表示する。 */
  badges?: readonly RecommendationBadgeKey[];
  /** 系統特徴量（カテゴリマッチ）。カテゴリチップと内訳表示に使う。 */
  categoryFeature?: MapCategoryFeature;
  /**
   * カテゴリラベルの参照平均（候補プールの平均構成比）。
   * ラベルはプール平均からの偏りで決めるため、特徴量とセットで渡す。
   */
  categoryReference?: CategoryMix | null;
  /** プレイヤーの得意な軸。ラベルと一致したチップを「得意な◯◯譜面」として強調する。 */
  strongAxes?: readonly CategoryAxis[];
}

const BADGE_LABEL_KEYS = {
  aboveCurve: "map.aboveCurve",
  trending: "map.badgeTrending",
  staple: "map.badgeStaple",
  inReach: "map.badgeInReach",
  bigGain: "map.badgeBigGain",
  almostThere: "map.badgeAlmostThere",
} as const;

/** カテゴリチップの文言（得意軸と一致した場合は「得意な◯◯譜面」）。 */
const CATEGORY_LABEL_KEYS = {
  speed: "map.categorySpeedMap",
  tech: "map.categoryTechMap",
  accuracy: "map.categoryAccuracyMap",
  balanced: "map.categoryBalancedMap",
} as const;
const CATEGORY_STRONG_LABEL_KEYS = {
  speed: "map.badgeStrongSpeed",
  tech: "map.badgeStrongTech",
  accuracy: "map.badgeStrongAccuracy",
} as const;

/** 参照平均が無い場合のフォールバック（3軸均等）。 */
const UNIFORM_MIX: CategoryMix = {
  speed: 1 / 3,
  tech: 1 / 3,
  accuracy: 1 / 3,
};

const numberFormat = new Intl.NumberFormat("en-US");

const formatScore = (score: number) => numberFormat.format(score);

const formatDifficulty = (difficulty: string) => {
  // ScoreSaber sometimes returns raw internal identifiers such as
  // "_ExpertPlus_SoloStandard" instead of a plain difficulty name.
  // Normalise those to the leading difficulty token before formatting.
  const normalized = difficulty.replace(/^_+/, "").split("_")[0];
  switch (normalized.toLowerCase()) {
    case "easy":
      return "Easy";
    case "normal":
      return "Normal";
    case "hard":
      return "Hard";
    case "expert":
      return "Expert";
    case "expertplus":
      return "Expert+";
    default:
      return normalized;
  }
};

const formatGameMode = (gameMode: string) => {
  // "SoloStandard" -> "Standard", "SoloNoArrows" -> "NoArrows", etc.
  return gameMode.startsWith("Solo") ? gameMode.slice("Solo".length) : gameMode;
};

const formatDifficultyLabel = (gameMode: string, rawDifficulty: string) => {
  const difficultyLabel = formatDifficulty(rawDifficulty);
  const modeLabel = formatGameMode(gameMode);
  // The standard mode is the default, so the difficulty alone is clearest.
  return modeLabel === "Standard" || modeLabel === ""
    ? difficultyLabel
    : `${modeLabel} / ${difficultyLabel}`;
};

export const MapRecommendationCard = ({
  recommendation,
  badges,
  categoryFeature,
  categoryReference,
  strongAxes,
}: MapRecommendationCardProps) => {
  const { t } = useTranslation();
  const theme = useTheme();
  const [detailOpen, setDetailOpen] = useState(false);
  const { leaderboard, competitor, myScore, kind, display } = recommendation;
  const effectiveBadges: readonly RecommendationBadgeKey[] =
    badges ?? (display?.isAboveCurve ? ["aboveCurve"] : []);
  // カテゴリチップ: 特徴量のある譜面すべてに、その譜面の系統を出す。
  // ラベルがプレイヤーの得意な軸と一致する場合は「得意な◯◯譜面」と
  // して強調し、なぜ得意な系統の譜面なのかを一目で伝える。
  // 参照平均が渡されない単体利用では均等な構成比を参照にする。
  const category = categoryFeature
    ? categoryLabel(categoryFeature.mix, categoryReference ?? UNIFORM_MIX)
    : null;
  const categoryAxis: CategoryAxis | null =
    category !== null && category !== "balanced" ? category : null;
  const categoryMatched =
    categoryAxis !== null && (strongAxes?.includes(categoryAxis) ?? false);
  const toggleDetail = () => setDetailOpen((prev) => !prev);
  const { map, difficulty, realm } = leaderboard;
  const title = `${map.songName}${map.songSubName ? ` ${map.songSubName}` : ""}`;

  return (
    <AsciiPanel
      component="article"
      sx={{
        display: "grid",
        gridTemplateColumns: {
          xs: "56px minmax(0, 1fr)",
          sm: "72px minmax(0, 1fr) 176px",
        },
        gap: { xs: 1.5, sm: 2.5 },
        alignItems: { xs: "start", sm: "center" },
        px: { xs: 1.5, sm: 2 },
        py: { xs: 1.5, sm: 2 },
        transition: "border-color 180ms cubic-bezier(0.22, 1, 0.36, 1)",
        "&:hover": {
          borderColor: "text.disabled",
        },
      }}
    >
      <Avatar
        variant="rounded"
        src={map.coverUrl}
        alt=""
        sx={{
          width: { xs: 56, sm: 72 },
          height: { xs: 56, sm: 72 },
          borderRadius: 0,
          bgcolor: "action.hover",
        }}
      />

      <Box sx={{ minWidth: 0 }}>
        <Stack
          direction={{ xs: "column", sm: "row" }}
          spacing={1}
          sx={{ alignItems: { sm: "center" }, mb: 0.5, minWidth: 0 }}
        >
          <Typography
            component="a"
            href={`https://scoresaber.com/leaderboard/${leaderboard.id}`}
            target="_blank"
            rel="noreferrer"
            onClick={() =>
              trackEvent({
                event: "leaderboard_opened",
                recommendation_type:
                  kind === "UNPLAYED" ? "unplayed" : "improvements",
              })
            }
            sx={{
              color: "text.primary",
              textDecoration: "none",
              fontSize: "0.9375rem",
              lineHeight: 1.35,
              fontWeight: 500,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              "&:hover": { textDecoration: "underline" },
              "&:focus-visible": {
                outline: "2px solid",
                outlineColor: "primary.main",
                outlineOffset: 3,
                borderRadius: "2px",
              },
            }}
          >
            {title}
          </Typography>
          <Chip
            size="small"
            label={kind === "UNPLAYED" ? t("map.unplayed") : t("map.improvement")}
            color={kind === "UNPLAYED" ? "primary" : "default"}
            sx={{
              alignSelf: { xs: "flex-start", sm: "center" },
              height: 24,
              borderRadius: 0,
              "& .MuiChip-label": { px: 1 },
            }}
          />
        </Stack>

        <Typography
          variant="caption"
          color="text.secondary"
          sx={{
            display: "block",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {map.songAuthorName} ・{" "}
          {t("map.mapper", { name: map.levelAuthorName })}
        </Typography>

        <Stack
          direction="row"
          spacing={0.75}
          useFlexGap
          sx={{ mt: 1.5, alignItems: "center", flexWrap: "wrap" }}
        >
          {effectiveBadges.map((badge) =>
            badge === "aboveCurve" ? (
              <Chip
                key={badge}
                size="small"
                color="warning"
                variant="outlined"
                label={t(BADGE_LABEL_KEYS[badge])}
                onClick={toggleDetail}
                aria-expanded={detailOpen}
                sx={{ borderRadius: 0 }}
              />
            ) : (
              <Chip
                key={badge}
                size="small"
                label={
                  <Box component="span">
                    <Box component="span" sx={{ mr: 0.5 }}>
                      {BADGE_GLYPHS[badge]}
                    </Box>
                    {t(BADGE_LABEL_KEYS[badge])}
                  </Box>
                }
                onClick={toggleDetail}
                aria-expanded={detailOpen}
                sx={{
                  height: 24,
                  borderRadius: 0,
                  bgcolor:
                    theme.palette.mode === "dark"
                      ? designTokens.accentSoft.dark
                      : designTokens.accentSoft.light,
                  border: "1px solid",
                  borderColor: "divider",
                  "& .MuiChip-label": { px: 1 },
                }}
              />
            ),
          )}
          {category !== null && (
            <Chip
              size="small"
              variant={categoryMatched ? "filled" : "outlined"}
              label={
                <Box component="span">
                  <Box component="span" sx={{ mr: 0.5 }}>
                    {CATEGORY_GLYPHS[category]}
                  </Box>
                  {t(
                    categoryMatched && categoryAxis !== null
                      ? CATEGORY_STRONG_LABEL_KEYS[categoryAxis]
                      : CATEGORY_LABEL_KEYS[category],
                  )}
                </Box>
              }
              onClick={toggleDetail}
              aria-expanded={detailOpen}
              sx={{
                height: 24,
                borderRadius: 0,
                ...(categoryMatched
                  ? {
                      bgcolor:
                        theme.palette.mode === "dark"
                          ? designTokens.accentSoft.dark
                          : designTokens.accentSoft.light,
                      border: "1px solid",
                      borderColor: "divider",
                    }
                  : {}),
                "& .MuiChip-label": { px: 1 },
              }}
            />
          )}
          <Chip
            size="small"
            variant="outlined"
            label={formatDifficultyLabel(
              difficulty.gameMode,
              difficulty.rawDifficulty,
            )}
            sx={{ borderRadius: 0 }}
          />
          <Chip
            size="small"
            variant="outlined"
            label={t("map.nearbyPlayers", {
              count: recommendation.appearanceCount,
            })}
            sx={{ borderRadius: 0 }}
          />
          {display && display.recentPlayerCount > 0 && (
            <Chip
              size="small"
              variant="outlined"
              label={t("map.recentPlayers", {
                count: display.recentPlayerCount,
              })}
              sx={{ borderRadius: 0 }}
            />
          )}
          {realm.stars > 0 && (
            <Chip
              size="small"
              variant="outlined"
              label={`${realm.stars.toFixed(2)} stars`}
              sx={{ borderRadius: 0 }}
            />
          )}
          {map.bpm > 0 && (
            <Typography variant="caption" color="text.secondary">
              {numberFormat.format(map.bpm)} BPM
            </Typography>
          )}
          <Typography variant="caption" color="text.secondary">
            {realm.leaderboardStatus}
          </Typography>
        </Stack>
      </Box>

      <Stack
        spacing={0.4}
        sx={{
          gridColumn: { xs: "1 / -1", sm: "auto" },
          justifySelf: { sm: "stretch" },
          textAlign: { sm: "right" },
          minWidth: 0,
          borderTop: { xs: 1, sm: 0 },
          borderLeft: { xs: 0, sm: 1 },
          borderColor: "divider",
          borderTopColor: "divider",
          borderLeftColor: "divider",
          pt: { xs: 1.5, sm: 0 },
          pl: { xs: 0, sm: 2 },
        }}
      >
        <Typography
          variant="caption"
          color="text.secondary"
        >
          {t("map.referencePp")}
        </Typography>
        <Typography
          component="p"
          sx={{
            fontSize: "1.375rem",
            lineHeight: 1.2,
            fontWeight: 500,
            fontVariantNumeric: "tabular-nums",
            color: theme.palette.mode === "dark" ? "primary.main" : "#805b00",
          }}
        >
          {competitor.score.pp.toFixed(1)}
          <Typography
            component="span"
            sx={{ ml: 0.5, fontSize: "0.8125rem", color: "text.secondary" }}
          >
            PP
          </Typography>
        </Typography>
        <Typography variant="caption" color="text.secondary">
          {t("map.bestNearby", {
            score: formatScore(competitor.score.modifiedScore),
          })}
        </Typography>
        <Typography variant="caption" color="text.secondary">
          {myScore
            ? t("map.myScore", {
                score: formatScore(myScore.modifiedScore),
              })
            : `${competitor.name} · #${numberFormat.format(competitor.rank)}`}
        </Typography>
        {display && (
          <>
            <Typography variant="caption" color="text.secondary">
              {t("map.predictedBestDelta", {
                value: display.predictedDeltaPpBest.toFixed(1),
              })}
            </Typography>
            {kind === "UNPLAYED" && (
              <Typography variant="caption" color="text.secondary">
                {t("map.predictedMedianDelta", {
                  value: display.predictedDeltaPpMedian.toFixed(1),
                })}
              </Typography>
            )}
            <Typography variant="caption" color="text.secondary">
              {t("map.predictedAccuracy", {
                value: (display.predictedAccuracy * 100).toFixed(1),
              })}
            </Typography>
          </>
        )}
      </Stack>

      {detailOpen && display && (
        <Box
          sx={{
            gridColumn: "1 / -1",
            borderTop: "1px dashed",
            borderColor: "divider",
            pt: 1.5,
          }}
        >
          <Stack spacing={0.4}>
            <Typography variant="caption" color="text.secondary">
              {t("map.badgeReason", {
                total: recommendation.appearanceCount,
                recent: display.recentPlayerCount,
              })}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {t("map.targetMedian", {
                accuracy: (display.competitorMedianAccuracy * 100).toFixed(1),
                value: display.predictedDeltaPpMedian.toFixed(1),
              })}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {t("map.targetStretch", {
                accuracy: (display.stretchAccuracy * 100).toFixed(1),
                value: display.predictedDeltaPpStretch.toFixed(1),
              })}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {t("map.targetBest", {
                accuracy: (display.competitorBestAccuracy * 100).toFixed(1),
                value: display.predictedDeltaPpBest.toFixed(1),
              })}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {t("map.competitorBestDetail", {
                name: competitor.name,
                rank: numberFormat.format(competitor.rank),
                accuracy: (display.competitorBestAccuracy * 100).toFixed(1),
              })}
            </Typography>
            {categoryFeature &&
              (categoryFeature.source === "beatleader" ? (
                <Typography variant="caption" color="text.secondary">
                  {t("map.badgeCategoryReason", {
                    speed: Math.round(categoryFeature.mix.speed * 100),
                    tech: Math.round(categoryFeature.mix.tech * 100),
                    accuracy: Math.round(categoryFeature.mix.accuracy * 100),
                  })}
                </Typography>
              ) : (
                <Typography variant="caption" color="text.secondary">
                  {t("map.badgeCategorySpeedOnly", {
                    value: Math.round(categoryFeature.mix.speed * 100),
                  })}
                </Typography>
              ))}
          </Stack>
        </Box>
      )}
    </AsciiPanel>
  );
};
