import React from 'react';
import type {Theme} from './spec';

const ThemeContext = React.createContext<Theme | null>(null);

export const ThemeProvider: React.FC<{theme: Theme; children: React.ReactNode}> = ({theme, children}) => <ThemeContext.Provider value={theme}>{children}</ThemeContext.Provider>;

export function useTheme(): Theme {
  const theme = React.useContext(ThemeContext);
  if (!theme) throw new Error('useTheme needs a ThemeProvider; Short.tsx provides one.');
  return theme;
}

/** `color` at `percent` opacity, for shadows and scrims that follow the theme. */
export const mix = (color: string, percent: number) => `color-mix(in srgb, ${color} ${percent}%, transparent)`;
