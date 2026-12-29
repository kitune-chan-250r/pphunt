import { Box, IconButton, Stack, Tooltip } from "@mui/material";
import type { HTMLAttributes, KeyboardEvent, MouseEvent, Key } from "react";
import { CountryFlagV2 } from "./CountryFlagV2";
import { StarIconV2 } from "./PPHuntIconsV2";
import { designTokens } from "./pphuntThemeV2";
import type { Player } from "../../scoresaber/types/PlayerSearchResult";
import type { StarredDelta } from "../lib/starredPlayers";
import { useTranslation } from "react-i18next";

export interface PlayerSearchOptionV2Props {
  props: HTMLAttributes<HTMLLIElement> & { key: Key };
  option: Player | string;
  isDark: boolean;
  /** ☆リストに登録済みなら true（★を表示）。 */
  isStarred?: boolean;
  /** ☆ボタン押下時のトグル。未指定ならボタンを表示しない。 */
  onToggleStar?: (player: Player) => void;
  /**
   * ☆登録の基準値に対する変動。ある場合、行にPP変動を表示し、
   * マウスオーバーのツールチップで順位変動も出す（Issue #38）。
   */
  delta?: StarredDelta | null;
}

/** PP変動の表示形（+123 / -45 / ±0）。 */
const formatPpDelta = (ppDelta: number): string =>
  ppDelta > 0 ? `+${ppDelta}` : ppDelta < 0 ? `${ppDelta}` : "±0";

/** 順位変動の表示形（正 = 上昇 ↑ / 負 = 下降 ↓ / 0 = ±0）。 */
const formatRankDelta = (rankDelta: number): string =>
  rankDelta > 0 ? `↑${rankDelta}` : rankDelta < 0 ? `↓${-rankDelta}` : "±0";

/**
 * Extracted option renderer for the Autocomplete list.
 * Shows avatar, name and country flag + rank, matching ScoreSaber's player rows,
 * plus a ☆ toggle button that stars (or unstars) the player without selecting it.
 */
export const PlayerSearchOptionV2 = ({
  props,
  option,
  isDark,
  isStarred = false,
  onToggleStar,
  delta = null,
}: PlayerSearchOptionV2Props) => {
  const { t } = useTranslation();
  const { key, ...rest } = props;
  const player = typeof option === "string" ? null : option;

  // マウスオーバーのツールチップ。表記は日英共通の3行固定。
  const deltaTooltip =
    player && delta ? (
      <Box sx={{ fontVariantNumeric: "tabular-nums", lineHeight: 1.6 }}>
        <Box>PP {formatPpDelta(delta.ppDelta)}</Box>
        <Box>global {formatRankDelta(delta.rankDelta)}</Box>
        <Box>country {formatRankDelta(delta.countryRankDelta)}</Box>
      </Box>
    ) : null;

  // The row itself selects the player, so keep the star button's events
  // from bubbling up to the <li>. preventDefault on mousedown keeps focus
  // in the search input, which keeps the candidate list open while starring.
  const handleStarMouseDown = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
  };
  const handleStarClick = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (player) onToggleStar?.(player);
  };
  const handleStarKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    // Space would scroll the listbox and Enter would select the row.
    if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      if (player) onToggleStar?.(player);
    }
  };

  const row = (
      <Stack
        direction="row"
        spacing={1.5}
        sx={{ alignItems: "center", width: "100%" }}
      >
        {player ? (
          <Box
            component="img"
            src={player.avatar}
            alt=""
            width={28}
            height={28}
            sx={{
              borderRadius: 0,
              flexShrink: 0,
              bgcolor: isDark
                ? designTokens.hairline.dark
                : designTokens.hairline.light,
            }}
          />
        ) : null}

        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Box sx={{ fontSize: "0.9375rem", fontWeight: 500 }}>
            {typeof option === "string" ? option : player?.name}
          </Box>

          {player ? (
            <Stack
              direction="row"
              spacing={1}
              sx={{
                mt: 0.25,
                alignItems: "center",
                color: "text.secondary",
                cursor: "pointer",
              }}
            >
              <CountryFlagV2 country={player.country} isDark={isDark} />
              <Box sx={{ fontSize: "0.75rem" }}>
                {player.country || "—"} · #{player.stats.rank}
              </Box>
            </Stack>
          ) : null}
        </Box>

        {player && delta ? (
          <Box
            sx={{
              flexShrink: 0,
              fontSize: "0.75rem",
              color: "text.secondary",
              fontVariantNumeric: "tabular-nums",
            }}
          >
            PP {formatPpDelta(delta.ppDelta)}
          </Box>
        ) : null}

        {player && onToggleStar ? (
          // A native title instead of MUI Tooltip: a Tooltip popper rendered
          // inside the listbox would overlap the button and block clicks.
          <IconButton
            type="button"
            size="small"
            title={t(isStarred ? "search.unstar" : "search.star")}
            aria-label={t(isStarred ? "search.unstar" : "search.star")}
            aria-pressed={isStarred}
            onMouseDown={handleStarMouseDown}
            onClick={handleStarClick}
            onKeyDown={handleStarKeyDown}
            sx={{
              flexShrink: 0,
              color: isStarred
                ? isDark
                  ? designTokens.accent.dark
                  : designTokens.accent.light
                : "text.secondary",
              "&:hover": {
                color: isDark
                  ? designTokens.accent.dark
                  : designTokens.accent.light,
              },
            }}
          >
            <StarIconV2 filled={isStarred} />
          </IconButton>
        ) : null}
      </Stack>
  );

  return (
    <li key={key} {...rest}>
      {deltaTooltip ? (
        <Tooltip title={deltaTooltip} placement="right" disableInteractive>
          {row}
        </Tooltip>
      ) : (
        row
      )}
    </li>
  );
};
