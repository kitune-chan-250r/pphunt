import { useState } from "react";
import { Box, Button, Stack, Typography, useTheme } from "@mui/material";
import { useTranslation } from "react-i18next";
import { PlayerSearchBarV2 } from "../../player-search/components/PlayerSearchBarV2";
import { CountryFlagV2 } from "../../player-search/components/CountryFlagV2";
import { usePlayerSearch } from "../../player-search/hooks/usePlayerSearch";
import type { ReplayPlayer } from "../lib/replayApi";

export interface PlayerPickerProps {
  /** 見出し（例: 「① プレイヤーA（自分）」）。 */
  heading: string;
  placeholder: string;
  ariaLabel: string;
  player: ReplayPlayer | null;
  onSelect: (player: ReplayPlayer | null) => void;
  autoFocus?: boolean;
}

/**
 * プレイヤー検索・選択。既存の検索バー（候補表示・国旗付き）を流用し、
 * 選択後は選択中プレイヤーの表示＋「変更」ボタンに切り替わる。
 */
export const PlayerPicker = ({
  heading,
  placeholder,
  ariaLabel,
  player,
  onSelect,
  autoFocus = false,
}: PlayerPickerProps) => {
  const { t } = useTranslation();
  const theme = useTheme();
  const isDark = theme.palette.mode === "dark";
  const search = usePlayerSearch();
  // 「変更」を押した時点のプレイヤーIDを保持する。リーダーボード候補など
  // 外部から別のプレイヤーが選択されたら検索欄は自動で閉じる
  const [editingForId, setEditingForId] = useState<string | null>(null);
  const showSearch =
    player === null || editingForId === player.id;

  return (
    <Box>
      <Typography variant="subtitle2" component="h2" sx={{ mb: 0.5 }}>
        {heading}
      </Typography>
      {showSearch ? (
        <Box>
        <PlayerSearchBarV2
          compact
          autoFocus={autoFocus}
          placeholder={placeholder}
          ariaLabel={ariaLabel}
          value={search.playerSearchString}
          autoCompleteOptions={search.playerSearchResults}
          isSearching={search.isSearching}
          errorMessage={search.searchError}
          onChange={search.handlePlayerSearchStringChange}
          onClear={search.clearSearch}
          onSubmit={() => undefined}
          onPlayerSelect={(selected) => {
            onSelect({
              id: selected.id,
              name: selected.name,
              country: selected.country,
              avatar: selected.avatar,
            });
            search.setPlayerSearchString(selected.name);
            setEditingForId(null);
          }}
        />
        {player !== null ? (
          <Button
            size="small"
            variant="text"
            sx={{ mt: 0.5 }}
            onClick={() => setEditingForId(null)}
          >
            {t("replay.form.cancelChangePlayer")}
          </Button>
        ) : null}
        </Box>
      ) : (
        <Stack
          direction="row"
          spacing={1}
          sx={{ alignItems: "center", flexWrap: "wrap", minHeight: 32 }}
        >
          <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
            <CountryFlagV2 country={player.country} isDark={isDark} />
            <Typography variant="body2" sx={{ fontWeight: 700 }}>
              {player.name}
            </Typography>
            {player.country ? (
              <Typography variant="body2" color="text.secondary">
                {player.country}
              </Typography>
            ) : null}
          </Stack>
          <Button
            size="small"
            variant="outlined"
            onClick={() => {
              search.clearSearch();
              setEditingForId(player.id);
            }}
          >
            {t("replay.form.changePlayer")}
          </Button>
          <Button
            size="small"
            variant="text"
            onClick={() => {
              search.clearSearch();
              setEditingForId(null);
              onSelect(null);
            }}
          >
            {t("replay.form.clearPlayer")}
          </Button>
        </Stack>
      )}
    </Box>
  );
};
