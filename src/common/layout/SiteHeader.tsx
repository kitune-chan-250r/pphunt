import {
  Box,
  FormControl,
  IconButton,
  Link,
  MenuItem,
  Select,
  Stack,
  Tooltip,
} from "@mui/material";
import { Link as RouterLink } from "react-router";
import { useTranslation } from "react-i18next";
import i18n, {
  changeAppLanguage,
  getAppLanguage,
  supportedLanguages,
} from "../../i18n";
import {
  DarkModeIconV2,
  LightModeIconV2,
} from "../../feature/player-search/components/PPHuntIconsV2";
import { PPHuntWordmarkV2 } from "../../feature/player-search/components/PPHuntWordmarkV2";
import { designTokens } from "../../feature/player-search/components/pphuntThemeV2";

/**
 * サイト共通ヘッダー。スコア解析（/）とリプレイ比較（/replay）の
 * どちらでも同じ見た目・同じ操作（ワードマーク→トップ、言語切替、
 * テーマ切替）になるよう、両ページでこのコンポーネントを使う。
 * compact はトップでプレイヤー選択後にヘッダーを詰めるためのもの。
 */
export const SiteHeader = ({
  isDark,
  onToggleTheme,
  compact = false,
}: {
  isDark: boolean;
  onToggleTheme: () => void;
  compact?: boolean;
}) => {
  const { t } = useTranslation();
  const language = getAppLanguage(i18n.resolvedLanguage);

  return (
    <Box
      component="header"
      sx={{
        position: "relative",
        zIndex: 1,
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        px: { xs: 2, sm: 3 },
        py: compact ? 0.5 : 1.5,
        borderBottom: `1px solid ${isDark ? designTokens.hairline.dark : designTokens.hairline.light}`,
      }}
    >
      <Link
        component={RouterLink}
        to="/"
        underline="none"
        color="inherit"
        aria-label={t("page.topLink")}
      >
        <PPHuntWordmarkV2 isDark={isDark} variant="header" />
      </Link>
      <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
        <FormControl size="small" variant="outlined">
          <Select
            value={language}
            onChange={(event) => {
              const nextLanguage = supportedLanguages.find(
                (supportedLanguage) =>
                  supportedLanguage === event.target.value,
              );
              if (nextLanguage) {
                void changeAppLanguage(nextLanguage).catch(
                  (error: unknown) =>
                    console.error(
                      "[SiteHeader] Failed to change language.",
                      error,
                    ),
                );
              }
            }}
            aria-label={t("language.selector")}
            sx={{
              minWidth: 104,
              borderRadius: 0,
              fontSize: "0.8125rem",
              "& .MuiSelect-select": { py: 0.75 },
            }}
          >
            {supportedLanguages.map((supportedLanguage) => (
              <MenuItem key={supportedLanguage} value={supportedLanguage}>
                {t(
                  supportedLanguage === "ja"
                    ? "language.japanese"
                    : "language.english",
                )}
              </MenuItem>
            ))}
          </Select>
        </FormControl>
        <Tooltip
          title={isDark ? t("theme.switchToLight") : t("theme.switchToDark")}
        >
          <IconButton
            onClick={onToggleTheme}
            aria-label={t("theme.selector")}
          >
            {isDark ? <LightModeIconV2 /> : <DarkModeIconV2 />}
          </IconButton>
        </Tooltip>
      </Stack>
    </Box>
  );
};
