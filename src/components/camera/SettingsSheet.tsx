import React from 'react';
import { Cpu, Layers, X } from 'lucide-react';
import { triggerSubtleHaptic } from '../glass';
import type {
  CameraAspectRatio,
  CaptureMode,
  DetectedCameraCapabilities,
  FlashMode,
  GridOverlayMode,
  HdrRuntimeStatus,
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
  hdrStatus: HdrRuntimeStatus;
  flashMode: FlashMode;
  gridMode: GridOverlayMode;
  naturalColor: boolean;
  capabilities: DetectedCameraCapabilities;
  presets: NothingCameraPreset[];
  activePresetId: string;
  onClose: () => void;
  onSelectVideoResolution: (res: VideoResolutionTier) => void;
  onSelectVideoFps: (fps: VideoFrameRateTier) => void;
  onSelectPhotoQuality: (q: PhotoQualityTier) => void;
  onSelectPhotoTimer: (sec: SelfTimerSeconds) => void;
  onSelectPrimaryAspect: (aspect: CameraAspectRatio) => void;
  onSelectSecondaryAspect: (aspect: CameraAspectRatio) => void;
  onSelectFlashMode: (mode: FlashMode) => void;
  onToggleHdr: () => void;
  onSelectGrid: (mode: GridOverlayMode) => void;
  onToggleNaturalColor: () => void;
  onSelectPreset: (preset: NothingCameraPreset) => void;
  onOpenPresetsShelf: () => void;
  onOpenDiagnostics: () => void;
}

const PORTRAIT_ASPECTS: CameraAspectRatio[] = ['9:16', '3:4', '1:1'];
const LANDSCAPE_ASPECTS: CameraAspectRatio[] = ['16:9', '4:3', '1:1'];
const SINGLE_ASPECTS: CameraAspectRatio[] = ['9:16', '3:4', '1:1', '4:3', '16:9'];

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
  hdrStatus,
  flashMode,
  gridMode,
  naturalColor,
  capabilities,
  presets,
  activePresetId,
  onClose,
  onSelectVideoResolution,
  onSelectVideoFps,
  onSelectPhotoQuality,
  onSelectPhotoTimer,
  onSelectPrimaryAspect,
  onSelectSecondaryAspect,
  onSelectFlashMode,
  onToggleHdr,
  onSelectGrid,
  onToggleNaturalColor,
  onSelectPreset,
  onOpenPresetsShelf,
  onOpenDiagnostics,
}) => {
  if (!open) return null;

  const tap = (fn: () => void) => {
    void triggerSubtleHaptic(false);
    fn();
  };

  const fps60SupportedForCurrentRes =
    videoResolution === '4k'
      ? capabilities.videoMatrix.supports4k60
      : capabilities.videoMatrix.supports1080p60;

  return (
    <div className="verlan-sheet-backdrop" onClick={onClose}>
      <div
        className="verlan-modal-panel verlan-settings-sheet"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Context-Aware Header (Strictly Separated Photo vs Video Settings) */}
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

        {/* CONTEXT-AWARE MODE OPTIONS */}
        {captureMode === 'video' ? (
          <>
            {/* Video Resolution: Separate 1080p / 4K */}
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
                  disabled={!capabilities.videoMatrix.supports4k30}
                  className={`verlan-opt-btn${
                    videoResolution === '4k' ? ' verlan-opt-btn--active' : ''
                  }`}
                  onClick={() => tap(() => onSelectVideoResolution('4k'))}
                >
                  4K
                </button>
              </div>
            </div>

            {/* Video Frame Rate: Separate 30fps / 60fps (Recalculated dynamically by Resolution) */}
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
                  disabled={!fps60SupportedForCurrentRes}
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
            {/* Photo Timer: Off, 3s, 5s, 10s */}
            <div className="verlan-setting-group">
              <span className="verlan-setting-label">Timer</span>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
                {([0, 3, 5, 10] as SelfTimerSeconds[]).map((sec) => (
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

            {/* Discovered Truthful Photo Quality (e.g. 12.5MP / 50MP where genuinely supported) */}
            <div className="verlan-setting-group">
              <span className="verlan-setting-label">Photo Resolution</span>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: `repeat(${capabilities.photoResolutions.length}, 1fr)`,
                  gap: 8,
                }}
              >
                {capabilities.photoResolutions.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={!opt.supported}
                    className={`verlan-opt-btn${
                      photoQuality === opt.id ? ' verlan-opt-btn--active' : ''
                    }`}
                    onClick={() => tap(() => onSelectPhotoQuality(opt.id))}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Filters & Presets (Photo Settings) */}
            <div className="verlan-setting-group">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="verlan-setting-label">Filters &amp; Presets</span>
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
                  <span>Presets Tray</span>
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

        {/* Aspect Ratios: Separate Portrait & Landscape when Dual is ON */}
        {dualEnabled ? (
          <>
            <div className="verlan-setting-group">
              <span className="verlan-setting-label">Portrait Output Aspect</span>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
                {PORTRAIT_ASPECTS.map((a) => (
                  <button
                    key={a}
                    type="button"
                    className={`verlan-opt-btn${
                      primaryAspect === a ? ' verlan-opt-btn--active' : ''
                    }`}
                    onClick={() => tap(() => onSelectPrimaryAspect(a))}
                  >
                    {a}
                  </button>
                ))}
              </div>
            </div>

            <div className="verlan-setting-group">
              <span className="verlan-setting-label">Landscape Output Aspect</span>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
                {LANDSCAPE_ASPECTS.map((a) => (
                  <button
                    key={a}
                    type="button"
                    className={`verlan-opt-btn${
                      secondaryAspect === a ? ' verlan-opt-btn--active' : ''
                    }`}
                    onClick={() => tap(() => onSelectSecondaryAspect(a))}
                  >
                    {a}
                  </button>
                ))}
              </div>
            </div>
          </>
        ) : (
          <div className="verlan-setting-group">
            <span className="verlan-setting-label">Aspect Ratio</span>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 6 }}>
              {SINGLE_ASPECTS.map((a) => (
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
        )}

        {/* Flash (Disabled cleanly when active lens has no flash hardware) */}
        <div className="verlan-setting-group">
          <span className="verlan-setting-label">
            Flash {!capabilities.supportsTorch ? '(Unavailable on Lens)' : ''}
          </span>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 }}>
            {FLASH_ITEMS.map((item) => (
              <button
                key={item.id}
                type="button"
                disabled={!capabilities.supportsTorch && item.id !== 'off'}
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
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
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

        {/* HDR (Honest Pipeline Mode Label) & Natural Color */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <button
            type="button"
            className={`verlan-opt-btn${hdrEnabled ? ' verlan-opt-btn--active' : ''}`}
            onClick={() => tap(onToggleHdr)}
          >
            {hdrEnabled ? hdrStatus.activeMode : 'HDR: OFF'}
          </button>
          <button
            type="button"
            className={`verlan-opt-btn${naturalColor ? ' verlan-opt-btn--active' : ''}`}
            onClick={() => tap(onToggleNaturalColor)}
          >
            Natural: {naturalColor ? 'ON' : 'OFF'}
          </button>
        </div>

        {/* Subtle Internal Hardware Diagnostics Trigger */}
        <button
          type="button"
          className="verlan-opt-btn"
          style={{ height: 34, fontSize: 11.5, opacity: 0.78 }}
          onClick={() =>
            tap(() => {
              onClose();
              onOpenDiagnostics();
            })
          }
        >
          <Cpu size={13} />
          <span>Hardware Diagnostics</span>
        </button>
      </div>
    </div>
  );
};
