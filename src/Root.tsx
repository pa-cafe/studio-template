import React from 'react';
import {Composition} from 'remotion';
import shortJson from '../short.json';
import themeJson from '../theme.json';
import {frameSize, parseShort, parseTheme, timeline} from './spec';
import {Short, type ShortProps} from './Short';

const check = <T,>(parsed: ReturnType<typeof parseShort> | ReturnType<typeof parseTheme>): T => {
  if (!parsed.ok) throw new Error(parsed.problems.join('\n'));
  return parsed.value as T;
};

// The studio previews short.json and theme.json; `npm run render` passes the same files in as input props.
const defaults: ShortProps = {short: check(parseShort(shortJson)), theme: check(parseTheme(themeJson))};

export const Root: React.FC = () => <Composition
  id="Short"
  component={Short}
  width={frameSize(defaults.short).width}
  height={frameSize(defaults.short).height}
  fps={defaults.short.fps}
  durationInFrames={timeline(defaults.short).frames}
  defaultProps={defaults}
  calculateMetadata={({props}) => ({fps: props.short.fps, durationInFrames: timeline(props.short).frames, ...frameSize(props.short)})}
/>;
