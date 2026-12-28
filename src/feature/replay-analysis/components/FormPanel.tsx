import { memo } from "react";
import {
  Box,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Typography,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import type { FormHand, FormMetrics } from "../lib/formAnalysis";

export interface FormPanelProps {
  formA: FormMetrics;
  formB: FormMetrics;
  nameA: string;
  nameB: string;
}

const NO_VALUE = "—";

const fmt = (
  value: number | null | undefined,
  digits: number,
  signed = false,
): string => {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return NO_VALUE;
  }
  const rounded = Number(value.toFixed(digits));
  const normalized = rounded === 0 ? 0 : rounded;
  return `${signed && normalized > 0 ? "+" : ""}${normalized.toFixed(digits)}`;
};

interface FormRow {
  label: string;
  a: string;
  b: string;
}

/**
 * フォーム比較表（選択区間の中央値、層別なし）。
 * 曖昧語を単独で出さず、方向・角度・肩幅比・体の部位を必ず添える。
 * 肩・肘は推定であることを項目名と注記で明示する。
 * 再生中の再レンダーに巻き込まれないよう memo 化する。
 */
export const FormPanel = memo(function FormPanel({
  formA,
  formB,
  nameA,
  nameB,
}: FormPanelProps) {
  const { t } = useTranslation();

  const yawText = (metrics: FormMetrics): string => {
    const yaw = metrics.headYawDeg;
    if (yaw === null) return NO_VALUE;
    const direction =
      Math.abs(yaw) < 2
        ? t("replay.formAnalysis.yawFront")
        : yaw > 0
          ? t("replay.formAnalysis.yawLeftShoulderForward")
          : t("replay.formAnalysis.yawRightShoulderForward");
    return `${fmt(yaw, 0, true)}° ${direction}`;
  };

  const heightPart = (fromHeadCm: number | null): string => {
    if (fromHeadCm === null) return "";
    if (fromHeadCm > -5) return t("replay.formAnalysis.heightEyeLevel");
    if (fromHeadCm > -14) return t("replay.formAnalysis.heightFaceSide");
    if (fromHeadCm > -23) return t("replay.formAnalysis.heightChinNeck");
    if (fromHeadCm > -35) return t("replay.formAnalysis.heightShoulderLine");
    return t("replay.formAnalysis.heightBelowShoulder");
  };

  const handText = (
    metrics: FormMetrics,
    hand: FormHand,
    pick: (metrics: FormMetrics, hand: FormHand) => string,
  ): string => pick(metrics, hand);

  const bothHands = (
    pick: (metrics: FormMetrics, hand: FormHand) => string,
  ): { a: string; b: string } => ({
    a: `${t("replay.formAnalysis.leftShort")} ${handText(formA, "left", pick)} / ${t("replay.formAnalysis.rightShort")} ${handText(formA, "right", pick)}`,
    b: `${t("replay.formAnalysis.leftShort")} ${handText(formB, "left", pick)} / ${t("replay.formAnalysis.rightShort")} ${handText(formB, "right", pick)}`,
  });

  const rows: FormRow[] = [
    {
      label: t("replay.formAnalysis.bodyDirection"),
      a: yawText(formA),
      b: yawText(formB),
    },
    {
      label: t("replay.formAnalysis.handSeparation"),
      a:
        formA.handSeparationCm === null
          ? NO_VALUE
          : `${fmt(formA.handSeparationCm, 0)}cm / ${fmt(formA.handSeparationShoulderRatio, 2)}${t("replay.formAnalysis.times")}・${t("replay.formAnalysis.outsideShoulder", { cm: fmt(formA.handOutsideShoulderCm, 0, true) })}`,
      b:
        formB.handSeparationCm === null
          ? NO_VALUE
          : `${fmt(formB.handSeparationCm, 0)}cm / ${fmt(formB.handSeparationShoulderRatio, 2)}${t("replay.formAnalysis.times")}・${t("replay.formAnalysis.outsideShoulder", { cm: fmt(formB.handOutsideShoulderCm, 0, true) })}`,
    },
    {
      label: t("replay.formAnalysis.handHeight"),
      ...bothHands(
        (metrics, hand) =>
          `${fmt(metrics.hands[hand].standbyHandHeightFromHeadCm, 0, true)}cm ${heightPart(metrics.hands[hand].standbyHandHeightFromHeadCm)}`,
      ),
    },
    {
      label: t("replay.formAnalysis.handForward"),
      a: `${t("replay.formAnalysis.leftShort")} ${fmt(formA.hands.left.standbyHandForwardFromShoulderCm, 0, true)}cm / ${t("replay.formAnalysis.rightShort")} ${fmt(formA.hands.right.standbyHandForwardFromShoulderCm, 0, true)}cm・${t("replay.formAnalysis.headZ", { cm: fmt(formA.headZCm, 0, true) })}`,
      b: `${t("replay.formAnalysis.leftShort")} ${fmt(formB.hands.left.standbyHandForwardFromShoulderCm, 0, true)}cm / ${t("replay.formAnalysis.rightShort")} ${fmt(formB.hands.right.standbyHandForwardFromShoulderCm, 0, true)}cm・${t("replay.formAnalysis.headZ", { cm: fmt(formB.headZCm, 0, true) })}`,
    },
    {
      label: t("replay.formAnalysis.bladeTilt"),
      ...bothHands((metrics, hand) => {
        const handMetrics = metrics.hands[hand];
        if (handMetrics.bladeTiltFromVerticalDeg === null) return NO_VALUE;
        return t("replay.formAnalysis.bladeTiltValue", {
          tilt: fmt(handMetrics.bladeTiltFromVerticalDeg, 0),
          forward: fmt(handMetrics.bladeForwardTiltDeg, 0, true),
          outward: fmt(handMetrics.bladeOutwardTiltDeg, 0, true),
        });
      }),
    },
    {
      label: t("replay.formAnalysis.elbowEstimated"),
      ...bothHands((metrics, hand) => {
        const angle = metrics.hands[hand].elbowAngleDeg;
        if (angle === null) return NO_VALUE;
        const state =
          angle < 70
            ? t("replay.formAnalysis.elbowFolded")
            : angle > 95
              ? t("replay.formAnalysis.elbowExtended")
              : t("replay.formAnalysis.elbowMid");
        return `${fmt(angle, 0)}° ${state}・${fmt(metrics.hands[hand].shoulderHandDistanceCm, 0)}cm`;
      }),
    },
    {
      label: t("replay.formAnalysis.pivotFrontal"),
      ...bothHands((metrics, hand) => {
        const inward = metrics.hands[hand].frontalPivotInwardCm;
        if (inward === null) return NO_VALUE;
        const side =
          inward >= 0
            ? t("replay.formAnalysis.pivotInward", { cm: fmt(inward, 0) })
            : t("replay.formAnalysis.pivotOutward", { cm: fmt(-inward, 0) });
        return `${side}・${t("replay.formAnalysis.pivotHeightShoulder", {
          cm: fmt(
            metrics.hands[hand].frontalPivotHeightFromShoulderCm,
            0,
            true,
          ),
        })}`;
      }),
    },
    {
      label: t("replay.formAnalysis.pivotSagittal"),
      ...bothHands((metrics, hand) => {
        const forward = metrics.hands[hand].sagittalPivotForwardCm;
        const up = metrics.hands[hand].sagittalPivotUpCm;
        if (forward === null || up === null) return NO_VALUE;
        return t("replay.formAnalysis.pivotSagittalValue", {
          forward: fmt(forward, 0, true),
          up: fmt(up, 0, true),
        });
      }),
    },
    {
      label: t("replay.formAnalysis.trajectoryPlane"),
      a:
        formA.trajectoryPlaneTiltDeg === null
          ? NO_VALUE
          : t("replay.formAnalysis.trajectoryValue", {
              tilt: fmt(formA.trajectoryPlaneTiltDeg, 0),
              x: fmt(formA.trajectoryMajorAxis?.x, 2),
              y: fmt(formA.trajectoryMajorAxis?.y, 2),
              z: fmt(formA.trajectoryMajorAxis?.z, 2),
            }),
      b:
        formB.trajectoryPlaneTiltDeg === null
          ? NO_VALUE
          : t("replay.formAnalysis.trajectoryValue", {
              tilt: fmt(formB.trajectoryPlaneTiltDeg, 0),
              x: fmt(formB.trajectoryMajorAxis?.x, 2),
              y: fmt(formB.trajectoryMajorAxis?.y, 2),
              z: fmt(formB.trajectoryMajorAxis?.z, 2),
            }),
    },
    {
      label: t("replay.formAnalysis.reversal"),
      a: fmt(formA.reversalMinSpeedRatio, 2),
      b: fmt(formB.reversalMinSpeedRatio, 2),
    },
    {
      label: t("replay.formAnalysis.auxiliary"),
      a: t("replay.formAnalysis.auxiliaryValue", {
        center: fmt(formA.centerErrorCm, 0),
        early: fmt(formA.earlyCutMs, 0, true),
        ratio: fmt(formA.tipSpeedPeakMeanRatio, 2),
        head: fmt(formA.headPathPerMinute, 1),
      }),
      b: t("replay.formAnalysis.auxiliaryValue", {
        center: fmt(formB.centerErrorCm, 0),
        early: fmt(formB.earlyCutMs, 0, true),
        ratio: fmt(formB.tipSpeedPeakMeanRatio, 2),
        head: fmt(formB.headPathPerMinute, 1),
      }),
    },
  ];

  return (
    <Box data-testid="form-panel">
      <Typography variant="h6" component="h2" sx={{ mb: 0.5 }}>
        {t("replay.formAnalysis.heading")}
      </Typography>
      <Typography
        variant="caption"
        color="text.secondary"
        sx={{ display: "block", mb: 1 }}
      >
        {t("replay.formAnalysis.note", {
          standbyA: formA.standbyCount,
          standbyB: formB.standbyCount,
          segmentsA: formA.segmentCount,
          segmentsB: formB.segmentCount,
          excludedA:
            formA.pivotExcludedRatio === null
              ? NO_VALUE
              : `${Math.round(formA.pivotExcludedRatio * 100)}%`,
          excludedB:
            formB.pivotExcludedRatio === null
              ? NO_VALUE
              : `${Math.round(formB.pivotExcludedRatio * 100)}%`,
        })}
      </Typography>
      <Box sx={{ overflowX: "auto" }}>
        <Table
          size="small"
          aria-label={t("replay.formAnalysis.heading")}
          sx={{ minWidth: 440, "& td, & th": { fontSize: "0.8rem", px: 1 } }}
        >
          <TableHead>
            <TableRow>
              <TableCell>{t("replay.metrics.metric")}</TableCell>
              <TableCell align="right">A: {nameA}</TableCell>
              <TableCell align="right">B: {nameB}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.label}>
                <TableCell component="th" scope="row">
                  {row.label}
                </TableCell>
                <TableCell align="right">{row.a}</TableCell>
                <TableCell align="right">{row.b}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Box>
    </Box>
  );
});
