import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown,
  Aperture,
  Camera,
  Columns2,
  Compass,
  Flashlight,
  Grid3x3,
  HardDrive,
  Images,
  Layers,
  Lock,
  Mic,
  MicOff,
  Pause,
  Play,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Timer,
  Video,
  Zap,
  ZapOff,
} from 'lucide-react';
import {
  LiquidGlassButton,
  LiquidGlassSlider,
  LiquidGlassSurface,
  LiquidGlassTuner,
  triggerSubtleHaptic,
} from './components/glass';
import { NothingPresetsSheet } from './components/camera/NothingPresetsSheet';
import { VerlanGalleryModal } from './components/camera/VerlanGalleryModal';
import { ProControlsDrawer } from './components/camera/ProControlsDrawer';
import {
  AudioMeterSnapshot,
  CaptureMode,
  DualCamController,
  DualCamEngineState,
  GridOverlayMode,
  NOTHING_CMF2_PRO_LENS_STOPS,
  OpticalZoomStop,
  PipNormalizedRect,
  SelfTimerSeconds,
  StorageQuotaInfo,
  VerlanMediaItem,
  ViewfinderLayoutMode,
} from './engine/camera';
import {
  NothingCameraPreset,
  buildSignatureNothingPresets,
  deleteCustomPreset,
  loadSavedCustomPresets,
} from './engine/presets';

const VIEWFINDER_MODES: Array<{ id: ViewfinderLayoutMode; label: string }> = [
  { id: 'pip', label: 'PiP Window' },
  { id: 'split', label: 'Split View' },
  { id: 'dual-guide', label: 'Dual Frame' },
  { id: 'cinema-16x9', label: 'Cinema 16:9' },
];

const CAPTURE_MODES: Array<{ id: CaptureMode; label: string }> = [
  { id: 'photo', label: 'Photo' },
  { id: 'video', label: 'Video' },
  { id: 'slow-mo', label: 'Slow-Mo' },
  { id: 'time-lapse', label: 'Time-Lapse' },
];

const LENS_STOPS: OpticalZoomStop[] = [0.5, 1, 2, 5];

function formatDuration(totalSec: number): string {
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const App: React.FC = () => {
  const signaturePresets = useMemo(() => buildSignatureNothingPresets(), []);
  const [presets, setPresets] = useState<NothingCameraPreset[]>(signaturePresets);
  const [activePresetId, setActivePresetId] = useState<string>(signaturePresets[0].id);

  const controllerRef = useRef<DualCamController | null>(null);
  const canvas9x16Ref = useRef<HTMLCanvasElement | null>(null);
  const canvas16x9Ref = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const [engineState, setEngineState] = useState<DualCamEngineState>({
    ready: false,
    permissionError: null,
    concurrentHardwareActive: false,
    singleSensorFallback: false,
    deviceModelLabel: 'Nothing CMF Phone 2 Pro',
    captureMode: 'photo',
    layoutMode: 'pip',
    dualOutputEnabled: true,
    resolutionPreset: '4k30',
    activeLensStop: 1,
    continuousZoom: 1,
    flashMode: 'off',
    ev: 0,
    aeAfLocked: false,
    eisEnabled: true,
    naturalColorCalibration: true,
    lutIntensity: signaturePresets[0].defaultIntensity,
    activePresetName: signaturePresets[0].name,
    swappedFeeds: false,
    recording: false,
    paused: false,
    recordingSeconds: 0,
    countdownRemaining: 0,
    horizonTiltDeg: 0,
  });

  const [galleryItems, setGalleryItems] = useState<VerlanMediaItem[]>([]);
  const [latestThumbUrl, setLatestThumbUrl] = useState<string>('');
  const [storageInfo, setStorageInfo] = useState<StorageQuotaInfo | null>(null);
  const [audioMeter, setAudioMeter] = useState<AudioMeterSnapshot>({
    rms: 0,
    peak: 0,
    db: -60,
    clipping: false,
  });

  // UI Drawers & Overlays
  const [presetsOpen, setPresetsOpen] = useState(false);
  const [proOpen, setProOpen] = useState(false);
  const [tunerOpen, setTunerOpen] = useState(false);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [zoomWheelExpanded, setZoomWheelExpanded] = useState(false);
  const [shutterFlash, setShutterFlash] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Quick Camera Controls
  const [selfTimer, setSelfTimer] = useState<SelfTimerSeconds>(0);
  const [gridMode, setGridMode] = useState<GridOverlayMode>('3x3');
  const [micGain, setMicGain] = useState<number>(1.0);
  const [micMuted, setMicMuted] = useState<boolean>(false);
  const [windFilter, setWindFilter] = useState<boolean>(true);

  // Tap-to-Focus Reticle & Vertical EV Rail
  const [focusReticle, setFocusReticle] = useState<{ xPct: number; yPct: number; visible: boolean }>({
    xPct: 50,
    yPct: 50,
    visible: false,
  });
  const focusHideTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  // Spring-Physics Draggable PiP State + Auto-Docking Vertical Side Toolbar
  const [pipVisualRect, setPipVisualRect] = useState<PipNormalizedRect>({
    x: 0.05,
    y: 0.13,
    w: 0.31,
    h: 0.25,
  });
  const pipTargetRef = useRef<{ x: number; y: number }>({ x: 0.05, y: 0.13 });
  const pipCurrentRef = useRef<{ x: number; y: number; vx: number; vy: number }>({
    x: 0.05,
    y: 0.13,
    vx: 0,
    vy: 0,
  });
  const pipDragRef = useRef<{
    active: boolean;
    pointerId: number;
    startClientX: number;
    startClientY: number;
    originX: number;
    originY: number;
    moved: boolean;
  }>({
    active: false,
    pointerId: -1,
    startClientX: 0,
    startClientY: 0,
    originX: 0.05,
    originY: 0.13,
    moved: false,
  });

  // Automatically dock vertical toolbar opposite the PiP floating window so they never collide
  const toolbarDockedSide: 'left' | 'right' =
    engineState.layoutMode === 'pip' && pipVisualRect.x + pipVisualRect.w * 0.5 > 0.5
      ? 'left'
      : 'right';

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMessage(null), 2300);
  }, []);

  // Mount DualCamController, load custom Nothing presets & persisted gallery
  useEffect(() => {
    const ctrl = new DualCamController();
    controllerRef.current = ctrl;

    ctrl.bindCallbacks({
      onStateChange: (snap) => setEngineState(snap),
      onShutterFlash: () => {
        setShutterFlash(true);
        window.setTimeout(() => setShutterFlash(false), 240);
      },
      onMediaSaved: (item) => {
        setGalleryItems((prev) => [item, ...prev]);
        showToast(
          item.dualOutput
            ? `Saved 9:16 + 16:9 ${item.type === 'photo' ? 'Photos' : 'Videos'} to DCIM/VERLAN`
            : `Saved ${item.type === 'photo' ? 'Photo' : 'Video'} to DCIM/VERLAN`
        );
        void ctrl.queryStorageQuota().then(setStorageInfo);
      },
    });

    if (canvas9x16Ref.current && canvas16x9Ref.current) {
      ctrl.setPipNormalizedRect(pipVisualRect);
      void ctrl.mount(canvas9x16Ref.current, canvas16x9Ref.current, signaturePresets[0].lut);
    }

    // Load saved gallery & custom presets
    void ctrl.storageManager.listCaptures().then(setGalleryItems);
    void ctrl.queryStorageQuota().then(setStorageInfo);
    void loadSavedCustomPresets().then((savedCustom) => {
      if (savedCustom.length > 0) {
        setPresets([...signaturePresets, ...savedCustom]);
      }
    });

    // Live 25fps Audio Meter + Storage Poll
    const meterInterval = window.setInterval(() => {
      setAudioMeter(ctrl.readAudioMeter());
    }, 45);

    const quotaInterval = window.setInterval(() => {
      void ctrl.queryStorageQuota().then(setStorageInfo);
    }, 8000);

    return () => {
      window.clearInterval(meterInterval);
      window.clearInterval(quotaInterval);
      ctrl.dispose();
    };
  }, [signaturePresets, showToast]);

  // Update gallery thumbnail preview URL
  useEffect(() => {
    const newest = galleryItems[0];
    if (!newest || newest.type !== 'photo') {
      setLatestThumbUrl('');
      return;
    }
    const u = URL.createObjectURL(newest.blob9x16);
    setLatestThumbUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [galleryItems]);

  // Damped Spring Physics Loop for Draggable PiP Floating Window
  useEffect(() => {
    let animId = 0;
    const stiffness = 0.24;
    const damping = 0.72;

    const stepSpring = () => {
      const cur = pipCurrentRef.current;
      const tgt = pipTargetRef.current;

      const dx = tgt.x - cur.x;
      const dy = tgt.y - cur.y;

      if (Math.abs(dx) > 0.0004 || Math.abs(dy) > 0.0004 || Math.abs(cur.vx) > 0.0004 || Math.abs(cur.vy) > 0.0004) {
        cur.vx = (cur.vx + dx * stiffness) * damping;
        cur.vy = (cur.vy + dy * stiffness) * damping;
        cur.x += cur.vx;
        cur.y += cur.vy;

        const nextRect: PipNormalizedRect = {
          x: cur.x,
          y: cur.y,
          w: 0.31,
          h: 0.25,
        };
        controllerRef.current?.setPipNormalizedRect(nextRect);
        setPipVisualRect(nextRect);
      }

      animId = requestAnimationFrame(stepSpring);
    };

    animId = requestAnimationFrame(stepSpring);
    return () => cancelAnimationFrame(animId);
  }, []);

  // PiP Drag & Tap-to-Swap Handlers
  const handlePipPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    pipDragRef.current = {
      active: true,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      originX: pipTargetRef.current.x,
      originY: pipTargetRef.current.y,
      moved: false,
    };
  };

  const handlePipPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = pipDragRef.current;
    if (!drag.active || drag.pointerId !== e.pointerId || !stageRef.current) return;
    e.stopPropagation();

    const dxPx = e.clientX - drag.startClientX;
    const dyPx = e.clientY - drag.startClientY;
    if (Math.hypot(dxPx, dyPx) > 7) {
      drag.moved = true;
    }

    const bounds = stageRef.current.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) return;

    const nextX = Math.max(0.03, Math.min(0.66, drag.originX + dxPx / bounds.width));
    const nextY = Math.max(0.10, Math.min(0.56, drag.originY + dyPx / bounds.height));
    pipTargetRef.current = { x: nextX, y: nextY };
  };

  const handlePipPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = pipDragRef.current;
    if (!drag.active || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    drag.active = false;

    if (!drag.moved) {
      // Tap-to-Swap Main and Secondary Cameras instantly!
      void triggerSubtleHaptic(false);
      controllerRef.current?.toggleSwapFeeds();
      showToast('Swapped Main & Secondary Cameras');
    } else {
      // Magnetic edge snap on release for crisp spatial alignment
      const snapX = pipTargetRef.current.x + 0.155 < 0.5 ? 0.045 : 0.645;
      pipTargetRef.current = { x: snapX, y: pipTargetRef.current.y };
      void triggerSubtleHaptic(false);
    }
  };

  // Viewfinder Tap-to-Focus & Double-Tap AE/AF Lock
  const lastTapMsRef = useRef<number>(0);
  const handleStageTap = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!stageRef.current) return;
    const rect = stageRef.current.getBoundingClientRect();
    const normX = Math.max(0.05, Math.min(0.95, (e.clientX - rect.left) / rect.width));
    const normY = Math.max(0.08, Math.min(0.92, (e.clientY - rect.top) / rect.height));

    const now = Date.now();
    const isDoubleTap = now - lastTapMsRef.current < 320;
    lastTapMsRef.current = now;

    const nextLock = isDoubleTap ? !engineState.aeAfLocked : false;
    void triggerSubtleHaptic(isDoubleTap);
    void controllerRef.current?.tapToFocus(normX, normY, nextLock);

    if (isDoubleTap) {
      showToast(nextLock ? 'AE/AF Locked' : 'AE/AF Unlocked');
    }

    setFocusReticle({ xPct: normX * 100, yPct: normY * 100, visible: true });
    if (focusHideTimerRef.current !== null) window.clearTimeout(focusHideTimerRef.current);
    focusHideTimerRef.current = window.setTimeout(() => {
      setFocusReticle((prev) => ({ ...prev, visible: false }));
    }, 3200);
  };

  const handleSelectPreset = useCallback(
    (preset: NothingCameraPreset) => {
      setActivePresetId(preset.id);
      controllerRef.current?.applyLutPreset(preset.name, preset.lut, preset.defaultIntensity);
      showToast(`${preset.name} · ${preset.subtitle}`);
    },
    [showToast]
  );

  const cycleSelfTimer = () => {
    const next: SelfTimerSeconds = selfTimer === 0 ? 3 : selfTimer === 3 ? 10 : 0;
    setSelfTimer(next);
    showToast(next === 0 ? 'Timer Off' : `${next}s Self-Timer`);
  };

  const cycleGridMode = () => {
    const order: GridOverlayMode[] = ['off', '3x3', 'golden', 'level'];
    const next = order[(order.indexOf(gridMode) + 1) % order.length];
    setGridMode(next);
    const names: Record<GridOverlayMode, string> = {
      off: 'Grid Off',
      '3x3': '3x3 Composition Grid',
      golden: 'Golden Ratio Phi Grid',
      level: 'Gyroscope Spirit Level',
    };
    showToast(names[next]);
  };

  const activeLensMeta =
    NOTHING_CMF2_PRO_LENS_STOPS.find((l) => l.stop === engineState.activeLensStop) ||
    NOTHING_CMF2_PRO_LENS_STOPS[1];

  const isVideoFamily = engineState.captureMode !== 'photo';
  const isLevelAligned = Math.abs(engineState.horizonTiltDeg) <= 0.9;

  return (
    <div className="verlan-app-shell">
      {shutterFlash ? <div className="verlan-shutter-flash" /> : null}

      {/* Dual Hardware WebGL2 GPU Viewfinder Stage */}
      <div ref={stageRef} className="verlan-canvas-stage" onClick={handleStageTap}>
        {/* Primary 9:16 Portrait WebGL2 Target */}
        <canvas
          ref={canvas9x16Ref}
          className="verlan-main-canvas"
          style={{
            display: engineState.layoutMode === 'cinema-16x9' ? 'none' : 'block',
          }}
        />

        {/* Simultaneous 16:9 Cinema Landscape WebGL2 Target */}
        <canvas
          ref={canvas16x9Ref}
          className="verlan-main-canvas cinema-mode"
          style={{
            display: engineState.layoutMode === 'cinema-16x9' ? 'block' : 'none',
          }}
        />

        {/* Interactive Draggable Liquid Glass PiP Hit & Chrome Frame */}
        {engineState.layoutMode === 'pip' && (
          <div
            role="button"
            tabIndex={0}
            aria-label="Draggable PiP Camera Window — Drag to Move, Tap to Swap"
            onPointerDown={handlePipPointerDown}
            onPointerMove={handlePipPointerMove}
            onPointerUp={handlePipPointerUp}
            onClick={(e) => e.stopPropagation()}
            style={{
              position: 'absolute',
              left: `${pipVisualRect.x * 100}%`,
              top: `${pipVisualRect.y * 100}%`,
              width: `${pipVisualRect.w * 100}%`,
              height: `${pipVisualRect.h * 100}%`,
              borderRadius: 24,
              cursor: 'grab',
              touchAction: 'none',
              zIndex: 18,
              border: '1.5px solid rgba(255, 255, 255, 0.42)',
              boxShadow:
                '0 14px 32px rgba(0, 0, 0, 0.42), inset 0 1px 1px rgba(255, 255, 255, 0.55)',
              display: 'flex',
              alignItems: 'flex-end',
              justifyContent: 'space-between',
              padding: '6px 9px',
            }}
          >
            <span
              className="verlan-micro"
              style={{
                fontSize: 9.5,
                padding: '2px 7px',
                borderRadius: 999,
                background: 'rgba(0, 0, 0, 0.52)',
                backdropFilter: 'blur(8px)',
              }}
            >
              {engineState.swappedFeeds ? 'Rear' : 'Front'} · Tap Swap
            </span>
          </div>
        )}

        {/* Split View 50/50 Floating Liquid Glass Swap Button */}
        {engineState.layoutMode === 'split' && (
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              position: 'absolute',
              top: '50%',
              left: '50%',
              transform: 'translate(-50%, -50%)',
              zIndex: 20,
            }}
          >
            <LiquidGlassButton
              size="sm"
              onClick={() => {
                controllerRef.current?.toggleSwapFeeds();
                showToast('Swapped Top & Bottom Cameras');
              }}
            >
              <ArrowUpDown size={14} />
              <span>Swap 50/50</span>
            </LiquidGlassButton>
          </div>
        )}

        {/* Dual Frame Guide (9:16 + 16:9 Simultaneous Framing Box) */}
        {engineState.layoutMode === 'dual-guide' && (
          <div className="verlan-dual-guide-box">
            <div
              style={{
                position: 'absolute',
                top: 10,
                left: 12,
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                padding: '4px 10px',
                borderRadius: 999,
                background: 'rgba(0, 0, 0, 0.56)',
                backdropFilter: 'blur(10px)',
                border: '1px solid rgba(100, 210, 255, 0.45)',
              }}
            >
              <Columns2 size={12} color="#64d2ff" />
              <span className="verlan-micro" style={{ color: '#64d2ff' }}>
                16:9 Cinema Frame · Simultaneous Dual Output
              </span>
            </div>
          </div>
        )}

        {/* Rule of Thirds (3x3) or Golden Ratio Phi Composition Grid */}
        {(gridMode === '3x3' || gridMode === 'golden') && (
          <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 12 }}>
            {(gridMode === '3x3' ? [33.333, 66.666] : [38.196, 61.803]).map((pos) => (
              <React.Fragment key={pos}>
                <div
                  style={{
                    position: 'absolute',
                    left: `${pos}%`,
                    top: 0,
                    bottom: 0,
                    width: 1,
                    background: 'rgba(255, 255, 255, 0.22)',
                  }}
                />
                <div
                  style={{
                    position: 'absolute',
                    top: `${pos}%`,
                    left: 0,
                    right: 0,
                    height: 1,
                    background: 'rgba(255, 255, 255, 0.22)',
                  }}
                />
              </React.Fragment>
            ))}
          </div>
        )}

        {/* Gyroscope Spirit Level Horizon Bar */}
        {gridMode === 'level' && (
          <div
            style={{
              position: 'absolute',
              top: '50%',
              left: '50%',
              transform: 'translate(-50%, -50%)',
              pointerEvents: 'none',
              zIndex: 14,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <div
              style={{
                width: 150,
                height: 2,
                background: 'rgba(255,255,255,0.26)',
                position: 'relative',
              }}
            >
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  background: isLevelAligned ? '#30d158' : '#ffd60a',
                  boxShadow: isLevelAligned ? '0 0 12px #30d158' : 'none',
                  transform: `rotate(${-engineState.horizonTiltDeg}deg)`,
                  transition: 'transform 0.08s linear',
                }}
              />
            </div>
            <span
              className="verlan-micro"
              style={{
                fontFamily: 'var(--font-mono)',
                color: isLevelAligned ? '#30d158' : '#ffd60a',
                background: 'rgba(0,0,0,0.52)',
                padding: '2px 8px',
                borderRadius: 999,
              }}
            >
              {engineState.horizonTiltDeg.toFixed(1)}°
            </span>
          </div>
        )}

        {/* Tap-to-Focus Reticle + Quick Vertical EV Exposure Rail */}
        {focusReticle.visible && (
          <>
            <div
              className="verlan-focus-reticle"
              style={{
                left: `${focusReticle.xPct}%`,
                top: `${focusReticle.yPct}%`,
              }}
            >
              {engineState.aeAfLocked ? (
                <div
                  style={{
                    position: 'absolute',
                    top: -22,
                    left: '50%',
                    transform: 'translateX(-50%)',
                    background: '#ffd60a',
                    color: '#000',
                    borderRadius: 999,
                    padding: '1px 7px',
                    fontSize: 9.5,
                    fontWeight: 800,
                    whiteSpace: 'nowrap',
                  }}
                >
                  AE/AF LOCK
                </div>
              ) : null}
            </div>

            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                position: 'absolute',
                left: focusReticle.xPct > 74 ? `${focusReticle.xPct - 15}%` : `${focusReticle.xPct + 11}%`,
                top: `clamp(16%, ${focusReticle.yPct - 12}%, 64%)`,
                zIndex: 26,
              }}
            >
              <LiquidGlassSurface radius={22} padding="2px">
                <LiquidGlassSlider
                  label="EV"
                  orientation="vertical"
                  value={engineState.ev}
                  min={-2.5}
                  max={2.5}
                  step={0.05}
                  decimals={1}
                  onChange={(v) => void controllerRef.current?.setExposureEv(v)}
                />
              </LiquidGlassSurface>
            </div>
          </>
        )}

        {/* Self-Timer Fullscreen Countdown */}
        {engineState.countdownRemaining > 0 && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              zIndex: 45,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'rgba(0,0,0,0.28)',
              pointerEvents: 'none',
            }}
          >
            <LiquidGlassSurface
              radius={999}
              padding="24px 42px"
              style={{ fontSize: 64, fontWeight: 800, fontFamily: 'var(--font-display)' }}
            >
              {engineState.countdownRemaining}
            </LiquidGlassSurface>
          </div>
        )}

        {/* Defensive Camera Permission Card if Blocked */}
        {engineState.permissionError && (
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              position: 'absolute',
              zIndex: 40,
              maxWidth: 340,
              padding: 16,
            }}
          >
            <LiquidGlassSurface
              radius={26}
              padding={20}
              style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, textAlign: 'center' }}
            >
              <Camera size={28} color="#64d2ff" />
              <span className="verlan-title" style={{ fontSize: 16 }}>
                Camera &amp; Optics Access
              </span>
              <span className="verlan-micro" style={{ opacity: 0.78, lineHeight: 1.45 }}>
                {engineState.permissionError}
              </span>
              <LiquidGlassButton
                size="md"
                accent="cyan"
                active
                onClick={() =>
                  void controllerRef.current?.startCameraPipelines(engineState.activeLensStop)
                }
              >
                <RefreshCw size={14} />
                <span>Enable Camera Hardware</span>
              </LiquidGlassButton>
            </LiquidGlassSurface>
          </div>
        )}
      </div>

      {/* TOP SPATIAL HUD: Status Pill, Live Audio Meter, Storage Badge & Optics Tuner */}
      <header
        style={{
          position: 'relative',
          zIndex: 30,
          padding: 'var(--safe-top) var(--safe-right) 8px var(--safe-left)',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          pointerEvents: 'none',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            pointerEvents: 'auto',
          }}
        >
          {/* Brand & Concurrent ISP Pill */}
          <LiquidGlassSurface
            radius={999}
            padding="7px 13px"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}
          >
            <span className="verlan-brand">VERLAN</span>
            <span
              style={{
                width: 7,
                height: 7,
                borderRadius: '50%',
                background: engineState.concurrentHardwareActive ? '#30d158' : '#64d2ff',
                boxShadow: engineState.concurrentHardwareActive
                  ? '0 0 8px #30d158'
                  : '0 0 8px #64d2ff',
              }}
            />
            <span className="verlan-micro" style={{ opacity: 0.82 }}>
              {engineState.concurrentHardwareActive ? 'Dual ISP' : 'Dual Pipe'}
            </span>
          </LiquidGlassSurface>

          {/* Center Recording Timer OR Live Audio + Storage Quota Pill */}
          {engineState.recording ? (
            <LiquidGlassSurface
              active
              tint="rgba(255, 59, 48, 0.28)"
              radius={999}
              padding="6px 14px"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}
            >
              <span className="verlan-rec-dot" />
              <span
                className="verlan-label"
                style={{ fontFamily: 'var(--font-mono)', fontSize: 13 }}
              >
                {formatDuration(engineState.recordingSeconds)}
              </span>
              {engineState.dualOutputEnabled && (
                <span className="verlan-micro" style={{ color: '#64d2ff' }}>
                  9:16+16:9
                </span>
              )}
            </LiquidGlassSurface>
          ) : (
            <LiquidGlassSurface
              radius={999}
              padding="6px 12px"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}
            >
              {/* Live Audio Level Meter */}
              <button
                type="button"
                aria-label="Toggle Microphone Mute"
                onClick={() => {
                  const next = !micMuted;
                  setMicMuted(next);
                  controllerRef.current?.audioMixer.setMuted(next);
                  showToast(next ? 'Microphone Muted' : 'Microphone Active');
                }}
                style={{
                  background: 'none',
                  border: 'none',
                  padding: 0,
                  color: '#fff',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  cursor: 'pointer',
                }}
              >
                {micMuted ? (
                  <MicOff size={13} color="#ff6961" />
                ) : (
                  <Mic size={13} color={audioMeter.clipping ? '#ff3b30' : '#30d158'} />
                )}
                <div
                  style={{
                    width: 28,
                    height: 5,
                    borderRadius: 999,
                    background: 'rgba(255,255,255,0.18)',
                    overflow: 'hidden',
                  }}
                >
                  <div
                    style={{
                      width: `${Math.round(audioMeter.rms * 100)}%`,
                      height: '100%',
                      background: audioMeter.clipping
                        ? '#ff3b30'
                        : 'linear-gradient(90deg, #30d158 0%, #ffd60a 100%)',
                      transition: 'width 0.06s linear',
                    }}
                  />
                </div>
              </button>

              {/* Storage Quota Badge */}
              {storageInfo ? (
                <div
                  onClick={() => setProOpen(true)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    cursor: 'pointer',
                  }}
                >
                  <HardDrive size={12} color="#64d2ff" />
                  <span
                    className="verlan-micro"
                    style={{ fontFamily: 'var(--font-mono)', fontSize: 10 }}
                  >
                    {storageInfo.freeGbFormatted}
                  </span>
                </div>
              ) : null}
            </LiquidGlassSurface>
          )}

          {/* Liquid Glass Optical Tuner Trigger */}
          <LiquidGlassButton
            size="icon"
            onClick={() => setTunerOpen(true)}
            aria-label="Open Liquid Glass Tuner"
          >
            <Sparkles size={17} color="#64d2ff" />
          </LiquidGlassButton>
        </div>

        {/* 4 Interactive Viewfinder Layout Modes Pill */}
        <div
          className="no-scrollbar"
          style={{
            display: 'flex',
            justifyContent: 'center',
            gap: 6,
            overflowX: 'auto',
            pointerEvents: 'auto',
          }}
        >
          {VIEWFINDER_MODES.map((m) => {
            const active = engineState.layoutMode === m.id;
            return (
              <LiquidGlassButton
                key={m.id}
                size="xs"
                active={active}
                accent={active ? 'cyan' : 'default'}
                onClick={() => controllerRef.current?.setLayoutMode(m.id)}
              >
                <span>{m.label}</span>
              </LiquidGlassButton>
            );
          })}
        </div>

        {/* Toast Notification Pill */}
        {toastMessage && (
          <div style={{ display: 'flex', justifyContent: 'center', pointerEvents: 'none' }}>
            <LiquidGlassSurface
              radius={999}
              padding="6px 15px"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              <span className="verlan-label" style={{ fontSize: 11.5 }}>
                {toastMessage}
              </span>
            </LiquidGlassSurface>
          </div>
        )}
      </header>

      {/* FLOATING AUTO-DOCKING VERTICAL LIQUID GLASS SIDE TOOLBAR */}
      <aside
        style={{
          position: 'fixed',
          top: '50%',
          [toolbarDockedSide]: 'var(--safe-right)',
          transform: 'translateY(-54%)',
          zIndex: 28,
          transition: 'left 0.36s cubic-bezier(0.22, 1, 0.36, 1), right 0.36s cubic-bezier(0.22, 1, 0.36, 1)',
        }}
      >
        <LiquidGlassSurface
          radius={999}
          padding="8px 6px"
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 8,
          }}
        >
          {/* Flash / Torch */}
          <LiquidGlassButton
            size="icon"
            active={engineState.flashMode !== 'off'}
            accent={engineState.flashMode !== 'off' ? 'gold' : 'default'}
            aria-label={`Flash ${engineState.flashMode}`}
            onClick={() => {
              void controllerRef.current?.cycleFlashMode().then((mode) => {
                showToast(`Flash: ${mode.toUpperCase()}`);
              });
            }}
          >
            {engineState.flashMode === 'torch' ? (
              <Flashlight size={17} />
            ) : engineState.flashMode === 'off' ? (
              <ZapOff size={17} />
            ) : (
              <Zap size={17} />
            )}
          </LiquidGlassButton>

          {/* Simultaneous Dual Output (9:16 + 16:9) Toggle */}
          <LiquidGlassButton
            size="icon"
            active={engineState.dualOutputEnabled}
            accent={engineState.dualOutputEnabled ? 'emerald' : 'default'}
            aria-label="Toggle Simultaneous 9:16 + 16:9 Dual Output"
            onClick={() => {
              const next = !engineState.dualOutputEnabled;
              controllerRef.current?.setDualOutputEnabled(next);
              showToast(
                next
                  ? 'Dual Output On (9:16 + 16:9 Simultaneous)'
                  : 'Single Aspect Output'
              );
            }}
          >
            <Columns2 size={17} />
          </LiquidGlassButton>

          {/* Self-Timer (Off / 3s / 10s) */}
          <LiquidGlassButton
            size="icon"
            active={selfTimer > 0}
            accent={selfTimer > 0 ? 'gold' : 'default'}
            aria-label="Cycle Self-Timer"
            onClick={cycleSelfTimer}
          >
            {selfTimer > 0 ? (
              <span style={{ fontSize: 11, fontFamily: 'var(--font-mono)' }}>{selfTimer}s</span>
            ) : (
              <Timer size={17} />
            )}
          </LiquidGlassButton>

          {/* Composition Grid & Gyroscope Spirit Level */}
          <LiquidGlassButton
            size="icon"
            active={gridMode !== 'off'}
            accent={gridMode === 'level' ? 'emerald' : 'default'}
            aria-label="Cycle Composition Grid & Spirit Level"
            onClick={cycleGridMode}
          >
            {gridMode === 'level' ? <Compass size={17} /> : <Grid3x3 size={17} />}
          </LiquidGlassButton>

          {/* Nothing Camera Presets & QR LUT Studio */}
          <LiquidGlassButton
            size="icon"
            active={presetsOpen}
            accent="red"
            aria-label="Open Nothing Presets"
            onClick={() => setPresetsOpen(true)}
          >
            <Layers size={17} />
          </LiquidGlassButton>

          {/* Pro Controls & Audio/Bitrate Drawer */}
          <LiquidGlassButton
            size="icon"
            active={proOpen || engineState.aeAfLocked}
            accent={engineState.aeAfLocked ? 'gold' : 'default'}
            aria-label="Open Pro Controls"
            onClick={() => setProOpen(true)}
          >
            {engineState.aeAfLocked ? <Lock size={16} /> : <SlidersHorizontal size={17} />}
          </LiquidGlassButton>
        </LiquidGlassSurface>
      </aside>

      {/* BOTTOM SPATIAL DECK: Active Nothing Preset Chip, Lens Optics Selector, Mode Switcher & Shutter */}
      <footer
        style={{
          position: 'relative',
          zIndex: 30,
          padding: '8px var(--safe-right) var(--safe-bottom) var(--safe-left)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 10,
          pointerEvents: 'none',
        }}
      >
        {/* Active Nothing Preset + Lens Optical Spec Badge */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            pointerEvents: 'auto',
          }}
        >
          <LiquidGlassButton size="xs" onClick={() => setPresetsOpen(true)}>
            <span
              style={{
                width: 7,
                height: 7,
                borderRadius: '50%',
                background: '#d71921',
              }}
            />
            <span>{engineState.activePresetName}</span>
            <span style={{ opacity: 0.65, fontFamily: 'var(--font-mono)' }}>
              {Math.round(engineState.lutIntensity * 100)}%
            </span>
          </LiquidGlassButton>

          <LiquidGlassButton
            size="xs"
            active={zoomWheelExpanded}
            onClick={() => setZoomWheelExpanded((v) => !v)}
          >
            <Aperture size={12} color="#ffd60a" />
            <span>{activeLensMeta.focalEquiv}</span>
            <span style={{ opacity: 0.7 }}>{engineState.continuousZoom.toFixed(1)}x</span>
          </LiquidGlassButton>
        </div>

        {/* Expandable Smooth Liquid Glass Zoom Wheel (0.5x - 10x) */}
        {zoomWheelExpanded && (
          <div style={{ width: 'min(90vw, 340px)', pointerEvents: 'auto' }}>
            <LiquidGlassSurface radius={20} padding="10px 14px">
              <LiquidGlassSlider
                label={`Hybrid Optical Zoom · ${activeLensMeta.specBadge}`}
                value={engineState.continuousZoom}
                min={0.5}
                max={10}
                step={0.1}
                unit="x"
                decimals={1}
                onChange={(z) => void controllerRef.current?.setContinuousZoom(z)}
              />
            </LiquidGlassSurface>
          </div>
        )}

        {/* Nothing CMF Phone 2 Pro Multi-Lens Selector (0.5x, 1x, 2x, 5x) */}
        <LiquidGlassSurface
          radius={999}
          padding="4px 6px"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            pointerEvents: 'auto',
          }}
        >
          {LENS_STOPS.map((stop) => {
            const selected = engineState.activeLensStop === stop;
            return (
              <LiquidGlassButton
                key={stop}
                size="xs"
                active={selected}
                accent={selected ? 'gold' : 'default'}
                style={{ minWidth: 42 }}
                onClick={() => {
                  void controllerRef.current?.selectLensStop(stop);
                  const meta = NOTHING_CMF2_PRO_LENS_STOPS.find((l) => l.stop === stop);
                  if (meta) showToast(`${meta.label} · ${meta.specBadge}`);
                }}
              >
                <span>{selected ? `${engineState.continuousZoom.toFixed(stop === 0.5 ? 1 : 0)}x` : `${stop}`}</span>
              </LiquidGlassButton>
            );
          })}
        </LiquidGlassSurface>

        {/* Camera Mode Switcher (Photo / Video / Slow-Mo / Time-Lapse) */}
        <LiquidGlassSurface
          radius={999}
          padding="4px"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
            pointerEvents: 'auto',
          }}
        >
          {CAPTURE_MODES.map((m) => {
            const active = engineState.captureMode === m.id;
            return (
              <LiquidGlassButton
                key={m.id}
                size="xs"
                active={active}
                accent={active && m.id !== 'photo' ? 'red' : 'default'}
                disabled={engineState.recording}
                onClick={() => controllerRef.current?.setCaptureMode(m.id)}
              >
                <span>{m.label}</span>
              </LiquidGlassButton>
            );
          })}
        </LiquidGlassSurface>

        {/* Shutter Deck: VERLAN Gallery Orb | Liquid Glass Shutter Ring | Pause / Swap */}
        <div
          style={{
            width: 'min(92vw, 360px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingTop: 2,
            pointerEvents: 'auto',
          }}
        >
          {/* In-App VERLAN Dual Gallery Button */}
          <button
            type="button"
            aria-label="Open VERLAN Gallery"
            onClick={() => {
              void triggerSubtleHaptic(false);
              setGalleryOpen(true);
            }}
            className="verlan-btn-press"
            style={{
              width: 52,
              height: 52,
              borderRadius: '50%',
              padding: 0,
              border: '1.5px solid rgba(255, 255, 255, 0.35)',
              background: 'rgba(255, 255, 255, 0.12)',
              backdropFilter: 'blur(14px)',
              overflow: 'hidden',
              cursor: 'pointer',
              position: 'relative',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#fff',
            }}
          >
            {latestThumbUrl ? (
              <img
                src={latestThumbUrl}
                alt="Latest VERLAN Capture"
                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
              />
            ) : galleryItems.length > 0 ? (
              <Video size={20} color="#64d2ff" />
            ) : (
              <Images size={20} />
            )}
            {galleryItems.length > 0 && (
              <span
                style={{
                  position: 'absolute',
                  bottom: 2,
                  right: 4,
                  fontSize: 9,
                  fontWeight: 800,
                  background: 'rgba(0,0,0,0.72)',
                  padding: '0 5px',
                  borderRadius: 999,
                }}
              >
                {galleryItems.length}
              </span>
            )}
          </button>

          {/* Authentic iOS 27 Liquid Glass Shutter Ring */}
          <button
            type="button"
            aria-label={
              engineState.recording
                ? 'Stop Dual Recording'
                : `Capture ${engineState.captureMode}`
            }
            onClick={() => {
              void triggerSubtleHaptic(true);
              void controllerRef.current?.triggerShutter(selfTimer);
            }}
            className="verlan-btn-press"
            style={{
              background: 'transparent',
              border: 'none',
              padding: 0,
              cursor: 'pointer',
            }}
          >
            <LiquidGlassSurface
              interactive
              radius={999}
              padding={7}
              style={{
                width: 80,
                height: 80,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <div
                style={{
                  width: engineState.recording ? 34 : 62,
                  height: engineState.recording ? 34 : 62,
                  borderRadius: engineState.recording ? 10 : 999,
                  background: isVideoFamily
                    ? 'linear-gradient(145deg, #ff453a 0%, #d71921 100%)'
                    : 'linear-gradient(145deg, #ffffff 0%, #e5e5ea 100%)',
                  boxShadow: isVideoFamily
                    ? '0 0 22px rgba(255, 59, 48, 0.65)'
                    : '0 4px 16px rgba(255, 255, 255, 0.35)',
                  transition: 'all 0.24s cubic-bezier(0.22, 1, 0.36, 1)',
                }}
              />
            </LiquidGlassSurface>
          </button>

          {/* Right Action: Pause/Resume during video recording, or Swap Main/Front Feeds */}
          {engineState.recording ? (
            <LiquidGlassButton
              size="icon"
              active={engineState.paused}
              accent={engineState.paused ? 'gold' : 'default'}
              style={{ width: 52, height: 52 }}
              aria-label={engineState.paused ? 'Resume Recording' : 'Pause Recording'}
              onClick={() => {
                controllerRef.current?.togglePauseRecording();
                showToast(engineState.paused ? 'Recording Resumed' : 'Recording Paused');
              }}
            >
              {engineState.paused ? <Play size={20} /> : <Pause size={20} />}
            </LiquidGlassButton>
          ) : (
            <LiquidGlassButton
              size="icon"
              style={{ width: 52, height: 52 }}
              aria-label="Swap Primary and Secondary Cameras"
              onClick={() => {
                controllerRef.current?.toggleSwapFeeds();
                showToast('Swapped Front & Rear Cameras');
              }}
            >
              <RefreshCw size={20} />
            </LiquidGlassButton>
          )}
        </div>
      </footer>

      {/* Nothing Camera Presets & QR Code LUT Studio Sheet */}
      <NothingPresetsSheet
        open={presetsOpen}
        presets={presets}
        activePresetId={activePresetId}
        lutIntensity={engineState.lutIntensity}
        currentLensStop={engineState.activeLensStop}
        currentEv={engineState.ev}
        naturalColor={engineState.naturalColorCalibration}
        onClose={() => setPresetsOpen(false)}
        onSelectPreset={handleSelectPreset}
        onChangeIntensity={(v) => controllerRef.current?.setLutIntensity(v)}
        onAddCustomPreset={(custom) => setPresets((prev) => [...prev, custom])}
        onDeleteCustomPreset={(id) => {
          void deleteCustomPreset(id);
          setPresets((prev) => prev.filter((p) => p.id !== id));
          if (activePresetId === id) {
            handleSelectPreset(signaturePresets[0]);
          }
          showToast('Deleted Custom Preset');
        }}
        grabQrFrame={(canvas) => controllerRef.current?.grabQrScanFrame(canvas) ?? null}
        onToast={showToast}
      />

      {/* Pro Controls & Audio/Resolution Drawer */}
      <ProControlsDrawer
        open={proOpen}
        engineState={engineState}
        micGain={micGain}
        windFilter={windFilter}
        storageInfo={storageInfo}
        onClose={() => setProOpen(false)}
        onSelectResolution={(res) => {
          void controllerRef.current?.setResolutionPreset(res);
          showToast(res === '4k30' ? '4K 30fps · 32 Mbps Pipeline' : '1080p 60fps · 24 Mbps Pipeline');
        }}
        onChangeEv={(ev) => void controllerRef.current?.setExposureEv(ev)}
        onToggleAeAfLock={() => {
          const next = !engineState.aeAfLocked;
          void controllerRef.current?.tapToFocus(0.5, 0.5, next);
          showToast(next ? 'AE/AF Locked' : 'Continuous AE/AF');
        }}
        onToggleEis={() => {
          const next = !engineState.eisEnabled;
          controllerRef.current?.setEisEnabled(next);
          showToast(next ? 'EIS Horizon Stabilization On' : 'EIS Off');
        }}
        onToggleNaturalColor={() => {
          const next = !engineState.naturalColorCalibration;
          controllerRef.current?.setNaturalColorCalibration(next);
          showToast(next ? 'CMF Natural Color On' : 'Raw ISP Color');
        }}
        onChangeMicGain={(g) => {
          setMicGain(g);
          controllerRef.current?.audioMixer.setMicGain(g);
        }}
        onToggleWindFilter={() => {
          const next = !windFilter;
          setWindFilter(next);
          controllerRef.current?.audioMixer.setWindFilter(next);
          showToast(next ? 'Wind Noise Filter Active' : 'Wind Filter Bypassed');
        }}
        onOpenGlassTuner={() => setTunerOpen(true)}
      />

      {/* 6-Parameter Live Glisse Liquid Glass Optical Tuner Sheet */}
      <LiquidGlassTuner open={tunerOpen} onClose={() => setTunerOpen(false)} />

      {/* Side-by-Side Dual-Aspect VERLAN Gallery Modal */}
      <VerlanGalleryModal
        open={galleryOpen}
        items={galleryItems}
        onClose={() => setGalleryOpen(false)}
        onShare={async (item, aspect) => {
          await controllerRef.current?.storageManager.shareCapture(item, aspect);
        }}
        onSaveToPhone={async (item, aspect) => {
          const msg = await controllerRef.current?.storageManager.exportToPhoneGallery(item, aspect);
          if (msg) showToast(msg);
        }}
        onDelete={async (id) => {
          await controllerRef.current?.storageManager.deleteCapture(id);
          setGalleryItems((prev) => prev.filter((i) => i.id !== id));
          showToast('Deleted Capture');
        }}
      />
    </div>
  );
};

export default App;
