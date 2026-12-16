import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SegmentedControl } from 'glisse';
import {
  ArrowUpDown,
  Camera,
  Image as ImageIcon,
  Layers,
  Pause,
  Play,
  RefreshCw,
  Settings,
  Sun,
  Video,
  Zap,
  ZapOff,
} from 'lucide-react';
import { LiquidGlassButton, LiquidGlassSurface, triggerSubtleHaptic } from './components/glass';
import { SettingsSheet } from './components/camera/SettingsSheet';
import { NothingPresetsSheet } from './components/camera/NothingPresetsSheet';
import { VerlanGalleryModal } from './components/camera/VerlanGalleryModal';
import {
  DualCamController,
  DualCamEngineState,
  DualViewMode,
  GridOverlayMode,
  OpticalZoomStop,
  VerlanMediaItem,
} from './engine/camera';
import {
  NothingCameraPreset,
  buildSignatureNothingPresets,
  deleteCustomPreset,
  loadSavedCustomPresets,
} from './engine/presets';

const LENSES: OpticalZoomStop[] = [0.5, 1, 2];

function fmtTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const App: React.FC = () => {
  const signaturePresets = useMemo(() => buildSignatureNothingPresets(), []);
  const [presets, setPresets] = useState<NothingCameraPreset[]>(signaturePresets);
  const [activePresetId, setActivePresetId] = useState(signaturePresets[0].id);

  const controllerRef = useRef<DualCamController | null>(null);
  const viewfinderRef = useRef<HTMLDivElement | null>(null);
  const canvas9x16Ref = useRef<HTMLCanvasElement | null>(null);
  const canvas16x9Ref = useRef<HTMLCanvasElement | null>(null);
  const pipHostRef = useRef<HTMLDivElement | null>(null);
  const mainHostRef = useRef<HTMLDivElement | null>(null);
  const splitTopRef = useRef<HTMLDivElement | null>(null);
  const splitBotRef = useRef<HTMLDivElement | null>(null);

  const [state, setState] = useState<DualCamEngineState>({
    ready: false,
    switchingCamera: false,
    statusMessage: 'Starting camera…',
    permissionError: null,
    facing: 'back',
    captureMode: 'photo',
    dualEnabled: true,
    dualViewMode: 'unified',
    singleAspect: '9:16',
    qualityPreset: '1080p60',
    activeLensStop: 1,
    flashMode: 'off',
    ev: 0,
    naturalColor: true,
    lutIntensity: signaturePresets[0].defaultIntensity,
    activePresetName: signaturePresets[0].name,
    recording: false,
    paused: false,
    recordingSeconds: 0,
  });

  const [gallery, setGallery] = useState<VerlanMediaItem[]>([]);
  const [thumbUrl, setThumbUrl] = useState('');
  const [gridMode, setGridMode] = useState<GridOverlayMode>('off');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [presetsOpen, setPresetsOpen] = useState(false);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [flashBlink, setFlashBlink] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // Swap state for PiP (false = 9:16 main / 16:9 PiP) and Split (false = 16:9 top / 9:16 bottom)
  const [swappedAspects, setSwappedAspects] = useState(false);

  // Draggable PiP position (normalized inside viewfinder)
  const [pipPos, setPipPos] = useState({ x: 14, y: 56 });
  const dragRef = useRef<{
    active: boolean;
    id: number;
    sx: number;
    sy: number;
    ox: number;
    oy: number;
    moved: boolean;
  }>({ active: false, id: -1, sx: 0, sy: 0, ox: 14, oy: 56, moved: false });

  // Tap-to-focus yellow reticle & vertical sun EV slider (fades after 2.5s inactivity)
  const [focus, setFocus] = useState<{ x: number; y: number; show: boolean }>({
    x: 50,
    y: 50,
    show: false,
  });
  const focusTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 1800);
  }, []);

  const resetFocusFadeTimer = useCallback(() => {
    if (focusTimerRef.current !== null) window.clearTimeout(focusTimerRef.current);
    focusTimerRef.current = window.setTimeout(() => {
      setFocus((prev) => ({ ...prev, show: false }));
    }, 2500);
  }, []);

  // Mount controller & pre-allocated WebGL2 canvases once
  useEffect(() => {
    const ctrl = new DualCamController();
    controllerRef.current = ctrl;

    ctrl.bindCallbacks({
      onStateChange: setState,
      onShutterFlash: () => {
        setFlashBlink(true);
        window.setTimeout(() => setFlashBlink(false), 200);
      },
      onMediaSaved: (item) => {
        setGallery((prev) => [item, ...prev]);
        showToast(item.dualOutput ? 'Saved 9:16 + 16:9' : `Saved ${item.aspectLabel}`);
      },
    });

    if (canvas9x16Ref.current && canvas16x9Ref.current) {
      void ctrl.mount(canvas9x16Ref.current, canvas16x9Ref.current, signaturePresets[0].lut);
    }

    void ctrl.storageManager.listCaptures().then(setGallery);
    void loadSavedCustomPresets().then((custom) => {
      if (custom.length > 0) setPresets([...signaturePresets, ...custom]);
    });

    return () => {
      if (focusTimerRef.current !== null) window.clearTimeout(focusTimerRef.current);
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      ctrl.dispose();
    };
  }, [signaturePresets, showToast]);

  // Reparent the exact same pre-allocated WebGL2 canvases into the active viewfinder slot
  // (zero canvas re-creation, zero WebGL context loss, zero copy overhead!)
  useEffect(() => {
    const c9 = canvas9x16Ref.current;
    const c16 = canvas16x9Ref.current;
    if (!c9 || !c16) return;

    const resetCanvasClass = (el: HTMLCanvasElement, visible: boolean) => {
      el.className = `verlan-canvas${state.switchingCamera ? ' verlan-canvas--switching' : ''}${
        visible ? '' : ' verlan-canvas--hidden'
      }`;
    };

    if (!state.dualEnabled) {
      const host = mainHostRef.current;
      if (host) {
        if (c9.parentElement !== host) host.appendChild(c9);
        if (c16.parentElement !== host) host.appendChild(c16);
      }
      resetCanvasClass(c9, state.singleAspect === '9:16');
      resetCanvasClass(c16, state.singleAspect === '16:9');
      return;
    }

    if (state.dualViewMode === 'unified') {
      const host = mainHostRef.current;
      if (host) {
        if (c9.parentElement !== host) host.appendChild(c9);
        if (c16.parentElement !== host) host.appendChild(c16);
      }
      resetCanvasClass(c9, true);
      resetCanvasClass(c16, false);
      return;
    }

    if (state.dualViewMode === 'pip') {
      const mainHost = mainHostRef.current;
      const pipHost = pipHostRef.current;
      const primary = swappedAspects ? c16 : c9;
      const secondary = swappedAspects ? c9 : c16;
      if (mainHost && primary.parentElement !== mainHost) mainHost.appendChild(primary);
      if (pipHost && secondary.parentElement !== pipHost) pipHost.appendChild(secondary);
      resetCanvasClass(primary, true);
      resetCanvasClass(secondary, true);
      return;
    }

    if (state.dualViewMode === 'split') {
      const topHost = splitTopRef.current;
      const botHost = splitBotRef.current;
      const topCanvas = swappedAspects ? c9 : c16;
      const botCanvas = swappedAspects ? c16 : c9;
      if (topHost && topCanvas.parentElement !== topHost) topHost.appendChild(topCanvas);
      if (botHost && botCanvas.parentElement !== botHost) botHost.appendChild(botCanvas);
      resetCanvasClass(topCanvas, true);
      resetCanvasClass(botCanvas, true);
    }
  }, [state.dualEnabled, state.dualViewMode, state.singleAspect, state.switchingCamera, swappedAspects]);

  // Gallery thumbnail URL with immediate revoke cleanup
  useEffect(() => {
    const newest = gallery[0];
    const blob = newest?.type === 'photo' ? newest.blob9x16 || newest.blob16x9 : undefined;
    if (!blob) {
      setThumbUrl('');
      return;
    }
    const url = URL.createObjectURL(blob);
    setThumbUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [gallery]);

  // Viewfinder tap-to-focus + sun EV slider
  const handleViewfinderTap = (e: React.MouseEvent<HTMLDivElement>) => {
    const box = viewfinderRef.current;
    if (!box) return;
    const rect = box.getBoundingClientRect();
    const nx = Math.max(0.08, Math.min(0.92, (e.clientX - rect.left) / rect.width));
    const ny = Math.max(0.12, Math.min(0.88, (e.clientY - rect.top) / rect.height));
    setFocus({ x: nx * 100, y: ny * 100, show: true });
    resetFocusFadeTimer();
    void triggerSubtleHaptic(false);
    void controllerRef.current?.tapToFocus(nx, ny);
  };

  // Draggable PiP handlers + tap-to-swap
  const onPipDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      active: true,
      id: e.pointerId,
      sx: e.clientX,
      sy: e.clientY,
      ox: pipPos.x,
      oy: pipPos.y,
      moved: false,
    };
  };

  const onPipMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d.active || d.id !== e.pointerId || !viewfinderRef.current) return;
    e.stopPropagation();
    const dx = e.clientX - d.sx;
    const dy = e.clientY - d.sy;
    if (Math.hypot(dx, dy) > 6) d.moved = true;

    const bounds = viewfinderRef.current.getBoundingClientRect();
    const pipW = swappedAspects ? 96 : 144;
    const pipH = swappedAspects ? 168 : 82;
    setPipPos({
      x: Math.max(8, Math.min(bounds.width - pipW - 8, d.ox + dx)),
      y: Math.max(52, Math.min(bounds.height - pipH - 10, d.oy + dy)),
    });
  };

  const onPipUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d.active || d.id !== e.pointerId) return;
    e.stopPropagation();
    d.active = false;
    if (!d.moved) {
      void triggerSubtleHaptic(false);
      setSwappedAspects((v) => !v);
    }
  };

  const evPct = ((state.ev + 2.0) / 4.0) * 100;
  const pipWidth = swappedAspects ? 96 : 144;
  const pipHeight = swappedAspects ? 168 : 82;

  return (
    <div className="verlan-shell">
      {flashBlink && <div className="verlan-flash" />}

      {/* 1. TOP BAR (Single Clean Row, 56px) */}
      <header className="verlan-topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <LiquidGlassButton
            size="icon"
            active={state.flashMode !== 'off'}
            aria-label="Flash"
            onClick={() => {
              void controllerRef.current?.cycleFlash().then((m) => showToast(`Flash ${m.toUpperCase()}`));
            }}
          >
            {state.flashMode === 'off' ? <ZapOff size={17} /> : <Zap size={17} />}
          </LiquidGlassButton>
          <span className="verlan-brand">VERLAN</span>
        </div>

        <LiquidGlassButton
          size="sm"
          active={state.dualEnabled}
          disabled={state.recording}
          onClick={() => controllerRef.current?.toggleDualEnabled()}
        >
          <span>{state.dualEnabled ? 'Dual: ON' : 'Dual: OFF'}</span>
        </LiquidGlassButton>

        <LiquidGlassButton
          size="icon"
          aria-label="Settings"
          onClick={() => setSettingsOpen(true)}
        >
          <Settings size={18} />
        </LiquidGlassButton>
      </header>

      {/* 2. CENTER VIEWFINDER (flex: 1, Clean Edge-to-Edge Live GPU Canvas + Glisse Backdrop) */}
      <main
        ref={viewfinderRef}
        data-glisse-backdrop
        className="verlan-viewfinder"
        onClick={handleViewfinderTap}
      >
        {/* Primary Canvas Host (Unified, PiP background, and Single aspect mode) */}
        <div
          ref={mainHostRef}
          style={{
            position: 'absolute',
            inset: 0,
            display: state.dualEnabled && state.dualViewMode === 'split' ? 'none' : 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: '#000',
          }}
        >
          <canvas ref={canvas9x16Ref} className="verlan-canvas" />
          <canvas ref={canvas16x9Ref} className="verlan-canvas verlan-canvas--hidden" />
        </div>

        {/* Split 50/50 Top & Bottom View */}
        {state.dualEnabled && state.dualViewMode === 'split' && (
          <div className="verlan-split-wrap">
            <div ref={splitTopRef} className="verlan-split-slot">
              <span className="verlan-guide-tag verlan-guide-tag--yellow" style={{ top: 52 }}>
                {swappedAspects ? '9:16' : '16:9'}
              </span>
            </div>
            <div className="verlan-split-divider">
              <div
                onClick={(e) => e.stopPropagation()}
                style={{
                  position: 'absolute',
                  top: '50%',
                  left: '50%',
                  transform: 'translate(-50%, -50%)',
                }}
              >
                <LiquidGlassButton
                  size="xs"
                  onClick={() => setSwappedAspects((v) => !v)}
                  aria-label="Swap"
                >
                  <ArrowUpDown size={13} />
                  <span>Swap</span>
                </LiquidGlassButton>
              </div>
            </div>
            <div ref={splitBotRef} className="verlan-split-slot">
              <span className="verlan-guide-tag">
                {swappedAspects ? '16:9' : '9:16'}
              </span>
            </div>
          </div>
        )}

        {/* Draggable Rounded PiP Window */}
        {state.dualEnabled && state.dualViewMode === 'pip' && (
          <div
            ref={pipHostRef}
            className="verlan-pip-window"
            style={{
              left: pipPos.x,
              top: pipPos.y,
              width: pipWidth,
              height: pipHeight,
            }}
            onPointerDown={onPipDown}
            onPointerMove={onPipMove}
            onPointerUp={onPipUp}
            onClick={(e) => e.stopPropagation()}
          >
            <span className="verlan-guide-tag verlan-guide-tag--yellow">
              {swappedAspects ? '9:16' : '16:9'}
            </span>
          </div>
        )}

        {/* Unified Simultaneous Framing Guides (9:16 + 16:9) */}
        {state.dualEnabled && state.dualViewMode === 'unified' && (
          <>
            <div className="verlan-guide-9x16">
              <span className="verlan-guide-tag">9:16</span>
            </div>
            <div className="verlan-guide-16x9">
              <span className="verlan-guide-tag verlan-guide-tag--yellow">16:9</span>
            </div>
          </>
        )}

        {/* Composition Grid */}
        {gridMode !== 'off' && (
          <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 11 }}>
            {(gridMode === '3x3' ? [33.33, 66.66] : [38.2, 61.8]).map((p) => (
              <React.Fragment key={p}>
                <div
                  style={{
                    position: 'absolute',
                    left: `${p}%`,
                    top: 0,
                    bottom: 0,
                    width: 1,
                    background: 'rgba(255,255,255,0.22)',
                  }}
                />
                <div
                  style={{
                    position: 'absolute',
                    top: `${p}%`,
                    left: 0,
                    right: 0,
                    height: 1,
                    background: 'rgba(255,255,255,0.22)',
                  }}
                />
              </React.Fragment>
            ))}
          </div>
        )}

        {/* Top Inside-Viewfinder Mode Pill OR Recording Timer */}
        {state.recording ? (
          <div className="verlan-rec-pill" onClick={(e) => e.stopPropagation()}>
            <span className="verlan-rec-dot" />
            <span>{fmtTime(state.recordingSeconds)}</span>
          </div>
        ) : (
          <div
            className="verlan-subpill"
            onClick={(e) => e.stopPropagation()}
          >
            {state.dualEnabled ? (
              <SegmentedControl
                size="sm"
                value={state.dualViewMode}
                onValueChange={(v) => controllerRef.current?.setDualViewMode(v as DualViewMode)}
                items={[
                  { value: 'unified', label: 'Unified' },
                  { value: 'pip', label: 'PiP' },
                  { value: 'split', label: 'Split' },
                ]}
              />
            ) : (
              <SegmentedControl
                size="sm"
                value={state.singleAspect}
                onValueChange={(v) =>
                  controllerRef.current?.setSingleAspect(v as '9:16' | '16:9')
                }
                items={[
                  { value: '9:16', label: '9:16' },
                  { value: '16:9', label: '16:9' },
                ]}
              />
            )}
          </div>
        )}

        {/* Tap-to-Focus Yellow Reticle + Vertical Sun Exposure Slider */}
        {focus.show && (
          <>
            <div
              className="verlan-focus-box"
              style={{ left: `${focus.x}%`, top: `${focus.y}%` }}
            />
            <div
              className="verlan-ev-rail"
              style={{
                left: focus.x > 74 ? `${focus.x - 16}%` : `${focus.x + 11}%`,
                top: `clamp(16%, ${focus.y - 12}%, 60%)`,
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="verlan-ev-track">
                <div className="verlan-ev-bar" />
                <div className="verlan-ev-fill" style={{ height: `${evPct}%` }} />
                <input
                  type="range"
                  aria-label="Exposure"
                  className="verlan-ev-input"
                  min={-2}
                  max={2}
                  step={0.1}
                  value={state.ev}
                  onChange={(e) => {
                    resetFocusFadeTimer();
                    controllerRef.current?.setEv(parseFloat(e.target.value));
                  }}
                />
                <div className="verlan-ev-knob" style={{ bottom: `calc(${evPct}% - 11px)` }}>
                  <Sun size={12} />
                </div>
              </div>
            </div>
          </>
        )}

        {/* Minimal Toast */}
        {toast && <div className="verlan-toast ios-glass">{toast}</div>}

        {/* Camera Starting Status Indicator */}
        {!state.ready && !state.permissionError && state.statusMessage && (
          <div
            style={{ position: 'relative', zIndex: 28, pointerEvents: 'none' }}
          >
            <LiquidGlassSurface
              radius={999}
              padding="8px 16px"
              style={{ fontSize: 13, fontWeight: 700 }}
            >
              {state.statusMessage}
            </LiquidGlassSurface>
          </div>
        )}

        {/* Clear Camera Error Feedback & Retry Button */}
        {state.permissionError && (
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ position: 'relative', zIndex: 30, padding: 16, maxWidth: 320 }}
          >
            <LiquidGlassSurface
              sheet
              radius={22}
              padding={20}
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 12,
                textAlign: 'center',
              }}
            >
              <Camera size={28} color="#f5c518" />
              <span style={{ fontSize: 15, fontWeight: 800 }}>Camera Unavailable</span>
              <span
                style={{
                  fontSize: 12.5,
                  lineHeight: 1.4,
                  color: 'rgba(255,255,255,0.82)',
                }}
              >
                {state.permissionError}
              </span>
              <LiquidGlassButton
                size="md"
                active
                onClick={() => controllerRef.current?.retryCamera()}
              >
                <RefreshCw size={14} />
                <span>Retry</span>
              </LiquidGlassButton>
            </LiquidGlassSurface>
          </div>
        )}
      </main>

      {/* 3. BOTTOM 3-TIER iOS CAMERA CONTROL DECK */}
      <footer className="verlan-deck">
        {/* Row 1: Lenses (0.5x, 1x, 2x) + Presets */}
        <div className="verlan-deck-row1">
          <div
            className="ios-glass"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 2,
              padding: 3,
              borderRadius: 999,
            }}
          >
            {LENSES.map((stop) => {
              const active = state.facing === 'back' && state.activeLensStop === stop;
              return (
                <LiquidGlassButton
                  key={stop}
                  size="xs"
                  active={active}
                  style={{
                    minWidth: 42,
                    border: 'none',
                    boxShadow: 'none',
                    background: active ? 'rgba(245, 197, 24, 0.24)' : 'transparent',
                  }}
                  onClick={() => void controllerRef.current?.selectLensStop(stop)}
                >
                  {stop === 0.5 ? '.5x' : `${stop}x`}
                </LiquidGlassButton>
              );
            })}
          </div>

          <LiquidGlassButton
            size="sm"
            active={presetsOpen}
            onClick={() => setPresetsOpen(true)}
          >
            <Layers size={14} />
            <span>Presets</span>
          </LiquidGlassButton>
        </div>

        {/* Row 2: Mode Selector (PHOTO | VIDEO) */}
        <div className="verlan-deck-row2">
          <button
            type="button"
            className={`verlan-mode-tab${state.captureMode === 'photo' ? ' verlan-mode-tab--active' : ''}`}
            disabled={state.recording}
            onClick={() => {
              void triggerSubtleHaptic(false);
              controllerRef.current?.setCaptureMode('photo');
            }}
          >
            PHOTO
          </button>
          <button
            type="button"
            className={`verlan-mode-tab${state.captureMode === 'video' ? ' verlan-mode-tab--active' : ''}`}
            disabled={state.recording}
            onClick={() => {
              void triggerSubtleHaptic(false);
              controllerRef.current?.setCaptureMode('video');
            }}
          >
            VIDEO
          </button>
        </div>

        {/* Row 3: Gallery | Shutter / Record (+ Pause) | Flip Camera */}
        <div className="verlan-deck-row3">
          <button
            type="button"
            className="verlan-gallery-thumb"
            aria-label="Gallery"
            onClick={() => {
              void triggerSubtleHaptic(false);
              setGalleryOpen(true);
            }}
          >
            {thumbUrl ? (
              <img
                src={thumbUrl}
                alt="Gallery"
                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
              />
            ) : gallery[0]?.type === 'video' ? (
              <Video size={20} color="#f5c518" />
            ) : (
              <ImageIcon size={20} />
            )}
          </button>

          <button
            type="button"
            className="verlan-shutter-ring"
            aria-label={state.recording ? 'Stop' : state.captureMode === 'photo' ? 'Shutter' : 'Record'}
            onClick={() => {
              void triggerSubtleHaptic(true);
              void controllerRef.current?.triggerShutter();
            }}
          >
            <div
              className={`verlan-shutter-core${
                state.captureMode === 'video' ? ' verlan-shutter-core--video' : ''
              }${state.recording ? ' verlan-shutter-core--recording' : ''}`}
            />
          </button>

          {state.recording ? (
            <LiquidGlassButton
              size="icon"
              className="verlan-circle-action"
              active={state.paused}
              aria-label={state.paused ? 'Resume' : 'Pause'}
              onClick={() => controllerRef.current?.togglePauseRecording()}
            >
              {state.paused ? <Play size={20} /> : <Pause size={20} />}
            </LiquidGlassButton>
          ) : (
            <LiquidGlassButton
              size="icon"
              className="verlan-circle-action"
              aria-label="Flip"
              onClick={() => void controllerRef.current?.flipCamera()}
            >
              <RefreshCw size={20} />
            </LiquidGlassButton>
          )}
        </div>
      </footer>

      {/* Smoked Glass Sheets */}
      <SettingsSheet
        open={settingsOpen}
        qualityPreset={state.qualityPreset}
        gridMode={gridMode}
        naturalColor={state.naturalColor}
        onClose={() => setSettingsOpen(false)}
        onSelectQuality={(q) => void controllerRef.current?.setQualityPreset(q)}
        onSelectGrid={setGridMode}
        onToggleNaturalColor={() => controllerRef.current?.setNaturalColor(!state.naturalColor)}
      />

      <NothingPresetsSheet
        open={presetsOpen}
        presets={presets}
        activePresetId={activePresetId}
        lutIntensity={state.lutIntensity}
        currentLensStop={state.activeLensStop}
        currentEv={state.ev}
        naturalColor={state.naturalColor}
        onClose={() => setPresetsOpen(false)}
        onSelectPreset={(preset) => {
          setActivePresetId(preset.id);
          controllerRef.current?.applyLut(preset.name, preset.lut, preset.defaultIntensity);
        }}
        onChangeIntensity={(v) => controllerRef.current?.setLutIntensity(v)}
        onAddCustomPreset={(custom) => setPresets((prev) => [...prev, custom])}
        onDeleteCustomPreset={(id) => {
          void deleteCustomPreset(id);
          setPresets((prev) => prev.filter((p) => p.id !== id));
          if (activePresetId === id) {
            setActivePresetId(signaturePresets[0].id);
            controllerRef.current?.applyLut(
              signaturePresets[0].name,
              signaturePresets[0].lut,
              signaturePresets[0].defaultIntensity
            );
          }
        }}
        grabQrFrame={(canvas) => controllerRef.current?.grabQrScanFrame(canvas) ?? null}
        onToast={showToast}
      />

      <VerlanGalleryModal
        open={galleryOpen}
        items={gallery}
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
          setGallery((prev) => prev.filter((i) => i.id !== id));
        }}
      />
    </div>
  );
};

export default App;
