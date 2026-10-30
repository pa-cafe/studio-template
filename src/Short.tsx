import React from 'react';
import {AbsoluteFill, Audio, OffthreadVideo, Sequence, staticFile, useCurrentFrame, useVideoConfig} from 'remotion';
import {BRoll} from './broll';
import {cueAt, subtitleCues, timeline, type Short as ShortSpec, type Theme, type TimedBeat} from './spec';
import {mix, ThemeProvider, useTheme} from './theme';

export type ShortProps = {short: ShortSpec; theme: Theme};

/**
 * The short, vertical 1080×1920 or landscape 1920×1080 (short.json aspect): A beats show the host's A-roll full-bleed, B beats show a B-roll in the content box
 * under the channel header, and one subtitle band sits over the lower third for both. Timing comes from spec.ts.
 */
export const Short: React.FC<ShortProps> = ({short, theme}) => {
  const plan = timeline(short);
  const cues = subtitleCues(short);
  return <ThemeProvider theme={theme}>
    <AbsoluteFill style={{background: theme.colors.background, fontFamily: theme.font}}>
      {plan.beats.map((beat) => <Sequence key={beat.id} from={beat.startFrame} durationInFrames={beat.frames} name={`${beat.roll} · ${beat.id}`}>
        {beat.roll === 'A' ? <ARoll beat={beat} src={short.aroll} fps={short.fps} /> : <BBeat beat={beat} fps={short.fps} />}
      </Sequence>)}
      <Subtitles cues={cues} />
      {short.voice && <Audio src={staticFile(short.voice)} />}
    </AbsoluteFill>
  </ThemeProvider>;
};

const ARoll: React.FC<{beat: TimedBeat; src: string | undefined; fps: number}> = ({beat, src, fps}) => {
  const theme = useTheme();
  return <AbsoluteFill data-roll="A">
    {src
      ? <OffthreadVideo src={staticFile(src)} muted trimBefore={Math.round((beat.arollFrom ?? 0) * fps) || undefined} style={{width: '100%', height: '100%', objectFit: 'cover'}} />
      : <Placeholder />}
    <div style={{position: 'absolute', top: 56, left: 48, padding: '12px 26px', borderRadius: 999, background: mix(theme.colors.caption, 80), color: theme.colors.onCaption, fontSize: 36, fontWeight: 800}}>{theme.channel.name}</div>
  </AbsoluteFill>;
};

/** Stands in for the host until short.json names an A-roll file, so the default short renders on a fresh clone. */
const Placeholder: React.FC = () => {
  const theme = useTheme();
  return <AbsoluteFill data-aroll-placeholder style={{background: `linear-gradient(160deg, ${theme.colors.primary}, ${mix(theme.colors.primary, 55)})`, alignItems: 'center', justifyContent: 'center', gap: 36}}>
    <div style={{width: 360, height: 360, borderRadius: 999, background: mix(theme.colors.onPrimary, 22), border: `10px solid ${mix(theme.colors.onPrimary, 70)}`, display: 'flex', alignItems: 'center', justifyContent: 'center', color: theme.colors.onPrimary, fontSize: 180, fontWeight: 900}}>A</div>
    <div style={{color: theme.colors.onPrimary, fontSize: 64, fontWeight: 900}}>A-roll</div>
    <div style={{color: mix(theme.colors.onPrimary, 85), fontSize: 38, fontWeight: 600}}>npm run aroll → public/aroll.mp4</div>
  </AbsoluteFill>;
};

/** The Shorts shell around a B-roll: channel header on top, content box in the middle. */
const BBeat: React.FC<{beat: TimedBeat & {roll: 'B'}; fps: number}> = ({beat, fps}) => {
  const theme = useTheme();
  return <AbsoluteFill data-roll="B">
    <div style={{position: 'absolute', top: 70, left: 0, width: '100%', textAlign: 'center', color: theme.colors.text}}>
      <div style={{fontSize: 34, fontWeight: 800, color: theme.colors.primary, letterSpacing: '0.08em'}}>#{theme.channel.tag || 'Shorts'}</div>
      <div style={{fontSize: 52, fontWeight: 900, letterSpacing: '0.04em'}}>{theme.channel.name}</div>
    </div>
    <BRoll spec={beat.broll} fps={fps} frames={beat.frames} />
  </AbsoluteFill>;
};

const Subtitles: React.FC<{cues: ReturnType<typeof subtitleCues>}> = ({cues}) => {
  const theme = useTheme();
  const cue = cueAt(cues, useCurrentFrame()), {width, height} = useVideoConfig(), landscape = width > height;
  if (!cue) return null;
  // Over the lower third on a vertical short; on a landscape one, along the bottom edge under the content band.
  return <AbsoluteFill data-subtitle style={{justifyContent: 'flex-end', alignItems: 'center', paddingBottom: landscape ? 56 : 300, paddingLeft: 48, paddingRight: 48}}>
    <div style={{maxWidth: landscape ? 1500 : 940, fontSize: 56, fontWeight: 760, lineHeight: 1.3, textAlign: 'center', color: theme.colors.onCaption, background: mix(theme.colors.caption, 92), padding: '18px 30px', borderRadius: 14,
      border: `1px solid ${mix(theme.colors.onCaption, 18)}`, boxShadow: `0 10px 28px ${mix(theme.colors.caption, 54)}`}}>{cue.text}</div>
  </AbsoluteFill>;
};
