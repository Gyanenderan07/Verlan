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
  radius = 999,
  padding,
  className = '',
  style,
  children,
  ...rest
}) => {
  const resolvedRadius = typeof radius === 'number' ? `${radius}px` : radius;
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
