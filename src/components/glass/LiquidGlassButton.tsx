import React, { useCallback, useEffect, useRef } from 'react';
import { Glass } from 'glisse';
import { Haptics, ImpactStyle } from '@capacitor/haptics';

export interface LiquidGlassButtonProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'type'> {
  active?: boolean;
  tone?: 'yellow' | 'white' | 'red';
  size?: 'xs' | 'sm' | 'md' | 'icon';
  radius?: number;
  haptic?: boolean;
  type?: 'button' | 'submit' | 'reset';
  children: React.ReactNode;
}

const SIZE_MAP: Record<NonNullable<LiquidGlassButtonProps['size']>, React.CSSProperties> = {
  xs: { height: 28, padding: '0 10px', fontSize: 11.5 },
  sm: { height: 34, padding: '0 13px', fontSize: 12 },
  md: { height: 42, padding: '0 16px', fontSize: 13 },
  icon: { width: 38, height: 38, padding: 0 },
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
  radius = 999,
  haptic = true,
  type = 'button',
  disabled = false,
  className = '',
  style,
  onClick,
  onPointerDown,
  onPointerUp,
  onPointerCancel,
  children,
  ...rest
}) => {
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
    };
  }, []);

  const animatePress = useCallback((pressed: boolean) => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      const el = btnRef.current;
      if (!el) return;
      el.style.transform = pressed ? 'scale(0.93) translateY(-0.5px)' : 'scale(1) translateY(0)';
    });
  }, []);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      if (!disabled) animatePress(true);
      onPointerDown?.(e);
    },
    [animatePress, disabled, onPointerDown]
  );

  const handlePointerUp = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      animatePress(false);
      onPointerUp?.(e);
    },
    [animatePress, onPointerUp]
  );

  const handlePointerCancel = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      animatePress(false);
      onPointerCancel?.(e);
    },
    [animatePress, onPointerCancel]
  );

  const handleClick = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      if (disabled) return;
      if (haptic) void triggerSubtleHaptic(false);
      onClick?.(e);
    },
    [disabled, haptic, onClick]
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
      ? 'rgba(255, 59, 48, 0.28)'
      : tone === 'white'
      ? 'rgba(255, 255, 255, 0.22)'
      : 'rgba(245, 197, 24, 0.24)'
    : undefined;

  return (
    <button
      ref={btnRef}
      type={type}
      disabled={disabled}
      onClick={handleClick}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onPointerLeave={() => animatePress(false)}
      className={`verlan-glass-btn-host ${className}`.trim()}
      style={{
        borderRadius: radius,
        ...style,
      }}
      {...rest}
    >
      <Glass
        variant="clear"
        interactive={!disabled}
        tint={glisseTint}
        className={`ios-glass-btn ${activeClass}`.trim()}
        style={{
          borderRadius: radius,
          width: '100%',
          ...SIZE_MAP[size],
        }}
      >
        {children}
      </Glass>
    </button>
  );
};
