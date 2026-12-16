import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { App as CapApp } from '@capacitor/app';
import {
  ArrowUpDown,
  Camera,
  Flashlight,
  Image as ImageIcon,
  Layers,
  Pause,
  Play,
  RefreshCw,
  Settings,
  Sun,
  Timer,
  Video,
  Zap,
  ZapOff,
} from 'lucide-react';
import { LiquidGlassButton, LiquidGlassSurface, triggerSubtleHaptic } from './components/glass';
import { SettingsSheet } from './components/camera/SettingsSheet';
import { NothingPresetsSheet } from './components/camera/NothingPresetsSheet';
import { VerlanGalleryModal } from './components/camera/VerlanGalleryModal';
import {
  CameraAspectRatio,
  DEFAULT_DETECTED_CAPABILITIES,
  DualCamController,
  DualCamEngineState,
  DualViewMode,
  FlashMode,
  GridOverlayMode,
  VerlanMediaItem,
  getAspectDimensions,
} from './engine/camera';
import {
  NothingCameraPreset,
  buildSignatureNothingPresets,
  deleteCustomPreset,
  loadSavedCustomPresets,
} from './engine/presets';

const ASPECT_CYCLE: CameraAspectRatio[] = ['9:16', '3:4', '1:1', '4:3', '16:9'];

const FLASH_LABELS: Record<FlashMode, string> = {
  off: 'Off',
  capture: 'Capture',
  always: 'Always',
  auto: 'Auto',
};

function nextAspect(cur: CameraAspectRatio): CameraAspectRatio {
  return ASPECT_CYCLE[(ASPECT_CYCLE.indexOf(cur) + 1) % ASPECT_CYCLE.length];
}

function fmtTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function computePipSize(aspect: CameraAspectRatio, scale: number): { w: number; h: number } {
  const baseShort = 96 * scale;
  const { numericRatio } = getAspectDimensions(aspect, 100);
  if (numericRatio >= 1) {
    return { w: Math.round(baseShort * numericRatio), h: Math.round(baseShort) };
  }
  return { w: Math.round(baseShort), h: Math.round(baseShort / numericRatio) };
}

export const App: React.FC = () => {
  const signaturePresets = useMemo(() => buildSignatureNothingPresets(), []);
  const [presets, setPresets] = useState<NothingCameraPreset[]>(signaturePresets);
  const [activePresetId, setActivePresetId] = useState(signaturePresets[0].id);

  const controllerRef = useRef<DualCamController | null>(null);
  const viewfinderRef = useRef<HTMLDivElement | null>(null);
  const primaryCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const secondaryCanvasRef = useRef<HTMLCanvasElement | null>(null);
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
    primaryAspect: '9:16',
    secondaryAspect: '16:9',
    videoResolution: '1080p',
    videoFps: 60,
    photoQuality: '12MP',
    photoTimer: 0,
    countdownRemaining: 0,
    hdrEnabled: false,
    activeLensStop: 1,
    continuousZoom: 1,
    pipZoom: 1,
    flashMode: 'off',
    ev: 0,
    naturalColor: true,
    lutIntensity: signaturePresets[0].defaultIntensity,
    activePresetName: signaturePresets[0].name,
    recording: false,
    paused: false,
    recordingSeconds: 0,
    sceneLuminance: 0.5,
    capabilities: { ...DEFAULT_DETECTED_CAPABILITIES },
  });

  const [gallery, setGallery] = useState<VerlanMediaItem[]>([]);
  const [thumbUrl, setThumbUrl] = useState('');
  const [gridMode, setGridMode] = useState<GridOverlayMode>('off');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [presetsOpen, setPresetsOpen] = useState(false);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [zoomSliderOpen, setZoomSliderOpen] = useState(false);
  const [flashBlink, setFlashBlink] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // Swaps which canvas occupies Main vs PiP (or Top vs Bottom in Split)
  const [swappedViews, setSwappedViews] = useState(false);

  // PiP free drag position & pinch-to-zoom state
  const [pipPos, setPipPos] = useState({ x: 14, y: 54 });
  const [pipScale, setPipScale] = useState(1.0);

  const pipTouchRef = useRef<{
    mode: 'none' | 'drag' | 'pinch';
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
    startDist: number;
    startPipZoom: number;
    startPipScale: number;
  }>({
    mode: 'none',
    startX: 0,
    startY: 0,
    origX: 14,
    origY: 54,
    moved: false,
    startDist: 0,
    startPipZoom: 1,
    startPipScale: 1,
  });

  // Main viewfinder two-finger pinch-to-zoom ref
  const mainPinchRef = useRef<{
    active: boolean;
    startDist: number;
    startZoom: number;
  }>({ active: false, startDist: 0, startZoom: 1 });

  // Tap-to-focus yellow reticle & vertical sun EV slider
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
    toastTimerRef.current = window.setTimeout(() => setToast(null), 1900);
  }, []);

  const resetFocusFadeTimer = useCallback(() => {
    if (focusTimerRef.current !== null) window.clearTimeout(focusTimerRef.current);
    focusTimerRef.current = window.setTimeout(() => {
      setFocus((prev) => ({ ...prev, show: false }));
    }, 2500);
  }, []);

  // Keep live modal ref for Android Hardware Back Button & History Popstate Guard
  const modalRef = useRef({ galleryOpen: false, presetsOpen: false, settingsOpen: false });
  useEffect(() => {
    modalRef.current = { galleryOpen, presetsOpen, settingsOpen };
  }, [galleryOpen, presetsOpen, settingsOpen]);

  // Push browser history guard whenever a modal/sheet opens so back gesture closes modal first
  useEffect(() => {
    const anyOpen = galleryOpen || presetsOpen || settingsOpen;
    if (!anyOpen) return;

    window.history.pushState({ verlanModal: true }, '');
    const onPopState = () => {
      if (modalRef.current.galleryOpen) {
        setGalleryOpen(false);
      } else if (modalRef.current.presetsOpen) {
        setPresetsOpen(false);
      } else if (modalRef.current.settingsOpen) {
        setSettingsOpen(false);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [galleryOpen, presetsOpen, settingsOpen]);

  // Native Capacitor Android Back Button Listener (@capacitor/app)
  useEffect(() => {
    let listenerHandle: { remove: () => Promise<void> } | null = null;
    let active = true;

    CapApp.addListener('backButton', () => {
      if (modalRef.current.galleryOpen) {
        setGalleryOpen(false);
        return;
      }
      if (modalRef.current.presetsOpen) {
        setPresetsOpen(false);
        return;
      }
      if (modalRef.current.settingsOpen) {
        setSettingsOpen(false);
        return;
      }
      void CapApp.minimizeApp();
    })
      .then((h) => {
        if (active) listenerHandle = h;
        else void h.remove();
      })
      .catch(() => undefined);

    return () => {
      active = false;
      if (listenerHandle) void listenerHandle.remove();
    };
  }, []);

  // Mount controller & pre-allocated WebGL2 canvases once
  useEffect(() => {
    const ctrl = new DualCamController();
    controllerRef.current = ctrl;

    ctrl.bindCallbacks({
      onStateChange: setState,
      onNotice: showToast,
      onShutterFlash: () => {
        setFlashBlink(true);
        window.setTimeout(() => setFlashBlink(false), 200);
      },
      onMediaSaved: (item) => {
        setGallery((prev) => [item, ...prev]);
        showToast(`Saved ${item.aspectLabel}`);
      },
    });

    if (primaryCanvasRef.current && secondaryCanvasRef.current) {
      void ctrl.mount(
        primaryCanvasRef.current,
        secondaryCanvasRef.current,
        signaturePresets[0].lut
      );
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

  // Reparent pre-allocated WebGL2 canvases into active viewfinder slots with accurate aspect framing
  useEffect(() => {
    const c1 = primaryCanvasRef.current;
    const c2 = secondaryCanvasRef.current;
    if (!c1 || !c2) return;

    const applyStyle = (
      el: HTMLCanvasElement,
      visible: boolean,
      aspect: CameraAspectRatio,
      framedInMainStage: boolean
    ) => {
      if (!visible) {
        el.className = 'verlan-canvas verlan-canvas--hidden';
        el.style.aspectRatio = '';
        return;
      }
      const isFullBleed9x16 = aspect === '9:16' && framedInMainStage;
      el.className = `verlan-canvas${
        framedInMainStage && !isFullBleed9x16 ? ' verlan-canvas--framed' : ''
      }${state.switchingCamera ? ' verlan-canvas--switching' : ''}`;
      el.style.aspectRatio =
        framedInMainStage && !isFullBleed9x16 ? aspect.replace(':', ' / ') : '';
    };

    if (!state.dualEnabled) {
      const host = mainHostRef.current;
      if (host) {
        if (c1.parentElement !== host) host.appendChild(c1);
        if (c2.parentElement !== host) host.appendChild(c2);
      }
      applyStyle(c1, true, state.primaryAspect, true);
      applyStyle(c2, false, state.secondaryAspect, false);
      return;
    }

    if (state.dualViewMode === 'unified') {
      const host = mainHostRef.current;
      if (host) {
        if (c1.parentElement !== host) host.appendChild(c1);
        if (c2.parentElement !== host) host.appendChild(c2);
      }
      // Show full-bleed live feed in Unified mode with dynamic aspect guide boxes overlaid
      c1.className = `verlan-canvas${state.switchingCamera ? ' verlan-canvas--switching' : ''}`;
      c1.style.aspectRatio = '';
      applyStyle(c2, false, state.secondaryAspect, false);
      return;
    }

    if (state.dualViewMode === 'pip') {
      const mainHost = mainHostRef.current;
      const pipHost = pipHostRef.current;
      const bgCanvas = swappedViews ? c2 : c1;
      const fgCanvas = swappedViews ? c1 : c2;
      const bgAspect = swappedViews ? state.secondaryAspect : state.primaryAspect;
      const fgAspect = swappedViews ? state.primaryAspect : state.secondaryAspect;

      if (mainHost && bgCanvas.parentElement !== mainHost) mainHost.appendChild(bgCanvas);
      if (pipHost && fgCanvas.parentElement !== pipHost) pipHost.appendChild(fgCanvas);
      applyStyle(bgCanvas, true, bgAspect, true);
      applyStyle(fgCanvas, true, fgAspect, false);
      return;
    }

    if (state.dualViewMode === 'split') {
      const topHost = splitTopRef.current;
      const botHost = splitBotRef.current;
      const topCanvas = swappedViews ? c1 : c2;
      const botCanvas = swappedViews ? c2 : c1;
      const topAspect = swappedViews ? state.primaryAspect : state.secondaryAspect;
      const botAspect = swappedViews ? state.secondaryAspect : state.primaryAspect;

      if (topHost && topCanvas.parentElement !== topHost) topHost.appendChild(topCanvas);
      if (botHost && botCanvas.parentElement !== botHost) botHost.appendChild(botCanvas);
      applyStyle(topCanvas, true, topAspect, true);
      applyStyle(botCanvas, true, botAspect, true);
    }
  }, [
    state.dualEnabled,
    state.dualViewMode,
    state.primaryAspect,
    state.secondaryAspect,
    state.switchingCamera,
    swappedViews,
  ]);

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

  // Active PiP window dimensions based on PiP aspect ratio + pinch scale
  const activePipAspect = swappedViews ? state.primaryAspect : state.secondaryAspect;
  const { w: pipWidth, h: pipHeight } = computePipSize(activePipAspect, pipScale);

  const clampPipCoords = useCallback(
    (rawX: number, rawY: number, w: number, h: number) => {
      const box = viewfinderRef.current;
      if (!box) return { x: rawX, y: rawY };
      const bounds = box.getBoundingClientRect();
      return {
        x: Math.max(6, Math.min(Math.max(6, bounds.width - w - 6), rawX)),
        y: Math.max(46, Math.min(Math.max(46, bounds.height - h - 8), rawY)),
      };
    },
    []
  );

  // PiP Multi-Touch Drag + Pinch-to-Zoom Handlers
  const handlePipTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (e.touches.length >= 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pipTouchRef.current = {
        ...pipTouchRef.current,
        mode: 'pinch',
        moved: true,
        startDist: Math.max(12, Math.hypot(dx, dy)),
        startPipZoom: state.pipZoom,
        startPipScale: pipScale,
      };
      return;
    }
    if (e.touches.length === 1) {
      pipTouchRef.current = {
        mode: 'drag',
        startX: e.touches[0].clientX,
        startY: e.touches[0].clientY,
        origX: pipPos.x,
        origY: pipPos.y,
        moved: false,
        startDist: 0,
        startPipZoom: state.pipZoom,
        startPipScale: pipScale,
      };
    }
  };

  const handlePipTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const t = pipTouchRef.current;
    if (e.touches.length >= 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.max(12, Math.hypot(dx, dy));
      if (t.mode !== 'pinch') {
        t.mode = 'pinch';
        t.moved = true;
        t.startDist = dist;
        t.startPipZoom = state.pipZoom;
        t.startPipScale = pipScale;
        return;
      }
      const ratio = dist / t.startDist;
      const nextZoom = Math.max(1.0, Math.min(8.0, t.startPipZoom * ratio));
      const nextScale = Math.max(0.8, Math.min(1.55, t.startPipScale * Math.pow(ratio, 0.35)));
      controllerRef.current?.setPipZoom(nextZoom);
      setPipScale(nextScale);
      const sz = computePipSize(activePipAspect, nextScale);
      setPipPos((prev) => clampPipCoords(prev.x, prev.y, sz.w, sz.h));
      return;
    }

    if (t.mode === 'drag' && e.touches.length === 1) {
      const dx = e.touches[0].clientX - t.startX;
      const dy = e.touches[0].clientY - t.startY;
      if (Math.hypot(dx, dy) > 6) t.moved = true;
      setPipPos(clampPipCoords(t.origX + dx, t.origY + dy, pipWidth, pipHeight));
    }
  };

  const handlePipTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const t = pipTouchRef.current;
    if (e.touches.length === 0) {
      if (t.mode === 'drag' && !t.moved) {
        void triggerSubtleHaptic(false);
        setSwappedViews((v) => !v);
      }
      t.mode = 'none';
    }
  };

  // Mouse fallback for desktop testing of PiP drag
  const mouseDragRef = useRef<{ active: boolean; sx: number; sy: number; ox: number; oy: number; moved: boolean }>({
    active: false,
    sx: 0,
    sy: 0,
    ox: 0,
    oy: 0,
    moved: false,
  });

  const handlePipMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    mouseDragRef.current = {
      active: true,
      sx: e.clientX,
      sy: e.clientY,
      ox: pipPos.x,
      oy: pipPos.y,
      moved: false,
    };
    const onMove = (ev: MouseEvent) => {
      const d = mouseDragRef.current;
      if (!d.active) return;
      const dx = ev.clientX - d.sx;
      const dy = ev.clientY - d.sy;
      if (Math.hypot(dx, dy) > 5) d.moved = true;
      setPipPos(clampPipCoords(d.ox + dx, d.oy + dy, pipWidth, pipHeight));
    };
    const onUp = () => {
      const d = mouseDragRef.current;
      d.active = false;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      if (!d.moved) {
        setSwappedViews((v) => !v);
      }
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  // Main Viewfinder Pinch-to-Zoom (up to device maxZoom 10x–20x) + Tap-to-Focus
  const handleStageTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length >= 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      mainPinchRef.current = {
        active: true,
        startDist: Math.max(12, Math.hypot(dx, dy)),
        startZoom: state.continuousZoom,
      };
    }
  };

  const handleStageTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (mainPinchRef.current.active && e.touches.length >= 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.max(12, Math.hypot(dx, dy));
      const ratio = dist / mainPinchRef.current.startDist;
      void controllerRef.current?.setContinuousZoom(mainPinchRef.current.startZoom * ratio);
    }
  };

  const handleStageTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length < 2) {
      mainPinchRef.current.active = false;
    }
  };

  const handleViewfinderTap = (e: React.MouseEvent<HTMLDivElement>) => {
    if (presetsOpen) {
      setPresetsOpen(false);
      return;
    }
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

  const evPct = ((state.ev + 2.0) / 4.0) * 100;
  const availableLenses = state.capabilities.availableStops;

  const renderFlashIcon = () => {
    if (state.flashMode === 'off') return <ZapOff size={15} />;
    if (state.flashMode === 'always') return <Flashlight size={15} />;
    return <Zap size={15} />;
  };

  return (
    <div className="verlan-shell">
      {flashBlink && <div className="verlan-flash" />}

      {/* 1. TOP BAR — Clean, Zero "VERLAN" Text Label */}
      <header className="verlan-topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <LiquidGlassButton
            size="sm"
            active={state.flashMode !== 'off'}
            aria-label={`Flash ${FLASH_LABELS[state.flashMode]}`}
            onClick={() => {
              void controllerRef.current
                ?.cycleFlash()
                .then((m) => showToast(`Flash: ${FLASH_LABELS[m]}`));
            }}
          >
            {renderFlashIcon()}
            <span>{FLASH_LABELS[state.flashMode]}</span>
          </LiquidGlassButton>

          {state.captureMode === 'photo' && state.photoTimer > 0 && (
            <LiquidGlassButton
              size="xs"
              active
              onClick={() => {
                controllerRef.current?.setPhotoTimer(0);
                showToast('Timer Off');
              }}
            >
              <Timer size={12} />
              <span>{state.photoTimer}s</span>
            </LiquidGlassButton>
          )}
        </div>

        <LiquidGlassButton
          size="sm"
          active={state.dualEnabled}
          disabled={state.recording}
          onClick={() => controllerRef.current?.toggleDualEnabled()}
        >
          <span>{state.dualEnabled ? 'Dual: ON' : 'Dual: OFF'}</span>
        </LiquidGlassButton>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {state.hdrEnabled && (
            <span
              style={{
                fontSize: 10.5,
                fontWeight: 800,
                padding: '4px 7px',
                borderRadius: 6,
                background: 'rgba(245, 197, 24, 0.2)',
                border: '1px solid rgba(245, 197, 24, 0.65)',
                color: '#f5c518',
              }}
            >
              HDR
            </span>
          )}
          <LiquidGlassButton
            size="icon"
            aria-label="Settings"
            onClick={() => {
              setPresetsOpen(false);
              setSettingsOpen(true);
            }}
          >
            <Settings size={18} />
          </LiquidGlassButton>
        </div>
      </header>

      {/* 2. CENTER VIEWFINDER (Live WebGL2 GPU Stage + Pinch-to-Zoom) */}
      <main
        ref={viewfinderRef}
        data-glisse-backdrop
        className="verlan-viewfinder"
        onClick={handleViewfinderTap}
        onTouchStart={handleStageTouchStart}
        onTouchMove={handleStageTouchMove}
        onTouchEnd={handleStageTouchEnd}
      >
        {/* Primary Canvas Host */}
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
          <canvas ref={primaryCanvasRef} className="verlan-canvas" />
          <canvas ref={secondaryCanvasRef} className="verlan-canvas verlan-canvas--hidden" />
        </div>

        {/* Split 50/50 Top & Bottom View with Independent Aspect Toggles */}
        {state.dualEnabled && state.dualViewMode === 'split' && (
          <div className="verlan-split-wrap">
            <div ref={splitTopRef} className="verlan-split-slot">
              <button
                type="button"
                className="verlan-guide-tag verlan-guide-tag--yellow"
                style={{ top: 48 }}
                onClick={(e) => {
                  e.stopPropagation();
                  if (swappedViews) {
                    controllerRef.current?.setPrimaryAspect(nextAspect(state.primaryAspect));
                  } else {
                    controllerRef.current?.setSecondaryAspect(nextAspect(state.secondaryAspect));
                  }
                }}
              >
                {swappedViews ? state.primaryAspect : state.secondaryAspect}
              </button>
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
                  onClick={() => setSwappedViews((v) => !v)}
                  aria-label="Swap Split Views"
                >
                  <ArrowUpDown size={13} />
                  <span>Swap</span>
                </LiquidGlassButton>
              </div>
            </div>

            <div ref={splitBotRef} className="verlan-split-slot">
              <button
                type="button"
                className="verlan-guide-tag"
                onClick={(e) => {
                  e.stopPropagation();
                  if (swappedViews) {
                    controllerRef.current?.setSecondaryAspect(nextAspect(state.secondaryAspect));
                  } else {
                    controllerRef.current?.setPrimaryAspect(nextAspect(state.primaryAspect));
                  }
                }}
              >
                {swappedViews ? state.secondaryAspect : state.primaryAspect}
              </button>
            </div>
          </div>
        )}

        {/* Freely Draggable & Pinch-Zoomable PiP Window */}
        {state.dualEnabled && state.dualViewMode === 'pip' && (
          <div
            ref={pipHostRef}
            className="verlan-pip-window"
            style={{
              width: pipWidth,
              height: pipHeight,
              transform: `translate3d(${pipPos.x}px, ${pipPos.y}px, 0)`,
            }}
            onTouchStart={handlePipTouchStart}
            onTouchMove={handlePipTouchMove}
            onTouchEnd={handlePipTouchEnd}
            onMouseDown={handlePipMouseDown}
            onWheel={(e) => {
              e.stopPropagation();
              const delta = e.deltaY < 0 ? 0.2 : -0.2;
              controllerRef.current?.setPipZoom(state.pipZoom + delta);
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="verlan-guide-tag verlan-guide-tag--yellow"
              onTouchStart={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                void triggerSubtleHaptic(false);
                if (swappedViews) {
                  controllerRef.current?.setPrimaryAspect(nextAspect(state.primaryAspect));
                } else {
                  controllerRef.current?.setSecondaryAspect(nextAspect(state.secondaryAspect));
                }
              }}
            >
              {activePipAspect}
            </button>

            {state.pipZoom > 1.04 && (
              <span
                style={{
                  position: 'absolute',
                  bottom: 5,
                  right: 6,
                  padding: '1px 6px',
                  borderRadius: 6,
                  background: 'rgba(0,0,0,0.68)',
                  fontFamily: 'var(--font-mono)',
                  fontSize: 9.5,
                  fontWeight: 700,
                  color: '#ffffff',
                  pointerEvents: 'none',
                }}
              >
                {state.pipZoom.toFixed(1)}x
              </span>
            )}
          </div>
        )}

        {/* Unified Simultaneous Framing Guides with Tappable Independent Aspect Ratios */}
        {state.dualEnabled && state.dualViewMode === 'unified' && (
          <>
            <div
              className="verlan-guide-frame"
              style={{
                height:
                  getAspectDimensions(state.primaryAspect).numericRatio <= 1
                    ? 'calc(100% - 24px)'
                    : 'auto',
                width:
                  getAspectDimensions(state.primaryAspect).numericRatio > 1
                    ? 'calc(100% - 20px)'
                    : 'auto',
                aspectRatio: state.primaryAspect.replace(':', ' / '),
                border: '1.5px solid rgba(255, 255, 255, 0.62)',
              }}
            >
              <button
                type="button"
                className="verlan-guide-tag"
                onClick={(e) => {
                  e.stopPropagation();
                  void triggerSubtleHaptic(false);
                  controllerRef.current?.setPrimaryAspect(nextAspect(state.primaryAspect));
                }}
              >
                Main {state.primaryAspect}
              </button>
            </div>

            <div
              className="verlan-guide-frame"
              style={{
                width:
                  getAspectDimensions(state.secondaryAspect).numericRatio >= 1
                    ? 'calc(100% - 20px)'
                    : 'auto',
                height:
                  getAspectDimensions(state.secondaryAspect).numericRatio < 1
                    ? 'calc(100% - 36px)'
                    : 'auto',
                aspectRatio: state.secondaryAspect.replace(':', ' / '),
                border: '1.5px solid rgba(245, 197, 24, 0.88)',
                zIndex: 13,
              }}
            >
              <button
                type="button"
                className="verlan-guide-tag verlan-guide-tag--yellow"
                onClick={(e) => {
                  e.stopPropagation();
                  void triggerSubtleHaptic(false);
                  controllerRef.current?.setSecondaryAspect(nextAspect(state.secondaryAspect));
                }}
              >
                2nd {state.secondaryAspect}
              </button>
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

        {/* Top Inside-Viewfinder Mode Pill (Direct-Aligned Active Buttons) OR Recording Timer */}
        {state.recording ? (
          <div className="verlan-rec-pill" onClick={(e) => e.stopPropagation()}>
            <span className="verlan-rec-dot" />
            <span>{fmtTime(state.recordingSeconds)}</span>
            <span style={{ fontSize: 10.5, opacity: 0.85 }}>
              {state.videoResolution.toUpperCase()} {state.videoFps}
            </span>
          </div>
        ) : (
          <div
            className="verlan-subpill ios-glass no-scrollbar"
            onClick={(e) => e.stopPropagation()}
          >
            {state.dualEnabled
              ? (['unified', 'pip', 'split'] as DualViewMode[]).map((m) => {
                  const active = state.dualViewMode === m;
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => {
                        void triggerSubtleHaptic(false);
                        controllerRef.current?.setDualViewMode(m);
                      }}
                      style={{
                        height: 26,
                        padding: '0 11px',
                        borderRadius: 999,
                        border: active ? '1px solid rgba(245,197,24,0.8)' : '1px solid transparent',
                        background: active ? 'rgba(245,197,24,0.24)' : 'transparent',
                        color: active ? '#f5c518' : '#ffffff',
                        fontSize: 11.5,
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      {m === 'unified' ? 'Unified' : m === 'pip' ? 'PiP' : 'Split'}
                    </button>
                  );
                })
              : ASPECT_CYCLE.map((a) => {
                  const active = state.primaryAspect === a;
                  return (
                    <button
                      key={a}
                      type="button"
                      onClick={() => {
                        void triggerSubtleHaptic(false);
                        controllerRef.current?.setPrimaryAspect(a);
                      }}
                      style={{
                        height: 26,
                        padding: '0 10px',
                        borderRadius: 999,
                        border: active ? '1px solid rgba(245,197,24,0.8)' : '1px solid transparent',
                        background: active ? 'rgba(245,197,24,0.24)' : 'transparent',
                        color: active ? '#f5c518' : '#ffffff',
                        fontSize: 11.5,
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      {a}
                    </button>
                  );
                })}
          </div>
        )}

        {/* Photo Self-Timer Countdown Overlay */}
        {state.countdownRemaining > 0 && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              zIndex: 35,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'rgba(0,0,0,0.25)',
              pointerEvents: 'none',
            }}
          >
            <div
              className="ios-glass"
              style={{
                width: 96,
                height: 96,
                borderRadius: '50%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: 46,
                fontWeight: 800,
                color: '#f5c518',
              }}
            >
              {state.countdownRemaining}
            </div>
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

        {/* Expandable Smooth Continuous Zoom Rail (0.5x up to 10x–20x) */}
        {zoomSliderOpen && !presetsOpen && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="ios-glass"
            style={{
              position: 'absolute',
              bottom: 12,
              left: '50%',
              transform: 'translateX(-50%)',
              width: 'min(88vw, 310px)',
              padding: '8px 14px',
              borderRadius: 999,
              zIndex: 25,
              display: 'flex',
              alignItems: 'center',
              gap: 10,
            }}
          >
            <span
              style={{
                fontFamily: 'var(--font-mono)',
                fontSize: 11.5,
                fontWeight: 700,
                color: '#f5c518',
                minWidth: 38,
              }}
            >
              {state.continuousZoom.toFixed(1)}x
            </span>
            <input
              type="range"
              aria-label="Camera Zoom"
              className="verlan-range"
              min={state.capabilities.minZoom}
              max={state.capabilities.maxZoom}
              step={0.1}
              value={state.continuousZoom}
              onChange={(e) =>
                void controllerRef.current?.setContinuousZoom(parseFloat(e.target.value))
              }
            />
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5, opacity: 0.7 }}>
              {state.capabilities.maxZoom}x
            </span>
          </div>
        )}

        {/* Minimal Toast */}
        {toast && !zoomSliderOpen && <div className="verlan-toast ios-glass">{toast}</div>}

        {/* Camera Starting Status Indicator */}
        {!state.ready && !state.permissionError && state.statusMessage && (
          <div style={{ position: 'relative', zIndex: 28, pointerEvents: 'none' }}>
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
        {/* Row 1: Dynamic Hardware Lenses (.5x, 1x, 2x, 5x, 10x) + Presets */}
        <div className="verlan-deck-row1">
          <div
            className="ios-glass no-scrollbar"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 2,
              padding: 3,
              borderRadius: 999,
              overflowX: 'auto',
              maxWidth: 'calc(100% - 104px)',
            }}
          >
            {availableLenses.map((stop) => {
              const active = state.activeLensStop === stop;
              const label =
                active && Math.abs(state.continuousZoom - stop) >= 0.15
                  ? `${state.continuousZoom.toFixed(1)}x`
                  : stop === 0.5
                  ? '.5x'
                  : `${stop}x`;
              return (
                <button
                  key={stop}
                  type="button"
                  onClick={() => {
                    void triggerSubtleHaptic(false);
                    if (active) {
                      setZoomSliderOpen((v) => !v);
                    } else {
                      void controllerRef.current?.selectLensStop(stop);
                    }
                  }}
                  style={{
                    minWidth: 38,
                    height: 28,
                    padding: '0 8px',
                    borderRadius: 999,
                    border: active ? '1px solid rgba(245,197,24,0.8)' : '1px solid transparent',
                    background: active ? 'rgba(245, 197, 24, 0.24)' : 'transparent',
                    color: active ? '#f5c518' : '#ffffff',
                    fontSize: 11.5,
                    fontWeight: 800,
                    cursor: 'pointer',
                    flex: '0 0 auto',
                  }}
                >
                  {label}
                </button>
              );
            })}
          </div>

          <LiquidGlassButton
            size="sm"
            active={presetsOpen}
            onClick={() => {
              setZoomSliderOpen(false);
              setPresetsOpen((v) => !v);
            }}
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
              setPresetsOpen(false);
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

      {/* Mode-Separated Photo vs Video Settings Sheet */}
      <SettingsSheet
        open={settingsOpen}
        captureMode={state.captureMode}
        dualEnabled={state.dualEnabled}
        primaryAspect={state.primaryAspect}
        secondaryAspect={state.secondaryAspect}
        videoResolution={state.videoResolution}
        videoFps={state.videoFps}
        photoQuality={state.photoQuality}
        photoTimer={state.photoTimer}
        hdrEnabled={state.hdrEnabled}
        flashMode={state.flashMode}
        ev={state.ev}
        gridMode={gridMode}
        naturalColor={state.naturalColor}
        capabilities={state.capabilities}
        presets={presets}
        activePresetId={activePresetId}
        onClose={() => setSettingsOpen(false)}
        onSelectCaptureMode={(m) => controllerRef.current?.setCaptureMode(m)}
        onSelectVideoResolution={(res) => void controllerRef.current?.setVideoResolution(res)}
        onSelectVideoFps={(fps) => void controllerRef.current?.setVideoFps(fps)}
        onSelectPhotoQuality={(q) => controllerRef.current?.setPhotoQuality(q)}
        onSelectPhotoTimer={(sec) => controllerRef.current?.setPhotoTimer(sec)}
        onSelectPrimaryAspect={(a) => controllerRef.current?.setPrimaryAspect(a)}
        onSelectSecondaryAspect={(a) => controllerRef.current?.setSecondaryAspect(a)}
        onSelectFlashMode={(m) => void controllerRef.current?.setFlashMode(m)}
        onChangeEv={(ev) => controllerRef.current?.setEv(ev)}
        onToggleHdr={() => controllerRef.current?.setHdrEnabled(!state.hdrEnabled)}
        onSelectGrid={setGridMode}
        onToggleNaturalColor={() => controllerRef.current?.setNaturalColor(!state.naturalColor)}
        onSelectPreset={(preset) => {
          setActivePresetId(preset.id);
          controllerRef.current?.applyLut(preset.name, preset.lut, preset.defaultIntensity);
        }}
        onOpenPresetsShelf={() => setPresetsOpen(true)}
      />

      {/* Non-Clipped Docked Presets Shelf */}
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

      {/* Fullscreen Gallery Modal (Handled by Android Back Button) */}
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
