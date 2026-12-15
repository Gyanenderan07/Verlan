import React, { useCallback } from 'react';
import { Glass } from 'glisse';

export interface LiquidGlassSurfaceProps extends React.HTMLAttributes<HTMLDivElement> {
  interactive?: boolean;
  active?: boolean;
  variant?: 'clear' | 'regular';
  tint?: string;
  radius?: number | string;
  padding?: number | string;
  children: React.ReactNode;
}

export const LiquidGlassSurface: React.FC<LiquidGlassSurfaceProps> = ({
  interactive = false,
  active = false,
  variant = 'clear',
  tint,
  radius = 999,
  padding,
  className = '',
  style,
  onPointerMove,
  children,
  ...rest
}) => {
  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const el = e.currentTarget;
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const xPct = Math.round(((e.clientX - rect.left) / rect.width) * 100);
        const yPct = Math.round(((e.clientY - rect.top) / rect.height) * 100);
        el.style.setProperty('--glare-x', `${xPct}%`);
        el.style.setProperty('--glare-y', `${yPct}%`);
      }
      onPointerMove?.(e);
    },
    [onPointerMove]
  );

  const resolvedRadius = typeof radius === 'number' ? `${radius}px` : radius;
  const resolvedPadding =
    padding === undefined ? undefined : typeof padding === 'number' ? `${padding}px` : padding;

  return (
    <Glass
      interactive={interactive}
      variant={variant}
      tint={tint}
      onPointerMove={handlePointerMove}
      className={`verlan-liquid-surface ${active ? 'verlan-liquid-surface-active' : ''} ${className}`.trim()}
      style={{
        borderRadius: resolvedRadius,
        padding: resolvedPadding,
        ...style,
      }}
      {...rest}
    >
      {children}
    </Glass>
  );
};
