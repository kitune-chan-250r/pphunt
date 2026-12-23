import { useEffect, useMemo } from "react";
import {
  Box,
  Container,
  CssBaseline,
  Link,
  ThemeProvider,
  Typography,
  useMediaQuery,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import i18n, { getAppLanguage } from "../../../i18n";
import { Link as RouterLink } from "react-router";
import { createPPHuntThemeV2 } from "../../player-search/components/pphuntThemeV2";

// 2人のリプレイからセイバーの振り方を比較するページの土台。
// 解析UI本体はプロトタイプとして今後ここに実装する。
export const ReplayAnalysisPage = () => {
  const { t } = useTranslation();
  const language = getAppLanguage(i18n.resolvedLanguage);
  useEffect(() => {
    document.documentElement.lang = language;
    document.title = t("replay.title");
  }, [language, t]);

  const prefersDarkMode = useMediaQuery("(prefers-color-scheme: dark)");
  const theme = useMemo(
    () => createPPHuntThemeV2(prefersDarkMode ? "dark" : "light"),
    [prefersDarkMode],
  );

  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <Container maxWidth="md">
        <Box sx={{ py: 6 }}>
          <Typography variant="h4" component="h1" gutterBottom>
            {t("replay.title")}
          </Typography>
          <Typography variant="body1" color="text.secondary" sx={{ mb: 4 }}>
            {t("replay.description")}
          </Typography>
          <Link
            component={RouterLink}
            to="/"
            underline="hover"
            color="text.secondary"
            variant="body2"
          >
            {t("replay.backToTop")}
          </Link>
        </Box>
      </Container>
    </ThemeProvider>
  );
};
