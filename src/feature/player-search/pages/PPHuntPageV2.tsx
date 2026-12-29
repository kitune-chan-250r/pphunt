import { useEffect, useMemo, useState } from "react";
import {
  Box,
  Container,
  CssBaseline,
  Stack,
  ThemeProvider,
  useMediaQuery,
} from "@mui/material";
import { motion, useReducedMotion } from "framer-motion";
import { usePlayerSearch } from "../hooks/usePlayerSearch";
import { useStarredPlayers } from "../hooks/useStarredPlayers";
import {
  starredDelta,
  type StarredDelta,
} from "../lib/starredPlayers";
import { PlayerSearchBarV2 } from "../components/PlayerSearchBarV2";
import { PPHuntWordmarkV2 } from "../components/PPHuntWordmarkV2";
import { AsciiBackdrop } from "../../../common/ascii/AsciiBackdrop";
import { SiteFooter } from "../../../common/layout/SiteFooter";
import { SiteHeader } from "../../../common/layout/SiteHeader";
import { createPPHuntThemeV2 } from "../components/pphuntThemeV2";
import type { Player } from "../../scoresaber/types/PlayerSearchResult";
import { MapRecommend } from "../../map-recommend/components/MapRecommend";
import {
  initializeAnalytics,
  trackEvent,
} from "../../../common/analytics/googleAnalytics";
import { useTranslation } from "react-i18next";
import i18n, { getAppLanguage } from "../../../i18n";

type ThemeMode = "light" | "dark";

export const PPHuntPageV2 = () => {
  const { t } = useTranslation();
  const language = getAppLanguage(i18n.resolvedLanguage);
  useEffect(() => {
    initializeAnalytics();
  }, []);
  useEffect(() => {
    document.documentElement.lang = language;
    document.title = t("page.title");
  }, [language, t]);

  const prefersDarkMode = useMediaQuery("(prefers-color-scheme: dark)");
  const [modeOverride, setModeOverride] = useState<ThemeMode | null>(null);
  const mode: ThemeMode = modeOverride ?? (prefersDarkMode ? "dark" : "light");
  const isDark = mode === "dark";
  const reduceMotion = useReducedMotion();
  const [selectedPlayer, setSelectedPlayer] = useState<Player | null>(null);

  const theme = useMemo(() => createPPHuntThemeV2(mode), [mode]);

  const {
    playerSearchResults,
    playerSearchString,
    isSearching,
    searchError,
    searchPlayerWithDebounce,
    handlePlayerSearchStringChange,
    setPlayerSearchString,
    clearSearch,
  } = usePlayerSearch();

  const handleSubmit = () => {
    searchPlayerWithDebounce.flush();
  };

  const handlePlayerSelect = (player: Player) => {
    trackEvent({ event: "player_selected" });
    setSelectedPlayer(player);
    setPlayerSearchString(player.name);
  };

  const { starredPlayers, latestById, isStarred, toggleStar, refreshStarred } =
    useStarredPlayers();

  // ☆一覧の変動表示（基準値に対する最新値の差分）。
  const starredDeltaById = useMemo(() => {
    const deltas = new Map<string, StarredDelta>();
    for (const entry of starredPlayers) {
      const latest = latestById.get(entry.id);
      if (!latest) continue;
      const delta = starredDelta(entry, latest);
      if (delta) deltas.set(entry.id, delta);
    }
    return deltas;
  }, [starredPlayers, latestById]);

  const handleToggleStar = (player: Player) => {
    const added = toggleStar(player);
    trackEvent({
      event: "player_star_toggled",
      action: added ? "add" : "remove",
    });
  };

  const shouldAnimate = !reduceMotion;
  const entranceEase = [0.22, 1, 0.36, 1] as const;

  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <Box
        sx={{
          minHeight: "100svh",
          display: "flex",
          flexDirection: "column",
          color: "text.primary",
        }}
      >
        <AsciiBackdrop />
        <SiteHeader
          isDark={isDark}
          compact={Boolean(selectedPlayer)}
          onToggleTheme={() => setModeOverride(isDark ? "light" : "dark")}
        />

        <Container
          component="main"
          maxWidth="lg"
          sx={{
            position: "relative",
            zIndex: 1,
            flex: 1,
            display: "flex",
            flexDirection: "column",
            alignItems: selectedPlayer ? "stretch" : "center",
            justifyContent: selectedPlayer ? "flex-start" : "center",
            pt: selectedPlayer ? { xs: 2, sm: 0.5 } : { xs: 6, sm: 10 },
            // Extra bottom padding lifts the hero lockup so the autocomplete
            // popper always has room to open below the search bar.
            pb: selectedPlayer ? { xs: 3, sm: 4 } : { xs: 18, sm: 24 },
          }}
        >
          <motion.div
            layout={shouldAnimate}
            transition={{
              layout: {
                duration: shouldAnimate ? 0.8 : 0,
                ease: entranceEase,
              },
            }}
            style={{ width: "100%" }}
          >
            <Box
              sx={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                width: "100%",
                maxWidth: 584,
                mx: "auto",
              }}
            >
              <PPHuntWordmarkV2
                isDark={isDark}
                variant="hero"
                compact={Boolean(selectedPlayer)}
              />

              <PlayerSearchBarV2
                compact={Boolean(selectedPlayer)}
                autoCompleteOptions={playerSearchResults}
                value={playerSearchString}
                isSearching={isSearching}
                errorMessage={searchError}
                starredPlayers={starredPlayers}
                starredDeltaById={starredDeltaById}
                onStarredListOpen={refreshStarred}
                isStarred={isStarred}
                onToggleStar={handleToggleStar}
                onChange={handlePlayerSearchStringChange}
                onClear={clearSearch}
                onSubmit={handleSubmit}
                onPlayerSelect={handlePlayerSelect}
              />

              <Stack
                direction="row"
                spacing={2}
                sx={{
                  mt: selectedPlayer ? 1 : 3,
                  alignItems: "center",
                  justifyContent: "center",
                  color: "text.secondary",
                }}
              >
                {/* <Typography
                  variant="body2"
                  color={searchError ? "error" : "text.secondary"}
                  role={searchError ? "alert" : undefined}
                >
                  {searchError ??
                    (isSearching
                      ? "検索中…"
                      : `${playerSearchResults.length} 件の候補`)}
                </Typography> */}
                {/* <Typography variant="body2">3文字以上で自動補完</Typography> */}
              </Stack>
            </Box>
          </motion.div>

          {selectedPlayer ? (
            <MapRecommend playerId={selectedPlayer.id} />
          ) : null}
        </Container>

        <SiteFooter isDark={isDark} />
      </Box>
    </ThemeProvider>
  );
};
