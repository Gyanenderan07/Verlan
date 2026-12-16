import React from 'react';
import { Glass } from 'glisse';

export interface LiquidGlassSurfaceProps extends React.HTMLAttributes<HTMLDivElement> {
  sheet?: boolean;
  interactive?: boolean;
  radius?: number | string;
  padding?: number | string;
  children: React.ReactNode;
}

export const LiquidGlassSurface: React.FC<LiquidGlassSurfaceProps> = ({
  sheet = false,
  interactive = false,
  radius,
  padding,
  className = '',
  style,
  children,
  ...rest
}) => {
  const effectiveRadius = radius !== undefined ? radius : sheet ? 24 : 999;
  const resolvedRadius =
    typeof effectiveRadius === 'number' ? `${effectiveRadius}px` : effectiveRadius;
  const resolvedPadding =
    padding === undefined ? undefined : typeof padding === 'number' ? `${padding}px` : padding;

  return (
    <Glass
      variant={sheet ? 'regular' : 'clear'}
      interactive={interactive}
      className={`${sheet ? 'ios-glass-sheet' : 'ios-glass'} ${className}`.trim()}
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
