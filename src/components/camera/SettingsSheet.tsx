import React from 'react';
import { Layers, X } from 'lucide-react';
import { triggerSubtleHaptic } from '../glass';
import type {
  CameraAspectRatio,
  CaptureMode,
  DetectedCameraCapabilities,
  FlashMode,
  GridOverlayMode,
  PhotoQualityTier,
  SelfTimerSeconds,
  VideoFrameRateTier,
  VideoResolutionTier,
} from '../../engine/camera';
import type { NothingCameraPreset } from '../../engine/presets';

export interface SettingsSheetProps {
  open: boolean;
  captureMode: CaptureMode;
  dualEnabled: boolean;
  primaryAspect: CameraAspectRatio;
  secondaryAspect: CameraAspectRatio;
  videoResolution: VideoResolutionTier;
  videoFps: VideoFrameRateTier;
  photoQuality: PhotoQualityTier;
  photoTimer: SelfTimerSeconds;
  hdrEnabled: boolean;
  flashMode: FlashMode;
  ev: number;
  gridMode: GridOverlayMode;
  naturalColor: boolean;
  capabilities: DetectedCameraCapabilities;
  presets: NothingCameraPreset[];
  activePresetId: string;
  onClose: () => void;
  onSelectCaptureMode: (mode: CaptureMode) => void;
  onSelectVideoResolution: (res: VideoResolutionTier) => void;
  onSelectVideoFps: (fps: VideoFrameRateTier) => void;
  onSelectPhotoQuality: (q: PhotoQualityTier) => void;
  onSelectPhotoTimer: (sec: SelfTimerSeconds) => void;
  onSelectPrimaryAspect: (aspect: CameraAspectRatio) => void;
  onSelectSecondaryAspect: (aspect: CameraAspectRatio) => void;
  onSelectFlashMode: (mode: FlashMode) => void;
  onChangeEv: (ev: number) => void;
  onToggleHdr: () => void;
  onSelectGrid: (mode: GridOverlayMode) => void;
  onToggleNaturalColor: () => void;
  onSelectPreset: (preset: NothingCameraPreset) => void;
  onOpenPresetsShelf: () => void;
}

const ASPECT_OPTIONS: CameraAspectRatio[] = ['9:16', '3:4', '1:1', '4:3', '16:9'];

const FLASH_ITEMS: Array<{ id: FlashMode; label: string }> = [
  { id: 'off', label: 'Off' },
  { id: 'capture', label: 'Capture' },
  { id: 'always', label: 'Always' },
  { id: 'auto', label: 'Auto' },
];

export const SettingsSheet: React.FC<SettingsSheetProps> = ({
  open,
  captureMode,
  dualEnabled,
  primaryAspect,
  secondaryAspect,
  videoResolution,
  videoFps,
  photoQuality,
  photoTimer,
  hdrEnabled,
  flashMode,
  ev,
  gridMode,
  naturalColor,
  capabilities,
  presets,
  activePresetId,
  onClose,
  onSelectCaptureMode,
  onSelectVideoResolution,
  onSelectVideoFps,
  onSelectPhotoQuality,
  onSelectPhotoTimer,
  onSelectPrimaryAspect,
  onSelectSecondaryAspect,
  onSelectFlashMode,
  onChangeEv,
  onToggleHdr,
  onSelectGrid,
  onToggleNaturalColor,
  onSelectPreset,
  onOpenPresetsShelf,
}) => {
  if (!open) return null;

  const tap = (fn: () => void) => {
    void triggerSubtleHaptic(false);
    fn();
  };

  return (
    <div className="verlan-sheet-backdrop" onClick={onClose}>
      <div
        className="verlan-modal-panel verlan-settings-sheet"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Sheet Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <div style={{ fontSize: 17, fontWeight: 800 }}>
              {captureMode === 'video' ? 'Video Settings' : 'Photo Settings'}
            </div>
            <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.62)', marginTop: 2 }}>
              {capabilities.deviceModel}
            </div>
          </div>
          <button
            type="button"
            className="verlan-icon-close"
            onClick={onClose}
            aria-label="Close Settings"
          >
            <X size={18} />
          </button>
        </div>

        {/* Mode Tab Switcher (Photo Settings vs Video Settings) — Direct Button Highlight */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <button
            type="button"
            className={`verlan-opt-btn${
              captureMode === 'photo' ? ' verlan-opt-btn--active' : ''
            }`}
            onClick={() => tap(() => onSelectCaptureMode('photo'))}
          >
            Photo Controls
          </button>
          <button
            type="button"
            className={`verlan-opt-btn${
              captureMode === 'video' ? ' verlan-opt-btn--active' : ''
            }`}
            onClick={() => tap(() => onSelectCaptureMode('video'))}
          >
            Video Controls
          </button>
        </div>

        {/* MODE-SPECIFIC CONTROLS */}
        {captureMode === 'video' ? (
          <>
            {/* Individual 1080p and 4K Resolution Buttons */}
            <div className="verlan-setting-group">
              <span className="verlan-setting-label">Resolution</span>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <button
                  type="button"
                  className={`verlan-opt-btn${
                    videoResolution === '1080p' ? ' verlan-opt-btn--active' : ''
                  }`}
                  onClick={() => tap(() => onSelectVideoResolution('1080p'))}
                >
                  1080p
                </button>
                <button
                  type="button"
                  disabled={!capabilities.supports4K}
                  className={`verlan-opt-btn${
                    videoResolution === '4k' ? ' verlan-opt-btn--active' : ''
                  }`}
                  onClick={() => tap(() => onSelectVideoResolution('4k'))}
                >
                  4K
                </button>
              </div>
            </div>

            {/* Individual 30fps and 60fps Frame Rate Buttons */}
            <div className="verlan-setting-group">
              <span className="verlan-setting-label">Frame Rate</span>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <button
                  type="button"
                  className={`verlan-opt-btn${
                    videoFps === 30 ? ' verlan-opt-btn--active' : ''
                  }`}
                  onClick={() => tap(() => onSelectVideoFps(30))}
                >
                  30fps
                </button>
                <button
                  type="button"
                  disabled={!capabilities.supports60Fps}
                  className={`verlan-opt-btn${
                    videoFps === 60 ? ' verlan-opt-btn--active' : ''
                  }`}
                  onClick={() => tap(() => onSelectVideoFps(60))}
                >
                  60fps
                </button>
              </div>
            </div>
          </>
        ) : (
          <>
            {/* Photo Quality: 12MP vs 50MP */}
            <div className="verlan-setting-group">
              <span className="verlan-setting-label">Photo Quality</span>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <button
                  type="button"
                  className={`verlan-opt-btn${
                    photoQuality === '12MP' ? ' verlan-opt-btn--active' : ''
                  }`}
                  onClick={() => tap(() => onSelectPhotoQuality('12MP'))}
                >
                  12MP
                </button>
                <button
                  type="button"
                  disabled={!capabilities.supports50Mp}
                  className={`verlan-opt-btn${
                    photoQuality === '50MP' ? ' verlan-opt-btn--active' : ''
                  }`}
                  onClick={() => tap(() => onSelectPhotoQuality('50MP'))}
                >
                  {capabilities.supports50Mp ? '50MP' : '50MP (Rear Only)'}
                </button>
              </div>
            </div>

            {/* Photo Self-Timer: Off / 3s / 10s */}
            <div className="verlan-setting-group">
              <span className="verlan-setting-label">Timer</span>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
                {([0, 3, 10] as SelfTimerSeconds[]).map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    className={`verlan-opt-btn${
                      photoTimer === sec ? ' verlan-opt-btn--active' : ''
                    }`}
                    onClick={() => tap(() => onSelectPhotoTimer(sec))}
                  >
                    {sec === 0 ? 'Off' : `${sec}s`}
                  </button>
                ))}
              </div>
            </div>

            {/* Exposure Bias (Photo Mode) */}
            <div className="verlan-setting-group">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="verlan-setting-label">Exposure</span>
                <button
                  type="button"
                  onClick={() => tap(() => onChangeEv(0))}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: '#f5c518',
                    fontFamily: 'var(--font-mono)',
                    fontSize: 12,
                    fontWeight: 700,
                    cursor: 'pointer',
                    padding: 0,
                  }}
                >
                  {ev > 0 ? `+${ev.toFixed(1)}` : ev.toFixed(1)} EV
                </button>
              </div>
              <input
                type="range"
                aria-label="Exposure"
                className="verlan-range"
                min={-2}
                max={2}
                step={0.1}
                value={ev}
                onChange={(e) => onChangeEv(parseFloat(e.target.value))}
              />
            </div>

            {/* Quick Filters / Presets Selector */}
            <div className="verlan-setting-group">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="verlan-setting-label">Filters</span>
                <button
                  type="button"
                  className="verlan-chip-btn"
                  onClick={() =>
                    tap(() => {
                      onClose();
                      onOpenPresetsShelf();
                    })
                  }
                >
                  <Layers size={12} />
                  <span>Open Presets Tray</span>
                </button>
              </div>
              <div
                className="no-scrollbar"
                style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 2 }}
              >
                {presets.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`verlan-opt-btn${
                      p.id === activePresetId ? ' verlan-opt-btn--active' : ''
                    }`}
                    style={{ padding: '0 12px', flex: '0 0 auto', height: 34, fontSize: 12 }}
                    onClick={() => tap(() => onSelectPreset(p))}
                  >
                    {p.name}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}

        {/* UNIVERSAL CONTROLS (Both Photo & Video) */}

        {/* Aspect Ratio(s): Primary & Secondary when Dual Capture is ON */}
        <div className="verlan-setting-group">
          <span className="verlan-setting-label">
            {dualEnabled ? 'Main View Aspect Ratio' : 'Aspect Ratio'}
          </span>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 6 }}>
            {ASPECT_OPTIONS.map((a) => (
              <button
                key={a}
                type="button"
                className={`verlan-opt-btn${
                  primaryAspect === a ? ' verlan-opt-btn--active' : ''
                }`}
                style={{ height: 36, fontSize: 12 }}
                onClick={() => tap(() => onSelectPrimaryAspect(a))}
              >
                {a}
              </button>
            ))}
          </div>
        </div>

        {dualEnabled && (
          <div className="verlan-setting-group">
            <span className="verlan-setting-label">Second View Aspect Ratio (PiP / Split)</span>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 6 }}>
              {ASPECT_OPTIONS.map((a) => (
                <button
                  key={a}
                  type="button"
                  className={`verlan-opt-btn${
                    secondaryAspect === a ? ' verlan-opt-btn--active' : ''
                  }`}
                  style={{ height: 36, fontSize: 12 }}
                  onClick={() => tap(() => onSelectSecondaryAspect(a))}
                >
                  {a}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* 4-Mode Flash / Torch */}
        <div className="verlan-setting-group">
          <span className="verlan-setting-label">Flash</span>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 }}>
            {FLASH_ITEMS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`verlan-opt-btn${
                  flashMode === item.id ? ' verlan-opt-btn--active' : ''
                }`}
                style={{ height: 36, fontSize: 12 }}
                onClick={() => tap(() => onSelectFlashMode(item.id))}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {/* Composition Grid */}
        <div className="verlan-setting-group">
          <span className="verlan-setting-label">Grid</span>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
            {(['off', '3x3', 'golden'] as GridOverlayMode[]).map((m) => (
              <button
                key={m}
                type="button"
                className={`verlan-opt-btn${gridMode === m ? ' verlan-opt-btn--active' : ''}`}
                onClick={() => tap(() => onSelectGrid(m))}
              >
                {m === 'off' ? 'Off' : m === '3x3' ? '3×3' : 'Golden'}
              </button>
            ))}
          </div>
        </div>

        {/* HDR & Natural Color Toggles */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <button
            type="button"
            className={`verlan-opt-btn${hdrEnabled ? ' verlan-opt-btn--active' : ''}`}
            onClick={() => tap(onToggleHdr)}
          >
            HDR: {hdrEnabled ? 'ON' : 'OFF'}
          </button>
          <button
            type="button"
            className={`verlan-opt-btn${naturalColor ? ' verlan-opt-btn--active' : ''}`}
            onClick={() => tap(onToggleNaturalColor)}
          >
            Natural: {naturalColor ? 'ON' : 'OFF'}
          </button>
        </div>
      </div>
    </div>
  );
};
