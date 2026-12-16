import React, { useCallback } from 'react';
import { Button } from 'glisse';
import { Haptics, ImpactStyle } from '@capacitor/haptics';

export interface LiquidGlassButtonProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'type'> {
  active?: boolean;
  tone?: 'yellow' | 'white' | 'red';
  size?: 'xs' | 'sm' | 'md' | 'icon';
  haptic?: boolean;
  type?: 'button' | 'submit' | 'reset';
  children: React.ReactNode;
}

const SIZE_MAP: Record<NonNullable<LiquidGlassButtonProps['size']>, React.CSSProperties> = {
  xs: { height: 28, padding: '0 10px', fontSize: 11.5, borderRadius: 999 },
  sm: { height: 34, padding: '0 13px', fontSize: 12, borderRadius: 999 },
  md: { height: 42, padding: '0 16px', fontSize: 13, borderRadius: 999 },
  icon: { width: 38, height: 38, padding: 0, borderRadius: 999 },
};

export async function triggerSubtleHaptic(heavy = false): Promise<void> {
  try {
    await Haptics.impact({ style: heavy ? ImpactStyle.Medium : ImpactStyle.Light });
  } catch {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      try {
        navigator.vibrate(heavy ? 12 : 6);
      } catch {
        // Ignore unsupported vibration
      }
    }
  }
}

export const LiquidGlassButton: React.FC<LiquidGlassButtonProps> = ({
  active = false,
  tone = 'yellow',
  size = 'sm',
  haptic = true,
  type = 'button',
  className = '',
  style,
  onClick,
  children,
  ...rest
}) => {
  const handleClick = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      if (haptic) void triggerSubtleHaptic(false);
      onClick?.(e);
    },
    [haptic, onClick]
  );

  const activeClass = active
    ? tone === 'red'
      ? 'ios-glass-btn--red-active'
      : tone === 'white'
      ? 'ios-glass-btn--white-active'
      : 'ios-glass-btn--active'
    : '';

  const glisseTint = active
    ? tone === 'red'
      ? '#ff3b30'
      : tone === 'white'
      ? '#ffffff'
      : '#f5c518'
    : undefined;

  return (
    <Button
      type={type}
      variant="glass"
      destructive={active && tone === 'red'}
      tint={glisseTint}
      size={size === 'md' ? 'lg' : size === 'sm' ? 'md' : 'sm'}
      onClick={handleClick}
      className={`ios-glass-btn ${activeClass} ${className}`.trim()}
      style={{
        ...SIZE_MAP[size],
        ...style,
      }}
      {...rest}
    >
      {children}
    </Button>
  );
};
