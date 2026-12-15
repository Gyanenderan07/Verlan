import React from 'react';
import { Slider } from 'glisse';

export interface LiquidGlassSliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  decimals?: number;
  orientation?: 'horizontal' | 'vertical';
  onChange: (next: number) => void;
}

export const LiquidGlassSlider: React.FC<LiquidGlassSliderProps> = ({
  label,
  value,
  min,
  max,
  step = 0.01,
  unit = '',
  decimals = 2,
  orientation = 'horizontal',
  onChange,
}) => {
  const formatted = `${value.toFixed(decimals)}${unit}`;

  if (orientation === 'vertical') {
    const pct = Math.max(0, Math.min(100, ((value - min) / (max - min || 1)) * 100));
    return (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 8,
          padding: '10px 8px',
        }}
      >
        <span className="verlan-micro" style={{ color: '#ffd60a', fontFamily: 'var(--font-mono)' }}>
          {value > 0 ? `+${formatted}` : formatted}
        </span>
        <div
          style={{
            position: 'relative',
            width: 28,
            height: 138,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <div
            style={{
              position: 'absolute',
              width: 4,
              height: '100%',
              borderRadius: 999,
              background: 'rgba(255, 255, 255, 0.2)',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                position: 'absolute',
                bottom: 0,
                width: '100%',
                height: `${pct}%`,
                background: 'linear-gradient(180deg, #ffd60a 0%, rgba(255,255,255,0.85) 100%)',
              }}
            />
          </div>
          <input
            aria-label={label}
            type="range"
            min={min}
            max={max}
            step={step}
            value={value}
            onChange={(e) => onChange(parseFloat(e.target.value))}
            style={{
              width: 138,
              height: 28,
              transform: 'rotate(-90deg)',
              opacity: 0,
              cursor: 'pointer',
              margin: 0,
            }}
          />
          <div
            style={{
              position: 'absolute',
              bottom: `calc(${pct}% - 10px)`,
              width: 20,
              height: 20,
              borderRadius: '50%',
              pointerEvents: 'none',
              background: 'rgba(255, 255, 255, 0.92)',
              boxShadow: '0 2px 10px rgba(0,0,0,0.5), 0 0 0 2px rgba(255, 214, 10, 0.7)',
            }}
          />
        </div>
        <span className="verlan-micro" style={{ opacity: 0.78 }}>
          {label}
        </span>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, width: '100%' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
        }}
      >
        <span className="verlan-label" style={{ color: 'rgba(255, 255, 255, 0.92)' }}>
          {label}
        </span>
        <span
          className="verlan-micro"
          style={{
            fontFamily: 'var(--font-mono)',
            padding: '2px 8px',
            borderRadius: 999,
            background: 'rgba(255, 255, 255, 0.11)',
            border: '1px solid rgba(255, 255, 255, 0.16)',
            color: '#ffffff',
          }}
        >
          {formatted}
        </span>
      </div>
      <Slider
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        onValueChange={onChange}
      />
    </div>
  );
};
