import React, { useCallback } from 'react';
import { Glass } from 'glisse';
import { Haptics, ImpactStyle } from '@capacitor/haptics';

export interface LiquidGlassButtonProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'type'> {
  active?: boolean;
  accent?: 'default' | 'red' | 'gold' | 'cyan' | 'emerald';
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'icon';
  pill?: boolean;
  haptic?: boolean;
  type?: 'button' | 'submit' | 'reset';
  children: React.ReactNode;
}

const ACCENT_TINTS: Record<NonNullable<LiquidGlassButtonProps['accent']>, string | undefined> = {
  default: undefined,
  red: 'rgba(255, 59, 48, 0.34)',
  gold: 'rgba(255, 214, 10, 0.28)',
  cyan: 'rgba(100, 210, 255, 0.28)',
  emerald: 'rgba(48, 209, 88, 0.28)',
};

const SIZE_STYLES: Record<NonNullable<LiquidGlassButtonProps['size']>, React.CSSProperties> = {
  xs: { minHeight: 28, padding: '4px 10px', fontSize: 11 },
  sm: { minHeight: 34, padding: '6px 13px', fontSize: 12 },
  md: { minHeight: 40, padding: '8px 16px', fontSize: 13 },
  lg: { minHeight: 48, padding: '10px 20px', fontSize: 14 },
  icon: { width: 42, height: 42, padding: 0, fontSize: 13 },
};

export async function triggerSubtleHaptic(heavy = false): Promise<void> {
  try {
    await Haptics.impact({ style: heavy ? ImpactStyle.Medium : ImpactStyle.Light });
  } catch {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      try {
        navigator.vibrate(heavy ? 14 : 7);
      } catch {
        // Ignore unsupported vibration
      }
    }
  }
}

export const LiquidGlassButton: React.FC<LiquidGlassButtonProps> = ({
  active = false,
  accent = 'default',
  size = 'sm',
  pill = true,
  haptic = true,
  type = 'button',
  disabled = false,
  className = '',
  style,
  onClick,
  children,
  ...rest
}) => {
  const handleClick = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      if (disabled) return;
      if (haptic) {
        void triggerSubtleHaptic(false);
      }
      onClick?.(e);
    },
    [disabled, haptic, onClick]
  );

  const tint = active && accent === 'default' ? 'rgba(255, 255, 255, 0.22)' : ACCENT_TINTS[accent];

  return (
    <button
      type={type}
      disabled={disabled}
      onClick={handleClick}
      className={`verlan-btn-press ${className}`.trim()}
      style={{
        appearance: 'none',
        WebkitAppearance: 'none',
        background: 'transparent',
        border: 'none',
        padding: 0,
        margin: 0,
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.45 : 1,
        outline: 'none',
        color: '#ffffff',
        display: 'inline-flex',
        borderRadius: pill ? 999 : 16,
        ...style,
      }}
      {...rest}
    >
      <Glass
        interactive={!disabled}
        variant="clear"
        tint={tint}
        className={`verlan-liquid-surface ${active ? 'verlan-liquid-surface-active' : ''}`}
        style={{
          borderRadius: pill ? 999 : 16,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 6,
          width: '100%',
          fontFamily: 'var(--font-display)',
          fontWeight: 700,
          letterSpacing: '-0.01em',
          color: active && accent === 'gold' ? '#ffd60a' : '#ffffff',
          whiteSpace: 'nowrap',
          ...SIZE_STYLES[size],
        }}
      >
        {children}
      </Glass>
    </button>
  );
};
