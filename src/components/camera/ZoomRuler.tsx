import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Glass } from 'glisse';
import { triggerSubtleHaptic } from '../glass';
import type { VerifiedLensStop, ZoomRulerScaleConfig } from '../../engine/camera';

export interface ZoomRulerProps {
  facing: 'back' | 'front';
  currentZoom: number;
  scale: ZoomRulerScaleConfig;
  expanded: boolean;
  onExpandedChange: (open: boolean) => void;
  onZoomChange: (zoom: number, immediate: boolean) => void;
  onZoomGestureEnd: () => void;
  onToggleFrontFraming: () => void;
}

function formatZoomBadge(z: number): string {
  const rounded1 = Math.round(z * 10) / 10;
  if (Math.abs(rounded1 - Math.round(rounded1)) < 0.04) {
    return `${Math.round(rounded1)}×`;
  }
  return `${rounded1.toFixed(1)}×`;
}

function formatStopLabel(z: number): string {
  if (z < 1) return z.toFixed(1);
  if (Math.abs(z - Math.round(z)) < 0.05) return String(Math.round(z));
  return z.toFixed(1);
}

/**
 * Piecewise-linear mapping between zoom value and normalized [0..1] horizontal ruler coordinate.
 * Gives each major stop visually balanced spacing just like the Nothing Camera reference ruler.
 */
function zoomToNormalizedPosition(zoom: number, majors: number[]): number {
  if (majors.length <= 1) return 0.5;
  if (zoom <= majors[0]) return 0;
  const lastIdx = majors.length - 1;
  if (zoom >= majors[lastIdx]) return 1;

  for (let i = 0; i < lastIdx; i++) {
    const a = majors[i];
    const b = majors[i + 1];
    if (zoom >= a && zoom <= b) {
      const localT = (zoom - a) / Math.max(0.001, b - a);
      return (i + localT) / lastIdx;
    }
  }
  return 0;
}

function normalizedPositionToZoom(norm: number, majors: number[]): number {
  if (majors.length === 0) return 1;
  if (majors.length === 1) return majors[0];
  const clamped = Math.max(0, Math.min(1, norm));
  const lastIdx = majors.length - 1;
  const scaled = clamped * lastIdx;
  const idx = Math.min(lastIdx - 1, Math.floor(scaled));
  const frac = scaled - idx;
  const raw = majors[idx] + frac * (majors[idx + 1] - majors[idx]);

  // Magnetic snap near physical / integer major stops within 1.4% ruler distance
  for (let i = 0; i <= lastIdx; i++) {
    const stopNorm = i / lastIdx;
    if (Math.abs(clamped - stopNorm) < 0.013) {
      return majors[i];
    }
  }
  return Math.round(raw * 10) / 10;
}

export const ZoomRuler: React.FC<ZoomRulerProps> = ({
  facing,
  currentZoom,
  scale,
  expanded,
  onExpandedChange,
  onZoomChange,
  onZoomGestureEnd,
  onToggleFrontFraming,
}) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const autoCollapseTimerRef = useRef<number | null>(null);
  const draggingRef = useRef(false);
  const lastDetentRef = useRef<number>(currentZoom);
  const [pillSwipeStart, setPillSwipeStart] = useState<number | null>(null);

  const scheduleAutoCollapse = useCallback(() => {
    if (autoCollapseTimerRef.current !== null) {
      window.clearTimeout(autoCollapseTimerRef.current);
    }
    autoCollapseTimerRef.current = window.setTimeout(() => {
      if (!draggingRef.current) {
        onExpandedChange(false);
      }
    }, 2600);
  }, [onExpandedChange]);

  useEffect(() => {
    if (expanded) {
      scheduleAutoCollapse();
    } else if (autoCollapseTimerRef.current !== null) {
      window.clearTimeout(autoCollapseTimerRef.current);
      autoCollapseTimerRef.current = null;
    }
    return () => {
      if (autoCollapseTimerRef.current !== null) {
        window.clearTimeout(autoCollapseTimerRef.current);
      }
    };
  }, [expanded, scheduleAutoCollapse]);

  // Quick collapsed pill shortcuts (e.g. .6, 1x, 2x, 5x — generated dynamically from hardware)
  const collapsedShortcuts = useMemo(() => {
    const set: number[] = [];
    for (const opt of scale.opticalStops) {
      if (!set.some((v) => Math.abs(v - opt.ratio) < 0.08)) {
        set.push(opt.ratio);
      }
    }
    if (!set.some((v) => Math.abs(v - 2) < 0.15) && scale.maxZoom >= 2) {
      set.push(2);
    }
    if (scale.maxZoom >= 5 && !set.some((v) => Math.abs(v - 5) < 0.25)) {
      set.push(5);
    }
    return set.sort((a, b) => a - b);
  }, [scale.opticalStops, scale.maxZoom]);

  const activeShortcut = useMemo(() => {
    let best = collapsedShortcuts[0] ?? 1;
    for (const s of collapsedShortcuts) {
      if (currentZoom >= s - 0.04) best = s;
    }
    return best;
  }, [collapsedShortcuts, currentZoom]);

  const updateZoomFromClientX = useCallback(
    (clientX: number, immediate: boolean) => {
      const el = trackRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;
      const norm = (clientX - rect.left) / rect.width;
      const nextZ = normalizedPositionToZoom(norm, scale.majorStops);

      // Subtle haptic tick when crossing a physical optical lens position
      for (const opt of scale.opticalStops) {
        if (
          opt.isPhysicalOptical &&
          Math.abs(nextZ - opt.ratio) < 0.04 &&
          Math.abs(lastDetentRef.current - opt.ratio) >= 0.06
        ) {
          void triggerSubtleHaptic(false);
          lastDetentRef.current = opt.ratio;
          break;
        }
      }
      if (Math.abs(nextZ - lastDetentRef.current) >= 0.15) {
        lastDetentRef.current = nextZ;
      }

      onZoomChange(nextZ, immediate);
    },
    [onZoomChange, scale.majorStops, scale.opticalStops]
  );

  // Reference Image 3: Front Camera 1.2x / 1.0x Framing Pill (hides rear lens shortcuts!)
  if (facing === 'front') {
    return (
      <div
        style={{
          display: 'flex',
          justifyContent: 'center',
          pointerEvents: 'auto',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          aria-label="Toggle Front Selfie Framing"
          onClick={() => {
            void triggerSubtleHaptic(false);
            onToggleFrontFraming();
          }}
          className="verlan-front-zoom-pill"
        >
          <Glass
            variant="clear"
            interactive
            style={{
              borderRadius: 999,
              padding: '6px 14px',
              fontSize: 12.5,
              fontWeight: 800,
              color: '#ffffff',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {formatZoomBadge(currentZoom)}
          </Glass>
        </button>
      </div>
    );
  }

  // Collapsed Rear Optical Lens Shortcut Capsule
  if (!expanded) {
    return (
      <Glass
        variant="clear"
        className="verlan-lens-capsule"
        onClick={(e) => e.stopPropagation()}
        onTouchStart={(e) => {
          if (e.touches.length === 1) {
            setPillSwipeStart(e.touches[0].clientX);
          }
        }}
        onTouchMove={(e) => {
          if (pillSwipeStart !== null && e.touches.length === 1) {
            if (Math.abs(e.touches[0].clientX - pillSwipeStart) > 12) {
              setPillSwipeStart(null);
              onExpandedChange(true);
            }
          }
        }}
        onTouchEnd={() => setPillSwipeStart(null)}
      >
        {collapsedShortcuts.map((stop) => {
          const isCurrentTier = Math.abs(activeShortcut - stop) < 0.04;
          const displayLabel = isCurrentTier
            ? formatZoomBadge(currentZoom)
            : stop < 1
            ? `.${Math.round(stop * 10)}`
            : String(Math.round(stop * 10) / 10);

          return (
            <button
              key={stop}
              type="button"
              className={`verlan-lens-stop-btn${
                isCurrentTier ? ' verlan-lens-stop-btn--active' : ''
              }`}
              onClick={() => {
                void triggerSubtleHaptic(false);
                if (isCurrentTier && Math.abs(currentZoom - stop) < 0.08) {
                  onExpandedChange(true);
                } else {
                  onZoomChange(stop, true);
                }
              }}
            >
              {displayLabel}
            </button>
          );
        })}
      </Glass>
    );
  }

  // Expanded Nothing Camera-Inspired Horizontal Zoom Ruler (Reference Images 1 & 2)
  const majors = scale.majorStops;
  const activeNormPct = zoomToNormalizedPosition(currentZoom, majors) * 100;

  const findVerifiedFocal = (stopRatio: number): VerifiedLensStop | undefined =>
    scale.opticalStops.find(
      (o) => o.isPhysicalOptical && o.verifiedFocalMm && Math.abs(o.ratio - stopRatio) < 0.08
    );

  return (
    <div
      className="verlan-zoom-ruler-band"
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => {
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        draggingRef.current = true;
        if (autoCollapseTimerRef.current !== null) {
          window.clearTimeout(autoCollapseTimerRef.current);
        }
        updateZoomFromClientX(e.clientX, false);
      }}
      onPointerMove={(e) => {
        if (!draggingRef.current) return;
        e.stopPropagation();
        updateZoomFromClientX(e.clientX, false);
      }}
      onPointerUp={(e) => {
        if (!draggingRef.current) return;
        e.stopPropagation();
        draggingRef.current = false;
        updateZoomFromClientX(e.clientX, true);
        onZoomGestureEnd();
        scheduleAutoCollapse();
      }}
      onPointerCancel={() => {
        draggingRef.current = false;
        onZoomGestureEnd();
        scheduleAutoCollapse();
      }}
    >
      <div ref={trackRef} className="verlan-zoom-ruler-track">
        {/* Floating Current-Zoom Indicator Pill + Crimson Vertical Needle */}
        <div
          className="verlan-zoom-needle-group"
          style={{ left: `${activeNormPct}%` }}
        >
          <div className="verlan-zoom-floating-pill">{formatZoomBadge(currentZoom)}</div>
          <div className="verlan-zoom-red-needle" />
        </div>

        {/* Minor Ticks (< barSegmentStartZoom) & Sleek Solid Range Bars (>= barSegmentStartZoom) */}
        {majors.slice(0, -1).map((stopA, idx) => {
          const stopB = majors[idx + 1];
          const leftPct = (idx / (majors.length - 1)) * 100;
          const widthPct = (1 / (majors.length - 1)) * 100;
          const isBarSegment = stopA >= scale.barSegmentStartZoom - 0.01;

          if (isBarSegment) {
            return (
              <div
                key={`bar_${stopA}_${stopB}`}
                className="verlan-zoom-solid-segment"
                style={{
                  left: `calc(${leftPct}% + 6px)`,
                  width: `calc(${widthPct}% - 12px)`,
                }}
              />
            );
          }

          const minorCount = 4;
          return (
            <React.Fragment key={`minors_${stopA}`}>
              {Array.from({ length: minorCount }, (_, mIdx) => {
                const frac = (mIdx + 1) / (minorCount + 1);
                const mPct = leftPct + frac * widthPct;
                return (
                  <div
                    key={mIdx}
                    className="verlan-zoom-minor-tick"
                    style={{ left: `${mPct}%` }}
                  />
                );
              })}
            </React.Fragment>
          );
        })}

        {/* Major Ticks, Zoom Numbers & Verified Equivalent Focal Length Labels (15mm, 24mm, 50mm) */}
        {majors.map((stop, idx) => {
          const posPct = (idx / Math.max(1, majors.length - 1)) * 100;
          const verifiedOpt = findVerifiedFocal(stop);
          const isNearActive = Math.abs(currentZoom - stop) < 0.08;

          return (
            <div
              key={stop}
              className="verlan-zoom-major-group"
              style={{ left: `${posPct}%` }}
              onClick={(e) => {
                e.stopPropagation();
                void triggerSubtleHaptic(false);
                onZoomChange(stop, true);
                scheduleAutoCollapse();
              }}
            >
              <div
                className={`verlan-zoom-major-tick${
                  isNearActive ? ' verlan-zoom-major-tick--active' : ''
                }`}
              />
              <span
                className={`verlan-zoom-major-label${
                  isNearActive ? ' verlan-zoom-major-label--active' : ''
                }`}
              >
                {formatStopLabel(stop)}
              </span>
              {verifiedOpt?.verifiedFocalMm ? (
                <span className="verlan-zoom-focal-mm">{verifiedOpt.verifiedFocalMm}mm</span>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
};
