import React from 'react';
import { RotateCcw, Sparkles, X } from 'lucide-react';
import {
  DEFAULT_LIQUID_GLASS_PARAMS,
  GLASS_OPTICAL_PRESETS,
  useLiquidGlass,
} from './GlisseProvider';
import { LiquidGlassSurface } from './LiquidGlassSurface';
import { LiquidGlassButton } from './LiquidGlassButton';
import { LiquidGlassSlider } from './LiquidGlassSlider';

export interface LiquidGlassTunerProps {
  open: boolean;
  onClose: () => void;
}

export const LiquidGlassTuner: React.FC<LiquidGlassTunerProps> = ({ open, onClose }) => {
  const { params, updateParam, setParams, resetParams } = useLiquidGlass();

  if (!open) return null;

  const isDefault =
    Math.abs(params.size - DEFAULT_LIQUID_GLASS_PARAMS.size) < 0.5 &&
    Math.abs(params.depth - DEFAULT_LIQUID_GLASS_PARAMS.depth) < 0.005 &&
    Math.abs(params.bend - DEFAULT_LIQUID_GLASS_PARAMS.bend) < 0.01 &&
    Math.abs(params.dispersion - DEFAULT_LIQUID_GLASS_PARAMS.dispersion) < 0.01 &&
    Math.abs(params.zoom - DEFAULT_LIQUID_GLASS_PARAMS.zoom) < 0.01 &&
    Math.abs(params.frost - DEFAULT_LIQUID_GLASS_PARAMS.frost) < 0.005;

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 70,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'flex-end',
        padding: '16px 12px calc(var(--safe-bottom) + 8px)',
        background: 'linear-gradient(180deg, rgba(0,0,0,0.08) 0%, rgba(0,0,0,0.58) 100%)',
      }}
      onClick={onClose}
    >
      <div
        className="verlan-sheet-enter"
        style={{ maxWidth: 480, width: '100%', margin: '0 auto' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Live Optical Prism Specimen Floating Over Live Camera Feed */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'center',
            marginBottom: 12,
          }}
        >
          <LiquidGlassSurface
            interactive
            radius={999}
            padding="10px 22px"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 10,
            }}
          >
            <Sparkles size={15} color="#64d2ff" />
            <span className="verlan-label">Live Optical Refraction Specimen</span>
            <span
              className="verlan-micro"
              style={{ fontFamily: 'var(--font-mono)', color: 'rgba(255,255,255,0.72)' }}
            >
              {params.zoom.toFixed(2)}x · RGB {params.dispersion.toFixed(1)}
            </span>
          </LiquidGlassSurface>
        </div>

        <LiquidGlassSurface
          radius={28}
          padding="18px 18px 20px"
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
            maxHeight: '72dvh',
            overflowY: 'auto',
          }}
        >
          {/* Sheet Header */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="verlan-title" style={{ fontSize: 17 }}>
                  Liquid Glass Optics
                </span>
                <span
                  className="verlan-micro"
                  style={{
                    padding: '2px 8px',
                    borderRadius: 999,
                    background: 'rgba(100, 210, 255, 0.18)',
                    color: '#64d2ff',
                  }}
                >
                  Glisse Engine
                </span>
              </div>
              <div className="verlan-micro" style={{ opacity: 0.68, marginTop: 2 }}>
                Real-Time Snell Bevel Refraction &amp; RGB Prism Dispersion
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <LiquidGlassButton
                size="xs"
                onClick={resetParams}
                disabled={isDefault}
                aria-label="Reset Liquid Glass Parameters"
              >
                <RotateCcw size={13} />
                <span>Reset</span>
              </LiquidGlassButton>
              <LiquidGlassButton size="icon" onClick={onClose} aria-label="Close Liquid Glass Tuner">
                <X size={17} />
              </LiquidGlassButton>
            </div>
          </div>

          {/* Quick Optical Material Presets */}
          <div
            className="no-scrollbar"
            style={{
              display: 'flex',
              gap: 8,
              overflowX: 'auto',
              paddingBottom: 2,
            }}
          >
            {GLASS_OPTICAL_PRESETS.map((preset) => {
              const active =
                Math.abs(params.depth - preset.params.depth) < 0.01 &&
                Math.abs(params.dispersion - preset.params.dispersion) < 0.05;
              return (
                <LiquidGlassButton
                  key={preset.id}
                  size="sm"
                  active={active}
                  accent={active ? 'cyan' : 'default'}
                  onClick={() => setParams({ ...preset.params })}
                >
                  <span>{preset.name}</span>
                </LiquidGlassButton>
              );
            })}
          </div>

          {/* 6 Live Optical Sliders */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <LiquidGlassSlider
              label="Size (Reference Lens Scale)"
              value={params.size}
              min={64}
              max={240}
              step={1}
              unit=" px"
              decimals={0}
              onChange={(v) => updateParam('size', v)}
            />
            <LiquidGlassSlider
              label="Depth (Edge Bevel Refraction)"
              value={params.depth}
              min={0.05}
              max={0.85}
              step={0.01}
              decimals={2}
              onChange={(v) => updateParam('depth', v)}
            />
            <LiquidGlassSlider
              label="Bend (Lens Curvature Distortion)"
              value={params.bend}
              min={-1.5}
              max={2.5}
              step={0.01}
              decimals={2}
              onChange={(v) => updateParam('bend', v)}
            />
            <LiquidGlassSlider
              label="Dispersion (RGB Chromatic Prism)"
              value={params.dispersion}
              min={0.0}
              max={8.0}
              step={0.05}
              decimals={2}
              onChange={(v) => updateParam('dispersion', v)}
            />
            <LiquidGlassSlider
              label="Zoom (Optical Background Magnification)"
              value={params.zoom}
              min={0.9}
              max={1.75}
              step={0.01}
              unit="x"
              decimals={2}
              onChange={(v) => updateParam('zoom', v)}
            />
            <LiquidGlassSlider
              label="Frost (Backdrop Gaussian Diffusion)"
              value={params.frost}
              min={0.0}
              max={0.5}
              step={0.01}
              decimals={2}
              onChange={(v) => updateParam('frost', v)}
            />
          </div>
        </LiquidGlassSurface>
      </div>
    </div>
  );
};
