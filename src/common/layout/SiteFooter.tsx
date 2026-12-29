import { Box, Link } from "@mui/material";
import { Link as RouterLink } from "react-router";
import { useTranslation } from "react-i18next";
import { BuildVersionV2 } from "../../feature/player-search/components/BuildVersionV2";
import { designTokens } from "../../feature/player-search/components/pphuntThemeV2";

/**
 * サイト共通フッター。スコア解析（/）とリプレイ比較（/replay）の
 * どちらでも同じリンク（ガイド／分析事例／Replay Analysis）と
 * ビルドバージョン行（v<version> · <sha> · <date>）を表示する。
 */
export const SiteFooter = ({ isDark }: { isDark: boolean }) => {
  const { t } = useTranslation();

  return (
    <>
      <Box
        component="footer"
        sx={{
          position: "relative",
          zIndex: 1,
          display: "flex",
          justifyContent: "center",
          flexWrap: "wrap",
          columnGap: 3,
          rowGap: 0.5,
          px: 2,
          py: 2,
          borderTop: `1px solid ${isDark ? designTokens.hairline.dark : designTokens.hairline.light}`,
        }}
      >
        <Link
          href="/guide/"
          underline="hover"
          color="text.secondary"
          variant="body2"
        >
          {t("page.guide")}
        </Link>
        <Link
          href="/examples/"
          underline="hover"
          color="text.secondary"
          variant="body2"
        >
          {t("page.examples")}
        </Link>
        <Link
          component={RouterLink}
          to="/replay"
          underline="hover"
          color="text.secondary"
          variant="body2"
        >
          {t("page.replayAnalysis")}
        </Link>
      </Box>
      <BuildVersionV2 />
    </>
  );
};
