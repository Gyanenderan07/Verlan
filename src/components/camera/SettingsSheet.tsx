import React from 'react';
import { SegmentedControl, Sheet, Switch } from 'glisse';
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
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title="Settings"
      closeButton
      handle
      dismissible
    >
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 18,
          padding: '8px 16px 24px',
          color: '#ffffff',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <span style={{ fontSize: 12, fontWeight: 700, color: 'rgba(255,255,255,0.72)' }}>
            Quality
          </span>
          <SegmentedControl
            size="md"
            value={qualityPreset}
            onValueChange={(v) => onSelectQuality(v as VideoQualityPreset)}
            items={[
              { value: '1080p60', label: '1080p 60' },
              { value: '4k30', label: '4K 30' },
            ]}
          />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <span style={{ fontSize: 12, fontWeight: 700, color: 'rgba(255,255,255,0.72)' }}>
            Grid
          </span>
          <SegmentedControl
            size="md"
            value={gridMode}
            onValueChange={(v) => onSelectGrid(v as GridOverlayMode)}
            items={[
              { value: 'off', label: 'Off' },
              { value: '3x3', label: '3×3' },
              { value: 'golden', label: 'Golden' },
            ]}
          />
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontSize: 14, fontWeight: 700 }}>Natural Color</span>
          <Switch
            aria-label="Natural Color"
            checked={naturalColor}
            onCheckedChange={onToggleNaturalColor}
          />
        </div>
      </div>
    </Sheet>
  );
};
