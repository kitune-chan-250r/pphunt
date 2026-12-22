import { useCallback, useRef, type FormEvent, type KeyboardEvent } from "react";
import {
  Autocomplete,
  Box,
  IconButton,
  InputAdornment,
  Stack,
  TextField,
  Tooltip,
  useTheme,
  type AutocompleteRenderInputParams,
} from "@mui/material";
import type { HTMLAttributes, ReactNode } from "react";
import { ClearIconV2, SpinnerV2 } from "./PPHuntIconsV2";
import { Glyph } from "../../../common/ascii/Glyph";
import { PlayerSearchOptionV2 } from "./PlayerSearchOptionV2";
import { LoadingListboxV2 } from "./LoadingListboxV2";
import { designTokens } from "./pphuntThemeV2";
import type { Player } from "../../scoresaber/types/PlayerSearchResult";
import type { StarredDelta } from "../lib/starredPlayers";
import { useTranslation } from "react-i18next";

type PlayerSearchStatusProps = HTMLAttributes<HTMLDivElement> & {
  ownerState?: {
    loading?: boolean;
    noOptionsText?: ReactNode;
    options?: Player[];
  };
};

const PlayerSearchStatusV2 = ({
  children,
  ownerState,
  ...props
}: PlayerSearchStatusProps) => (
  <Box {...props}>
    {children}
    {!ownerState?.loading && ownerState?.options?.length === 0 ? (
      <Box sx={{ px: 2, py: 1.75, color: "text.secondary" }}>
        {ownerState.noOptionsText}
      </Box>
    ) : null}
  </Box>
);

export interface PlayerSearchBarV2Props {
  value: string;
  autoCompleteOptions: Player[];
  isSearching?: boolean;
  errorMessage?: string | null;
  compact?: boolean;
  /** ☆登録済みプレイヤー。入力が空のときの候補として表示する。 */
  starredPlayers?: Player[];
  /** ☆登録の基準値に対する変動（プレイヤーID → 変動）。 */
  starredDeltaById?: ReadonlyMap<string, StarredDelta>;
  /** ☆一覧が開いたときの通知（最新値取得の契機）。 */
  onStarredListOpen?: () => void;
  isStarred?: (playerId: string) => boolean;
  onToggleStar?: (player: Player) => void;
  onChange: (nextValue: string) => void;
  onClear: () => void;
  onSubmit: () => void;
  onPlayerSelect?: (player: Player) => void;
  /** 既定 true。1 画面に複数置く場合は後続側で false にする。 */
  autoFocus?: boolean;
  /** 既定はトップページ用の検索プレースホルダ。 */
  placeholder?: string;
  ariaLabel?: string;
}

/**
 * Same behaviour as PlayerSearchBar (controlled input, debounced autocomplete,
 * clear + submit), redesigned with a flatter visual language:
 * one accent, hairline borders, consistent 12px radius, no decorative shadow.
 */
export const PlayerSearchBarV2 = ({
  value,
  autoCompleteOptions,
  isSearching = false,
  errorMessage = null,
  compact = false,
  starredPlayers = [],
  starredDeltaById,
  onStarredListOpen,
  isStarred,
  onToggleStar,
  onChange,
  onClear,
  onSubmit,
  onPlayerSelect,
  autoFocus = true,
  placeholder,
  ariaLabel,
}: PlayerSearchBarV2Props) => {
  const { t } = useTranslation();
  const theme = useTheme();
  const isDark = theme.palette.mode === "dark";
  const inputRef = useRef<HTMLInputElement>(null);

  // With no text typed, the candidate list shows the ☆-starred players
  // instead of search results; typing replaces them with live matches.
  const displayOptions =
    value.length === 0 ? starredPlayers : autoCompleteOptions;
  // Focus opens the popup whenever ☆ players exist so an empty focused
  // field always lists them. The flag must not depend on the current text:
  // the clear button focuses the input in the same tick as the state
  // update, and MUI's focus handler still reads the previous render's prop.
  const openOnFocus = starredPlayers.length > 0;

  const handleClearClick = useCallback(() => {
    onClear();
    inputRef.current?.focus();
  }, [onClear]);

  const handleFormSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSubmit();
  };

  const handleFormKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (
      event.target !== inputRef.current ||
      event.key !== "Enter" ||
      event.nativeEvent.isComposing
    ) {
      return;
    }

    // Arrow-key navigation sets aria-activedescendant on the input; in
    // that case let the Autocomplete itself select the highlighted option.
    const hasHighlightedOption = Boolean(
      inputRef.current?.getAttribute("aria-activedescendant"),
    );
    if (hasHighlightedOption) {
      return;
    }

    // Plain Enter with candidates on screen selects the top candidate,
    // instead of merely closing the candidate list.
    if (displayOptions.length > 0 && onPlayerSelect) {
      event.preventDefault();
      event.stopPropagation();
      onPlayerSelect(displayOptions[0]);
      return;
    }

    onSubmit();
  };

  const renderInput = useCallback(
    (params: AutocompleteRenderInputParams) => (
      <TextField
        {...params}
        fullWidth
        variant="outlined"
        placeholder={placeholder ?? t("search.placeholder")}
        inputRef={inputRef}
        autoFocus={autoFocus}
        slotProps={{
          ...params.slotProps,
          htmlInput: {
            ...params.slotProps.htmlInput,
            "aria-label": ariaLabel ?? t("search.label"),
            autoComplete: "off",
          },
          input: {
            ...params.slotProps.input,
            startAdornment: (
              <InputAdornment position="start">
                <Box
                  sx={{
                    display: "flex",
                    color: isDark
                      ? designTokens.accent.dark
                      : designTokens.accent.light,
                  }}
                >
                  <Glyph char="$" size="1em" />
                </Box>
              </InputAdornment>
            ),
            endAdornment: value ? (
              <InputAdornment position="end">
                <Tooltip title={t("search.clear")}>
                  <IconButton
                    type="button"
                    onClick={handleClearClick}
                    edge="end"
                    size="small"
                    aria-label={t("search.clear")}
                  >
                    <ClearIconV2 />
                  </IconButton>
                </Tooltip>
              </InputAdornment>
            ) : null,
          },
        }}
        sx={{
          "& .MuiOutlinedInput-root": {
            borderRadius: 0,
            height: compact ? 40 : 48,
            bgcolor: isDark
              ? designTokens.surface.dark
              : designTokens.surface.light,
            caretColor: isDark
              ? designTokens.accent.dark
              : designTokens.accent.light,
            "& fieldset": {
              borderColor: isDark
                ? designTokens.hairline.dark
                : designTokens.hairline.light,
            },
            "&.Mui-focused fieldset": {
              borderColor: isDark
                ? designTokens.accent.dark
                : designTokens.accent.light,
              borderWidth: 1.5,
            },
          },
          "& .MuiOutlinedInput-input": {
            fontSize: compact ? "0.875rem" : "0.9375rem",
            py: compact ? 0.5 : 1,
          },
        }}
      />
    ),
    [ariaLabel, autoFocus, compact, handleClearClick, isDark, placeholder, t, value],
  );

  return (
    <Stack
      component="form"
      onSubmit={handleFormSubmit}
      onKeyDownCapture={handleFormKeyDown}
      sx={{ width: "100%", maxWidth: 584, alignItems: "stretch" }}
    >
      <Autocomplete
        options={displayOptions}
        openOnFocus={openOnFocus}
        onOpen={() => {
          // ☆一覧の表示が最新値取得の契機（検索候補の表示では取得しない）。
          if (value.length === 0) onStarredListOpen?.();
        }}
        // Two players can share a display name, so key the list by player id
        // rather than MUI's default label-based key.
        getOptionKey={(option) =>
          typeof option === "string" ? option : option.id
        }
        getOptionLabel={(option) =>
          typeof option === "string" ? option : option.name
        }
        value={null}
        inputValue={value}
        onInputChange={(_, nextValue, reason) => {
          if (reason === "input") onChange(nextValue);
        }}
        onChange={(_, selectedPlayer) => {
          if (selectedPlayer && typeof selectedPlayer !== "string") {
            onPlayerSelect?.(selectedPlayer);
          }
        }}
        renderInput={renderInput}
        renderOption={(props, option) => (
          <PlayerSearchOptionV2
            key={props.key}
            props={props}
            option={option}
            isDark={isDark}
            isStarred={
              typeof option === "string" ? false : isStarred?.(option.id)
            }
            onToggleStar={onToggleStar}
            delta={
              typeof option === "string"
                ? null
                : (starredDeltaById?.get(option.id) ?? null)
            }
          />
        )}
        loading={isSearching}
        loadingText={
          <Stack direction="row" sx={{ alignItems: "center", gap: 1 }}>
            <SpinnerV2 />
            <span>{t("search.searching")}</span>
          </Stack>
        }
        // MUI suppresses noOptionsText for freeSolo, so render it in the status slot.
        slots={{
          listbox: LoadingListboxV2,
          status: PlayerSearchStatusV2,
        }}
        slotProps={{ popper: { keepMounted: true } }}
        noOptionsText={
          errorMessage ??
          (value.length < 3
            ? t("search.minLength")
            : isSearching
              ? t("search.searching")
              : t("search.noResults"))
        }
        sx={{ width: "100%" }}
        freeSolo
      />

      {/* <Stack
        direction="row"
        spacing={1.5}
        sx={{ mt: 3.5, justifyContent: "center" }}
      >
        <Button type="submit" variant="contained">
          PPHunt 検索
        </Button>
        <Button
          type="button"
          variant="outlined"
          disabled={!value}
          onClick={handleClearClick}
        >
          クリア
        </Button>
      </Stack> */}
    </Stack>
  );
};
