import React from 'react';
import { X } from 'lucide-react';
import { LiquidGlassButton, LiquidGlassSurface } from '../glass';
import type { GridOverlayMode, VideoQualityPreset } from '../../engine/camera';

export interface SettingsSheetProps {
  open: boolean;
  qualityPreset: VideoQualityPreset;
  gridMode: GridOverlayMode;
  naturalColor: boolean;
  onClose: () => void;
  onSelectQuality: (preset: VideoQualityPreset) => void;
  onSelectGrid: (mode: GridOverlayMode) => void;
  onToggleNaturalColor: () => void;
}

export const SettingsSheet: React.FC<SettingsSheetProps> = ({
  open,
  qualityPreset,
  gridMode,
  naturalColor,
  onClose,
  onSelectQuality,
  onSelectGrid,
  onToggleNaturalColor,
}) => {
  if (!open) return null;

  return (
    <div className="verlan-sheet-backdrop" onClick={onClose}>
      <LiquidGlassSurface
        sheet
        className="verlan-sheet-card"
        style={{ display: 'flex', flexDirection: 'column', gap: 18 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontSize: 17, fontWeight: 800 }}>Settings</span>
          <LiquidGlassButton size="icon" onClick={onClose} aria-label="Close">
            <X size={18} />
          </LiquidGlassButton>
        </div>

        {/* Video Quality */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <span style={{ fontSize: 12, fontWeight: 700, color: 'rgba(255,255,255,0.72)' }}>
            Quality
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <LiquidGlassButton
              size="md"
              active={qualityPreset === '1080p60'}
              style={{ flex: 1 }}
              onClick={() => onSelectQuality('1080p60')}
            >
              1080p 60
            </LiquidGlassButton>
            <LiquidGlassButton
              size="md"
              active={qualityPreset === '4k30'}
              style={{ flex: 1 }}
              onClick={() => onSelectQuality('4k30')}
            >
              4K 30
            </LiquidGlassButton>
          </div>
        </div>

        {/* Composition Grid */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <span style={{ fontSize: 12, fontWeight: 700, color: 'rgba(255,255,255,0.72)' }}>
            Grid
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            {(['off', '3x3', 'golden'] as GridOverlayMode[]).map((mode) => (
              <LiquidGlassButton
                key={mode}
                size="md"
                active={gridMode === mode}
                style={{ flex: 1 }}
                onClick={() => onSelectGrid(mode)}
              >
                {mode === 'off' ? 'Off' : mode === '3x3' ? '3×3' : 'Golden'}
              </LiquidGlassButton>
            ))}
          </div>
        </div>

        {/* Natural Color Calibration */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontSize: 14, fontWeight: 700 }}>Natural Color</span>
          <LiquidGlassButton
            size="sm"
            active={naturalColor}
            onClick={onToggleNaturalColor}
          >
            {naturalColor ? 'ON' : 'OFF'}
          </LiquidGlassButton>
        </div>
      </LiquidGlassSurface>
    </div>
  );
};
