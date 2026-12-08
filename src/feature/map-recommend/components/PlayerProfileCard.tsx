import { Avatar, Box, Chip, Divider, Stack, Typography } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { CountryFlagV2 } from "../../player-search/components/CountryFlagV2";
import { ExternalLinkIconV2 } from "../../player-search/components/PPHuntIconsV2";
import { AsciiPanel } from "../../../common/ascii/AsciiPanel";
import type { PlayerProfile } from "../../scoresaber/types/ScoreSaber";
import { CATEGORY_GLYPHS } from "../lib/mapCategories";
import type { StrengthProfile } from "../lib/strengthProfile";
import { designTokens } from "../../player-search/components/pphuntThemeV2";
import { useTranslation } from "react-i18next";

interface PlayerProfileCardProps {
  player: PlayerProfile;
  /**
   * 得意な系統プロファイル（カテゴリマッチの遅延フェーズで算出）。
   * 算出できた場合だけ、名前の下に得意傾向バッヂを表示する。
   */
  strengthProfile?: StrengthProfile | null;
}

/** 得意な軸の表示名（系統フィルタと同じ語彙を使う）。 */
const STRONG_AXIS_LABEL_KEYS = {
  speed: "recommendations.categorySpeed",
  tech: "recommendations.categoryTech",
  accuracy: "recommendations.categoryAccuracy",
} as const;

const numberFormat = new Intl.NumberFormat("en-US");
const ppFormat = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export const PlayerProfileCard = ({
  player,
  strengthProfile,
}: PlayerProfileCardProps) => {
  const { t } = useTranslation();
  const { palette } = useTheme();
  const isDark = palette.mode === "dark";
  const accent = isDark ? palette.primary.light : "#805b00";
  const { rank, countryRank, rankChange, averageAccuracy, plusOnePP } =
    player.stats;
  const metrics = [
    {
      label: t("profile.globalRank"),
      value: `#${numberFormat.format(rank)}`,
      change: rankChange,
    },
    {
      label: t("profile.countryRank", {
        country: player.country || t("profile.country"),
      }),
      value: `#${numberFormat.format(countryRank)}`,
    },
    {
      label: t("profile.averageAccuracy"),
      value: `${averageAccuracy.toFixed(2)}%`,
    },
    {
      label: "+1PP",
      value: plusOnePP === null ? "—" : `${ppFormat.format(plusOnePP)} PP`,
    },
  ];

  return (
    <AsciiPanel
      component="section"
      ariaLabel={t("profile.ariaLabel", { name: player.name })}
      title="PLAYER"
      sx={{ color: "text.primary", py: { xs: 1.5, sm: 1.75 } }}
    >
      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: "minmax(0, 1fr) auto",
          gap: { xs: 1.5, sm: 2 },
          alignItems: "center",
        }}
      >
        <Stack
          direction="row"
          spacing={1.5}
          sx={{ minWidth: 0, alignItems: "center" }}
        >
          <Avatar
            src={player.avatar}
            alt={player.name}
            variant="rounded"
            sx={{
              width: { xs: 48, sm: 56 },
              height: { xs: 48, sm: 56 },
              borderRadius: 0,
              border: "1px solid",
              borderColor: "divider",
              bgcolor: "background.default",
            }}
          >
            {player.name.slice(0, 1)}
          </Avatar>
          <Stack spacing={0.25} sx={{ minWidth: 0 }}>
            <Stack
              direction="row"
              spacing={0.75}
              sx={{ minWidth: 0, alignItems: "center" }}
            >
              <CountryFlagV2 country={player.country} isDark={isDark} />
              <Typography
                component="a"
                aria-label={t("profile.openProfile", { name: player.name })}
                href={`https://scoresaber.com/u/${encodeURIComponent(player.id)}`}
                target="_blank"
                rel="noreferrer"
                sx={{
                  minWidth: 0,
                  overflow: "hidden",
                  color: "text.primary",
                  fontSize: { xs: "1rem", sm: "1.125rem" },
                  fontWeight: 600,
                  lineHeight: 1.25,
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  textDecoration: "none",
                  "&:hover": { textDecoration: "underline" },
                  "&:focus-visible": {
                    outline: "2px solid",
                    outlineColor: accent,
                    outlineOffset: 3,
                    borderRadius: "2px",
                  },
                }}
              >
                {player.name}
                <ExternalLinkIconV2 />
              </Typography>
            </Stack>
            {strengthProfile !== null &&
              strengthProfile !== undefined &&
              strengthProfile.strongAxes.length > 0 && (
                <Stack
                  direction="row"
                  spacing={0.75}
                  useFlexGap
                  sx={{ alignItems: "center", flexWrap: "wrap" }}
                >
                  <Typography variant="caption" color="text.secondary">
                    {t("profile.strongStyles")}
                  </Typography>
                  {strengthProfile.strongAxes.map((strength) => (
                    <Chip
                      key={strength.axis}
                      size="small"
                      label={
                        <Box component="span">
                          <Box component="span" sx={{ mr: 0.5 }}>
                            {CATEGORY_GLYPHS[strength.axis]}
                          </Box>
                          {t(STRONG_AXIS_LABEL_KEYS[strength.axis])}{" "}
                          {Math.round(strength.weight * 100)}%
                        </Box>
                      }
                      sx={{
                        height: 24,
                        borderRadius: 0,
                        bgcolor: isDark
                          ? designTokens.accentSoft.dark
                          : designTokens.accentSoft.light,
                        border: "1px solid",
                        borderColor: "divider",
                        "& .MuiChip-label": { px: 1 },
                      }}
                    />
                  ))}
                </Stack>
              )}
          </Stack>
        </Stack>

        <Box sx={{ textAlign: "right" }}>
          <Typography
            component="div"
            variant="caption"
            sx={{ color: "text.secondary", lineHeight: 1.2 }}
          >
            {t("profile.totalPp")}
          </Typography>
          <Stack
            direction="row"
            spacing={0.5}
            sx={{ alignItems: "baseline", justifyContent: "flex-end" }}
          >
            <Typography
              component="span"
              sx={{
                color: accent,
                fontSize: { xs: "1.5rem", sm: "1.875rem" },
                fontWeight: 600,
                lineHeight: 1.1,
                fontVariantNumeric: "tabular-nums",
              }}
            >
              {ppFormat.format(player.stats.totalPP)}
            </Typography>
            <Typography
              component="span"
              sx={{ color: accent, fontSize: "0.875rem", fontWeight: 500 }}
            >
              PP
            </Typography>
          </Stack>
        </Box>
      </Box>

      <Divider sx={{ my: 1, borderColor: "divider" }} />

      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: {
            xs: "repeat(2, minmax(0, 1fr))",
            sm: "repeat(4, minmax(0, 1fr))",
          },
          columnGap: { xs: 1.5, sm: 2 },
          rowGap: 1.5,
        }}
      >
        {metrics.map((metric) => (
          <Box key={metric.label} sx={{ minWidth: 0 }}>
            <Typography
              component="div"
              variant="caption"
              sx={{
                mb: 0.25,
                color: "text.secondary",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {metric.label}
            </Typography>
            <Stack
              direction="row"
              spacing={0.75}
              sx={{ alignItems: "center", flexWrap: "wrap" }}
            >
              <Typography
                component="span"
                sx={{
                  color: "text.primary",
                  fontSize: "0.9375rem",
                  fontWeight: 500,
                  lineHeight: 1.25,
                  fontVariantNumeric: "tabular-nums",
                  whiteSpace: "nowrap",
                }}
              >
                {metric.value}
              </Typography>
              {metric.change !== undefined &&
                metric.change !== null &&
                metric.change !== 0 && (
                  <Typography
                    component="span"
                    sx={{
                      color:
                        metric.change > 0
                          ? palette.success.main
                          : palette.error.main,
                      fontSize: "0.75rem",
                      fontWeight: 500,
                      fontVariantNumeric: "tabular-nums",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {metric.change > 0 ? "↑" : "↓"}
                    {numberFormat.format(Math.abs(metric.change))}
                  </Typography>
                )}
            </Stack>
          </Box>
        ))}
      </Box>
    </AsciiPanel>
  );
};
