import React from 'react';
import {
  AudioLines,
  Cpu,
  HardDrive,
  Lock,
  Sparkles,
  Unlock,
  Wind,
  X,
} from 'lucide-react';
import { LiquidGlassButton, LiquidGlassSlider, LiquidGlassSurface } from '../glass';
import type {
  DualCamEngineState,
  StorageQuotaInfo,
  VideoResolutionPreset,
} from '../../engine/camera';

export interface ProControlsDrawerProps {
  open: boolean;
  engineState: DualCamEngineState;
  micGain: number;
  windFilter: boolean;
  storageInfo: StorageQuotaInfo | null;
  onClose: () => void;
  onSelectResolution: (preset: VideoResolutionPreset) => void;
  onChangeEv: (ev: number) => void;
  onToggleAeAfLock: () => void;
  onToggleEis: () => void;
  onToggleNaturalColor: () => void;
  onChangeMicGain: (gain: number) => void;
  onToggleWindFilter: () => void;
  onOpenGlassTuner: () => void;
}

export const ProControlsDrawer: React.FC<ProControlsDrawerProps> = ({
  open,
  engineState,
  micGain,
  windFilter,
  storageInfo,
  onClose,
  onSelectResolution,
  onChangeEv,
  onToggleAeAfLock,
  onToggleEis,
  onToggleNaturalColor,
  onChangeMicGain,
  onToggleWindFilter,
  onOpenGlassTuner,
}) => {
  if (!open) return null;

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 66,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'flex-end',
        padding: '14px 12px calc(var(--safe-bottom) + 8px)',
        background: 'rgba(0, 0, 0, 0.46)',
      }}
      onClick={onClose}
    >
      <div
        className="verlan-sheet-enter"
        style={{ maxWidth: 480, width: '100%', margin: '0 auto' }}
        onClick={(e) => e.stopPropagation()}
      >
        <LiquidGlassSurface
          radius={28}
          padding="18px 18px 20px"
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
            maxHeight: '76dvh',
            overflowY: 'auto',
          }}
        >
          {/* Header */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div>
              <span className="verlan-title" style={{ fontSize: 17 }}>
                Pro Controls &amp; Optics
              </span>
              <div className="verlan-micro" style={{ opacity: 0.68, marginTop: 2 }}>
                {engineState.deviceModelLabel} ·{' '}
                {engineState.concurrentHardwareActive
                  ? 'Concurrent Dual ISP Active'
                  : 'Single-Sensor Dual-Pipeline ISP'}
              </div>
            </div>
            <LiquidGlassButton size="icon" onClick={onClose} aria-label="Close Pro Controls">
              <X size={17} />
            </LiquidGlassButton>
          </div>

          {/* Video Bitrate & Resolution Pipeline */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <span className="verlan-label">Hardware Encoder Profile</span>
            <div style={{ display: 'flex', gap: 8 }}>
              <LiquidGlassButton
                size="md"
                style={{ flex: 1 }}
                active={engineState.resolutionPreset === '4k30'}
                accent={engineState.resolutionPreset === '4k30' ? 'gold' : 'default'}
                onClick={() => onSelectResolution('4k30')}
              >
                <span>4K 30fps · 32 Mbps</span>
              </LiquidGlassButton>
              <LiquidGlassButton
                size="md"
                style={{ flex: 1 }}
                active={engineState.resolutionPreset === '1080p60'}
                accent={engineState.resolutionPreset === '1080p60' ? 'gold' : 'default'}
                onClick={() => onSelectResolution('1080p60')}
              >
                <span>1080p 60fps · 24 Mbps</span>
              </LiquidGlassButton>
            </div>
          </div>

          {/* Exposure Compensation & AE/AF Lock */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span className="verlan-label">Exposure &amp; Focus Lock</span>
              <LiquidGlassButton
                size="xs"
                active={engineState.aeAfLocked}
                accent={engineState.aeAfLocked ? 'gold' : 'default'}
                onClick={onToggleAeAfLock}
              >
                {engineState.aeAfLocked ? <Lock size={12} /> : <Unlock size={12} />}
                <span>{engineState.aeAfLocked ? 'AE/AF Locked' : 'Continuous AE/AF'}</span>
              </LiquidGlassButton>
            </div>

            <LiquidGlassSlider
              label="EV Exposure Bias"
              value={engineState.ev}
              min={-2.5}
              max={2.5}
              step={0.05}
              unit=" EV"
              decimals={2}
              onChange={onChangeEv}
            />
          </div>

          {/* Microphone DSP Gain & Wind Noise Reduction */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <AudioLines size={15} color="#30d158" />
                <span className="verlan-label">Studio Audio DSP</span>
              </div>
              <LiquidGlassButton
                size="xs"
                active={windFilter}
                accent={windFilter ? 'emerald' : 'default'}
                onClick={onToggleWindFilter}
              >
                <Wind size={12} />
                <span>{windFilter ? 'Wind Filter On' : 'Wind Filter Off'}</span>
              </LiquidGlassButton>
            </div>

            <LiquidGlassSlider
              label="Mic Input Gain"
              value={Math.round(micGain * 100)}
              min={0}
              max={250}
              step={5}
              unit="%"
              decimals={0}
              onChange={(pct) => onChangeMicGain(pct / 100)}
            />
          </div>

          {/* Nothing CMF Phone 2 Pro Color Science & EIS Horizon Stabilization */}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <LiquidGlassButton
              size="md"
              style={{ flex: 1 }}
              active={engineState.naturalColorCalibration}
              accent={engineState.naturalColorCalibration ? 'emerald' : 'default'}
              onClick={onToggleNaturalColor}
            >
              <Cpu size={14} />
              <span>CMF Natural Color</span>
            </LiquidGlassButton>

            <LiquidGlassButton
              size="md"
              style={{ flex: 1 }}
              active={engineState.eisEnabled}
              accent={engineState.eisEnabled ? 'cyan' : 'default'}
              onClick={onToggleEis}
            >
              <span>EIS Horizon Lock</span>
            </LiquidGlassButton>
          </div>

          {/* Storage Quota Summary + Open Liquid Glass Optics Tuner */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '10px 14px',
              borderRadius: 18,
              background: 'rgba(255, 255, 255, 0.07)',
              border: '1px solid rgba(255, 255, 255, 0.14)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <HardDrive size={16} color="#64d2ff" />
              <div>
                <div className="verlan-label">
                  {storageInfo ? `${storageInfo.freeGbFormatted} Free` : 'Storage Ready'}
                </div>
                <div className="verlan-micro" style={{ opacity: 0.68 }}>
                  {storageInfo
                    ? `~${storageInfo.estimatedMinutesRemaining} min Dual 9:16 + 16:9 remaining`
                    : 'Saves directly to DCIM/VERLAN'}
                </div>
              </div>
            </div>

            <LiquidGlassButton
              size="sm"
              accent="cyan"
              active
              onClick={() => {
                onClose();
                onOpenGlassTuner();
              }}
            >
              <Sparkles size={14} />
              <span>Liquid Glass Tuner</span>
            </LiquidGlassButton>
          </div>
        </LiquidGlassSurface>
      </div>
    </div>
  );
};
