import React from 'react';
import {Easing, Img, OffthreadVideo, interpolate, staticFile, useCurrentFrame, useVideoConfig} from 'remotion';
import {mix, useTheme} from '../theme';
import {cameraAt, cameraTransform, fitBox, type CameraKey} from './camera';

/**
 * The part of the frame a B-roll may use: below the channel header and above the subtitles
 * (header at the top, content box in the middle, captions over the lower third): tall and nearly full width on a vertical
 * short, a centred wide band on a landscape one.
 */
export function useContent() {
  const {width, height} = useVideoConfig();
  const box = width > height ? {top: 140, height: 700, side: 300} : {top: 210, height: 1150, side: 48};
  return {...box, width: width - box.side * 2};
}

/** 0 → 1 over a few frames from `from`; drives every entrance so a seek lands on the same picture. */
export function useEntrance(from: number, frames = 14): number {
  const frame = useCurrentFrame();
  return interpolate(frame, [from, from + frames], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.bezier(0.16, 1, 0.3, 1)});
}

/** Rounded mask with the theme's shadow on the picture itself; the camera keys push in on the part that matters. */
const Frame: React.FC<{aspect: number; camera: CameraKey[]; label?: string; children: React.ReactNode}> = ({aspect, camera, label, children}) => {
  const theme = useTheme();
  const frame = useCurrentFrame();
  const content = useContent();
  const box = fitBox({width: content.width, height: content.height}, aspect);
  return <div data-broll-mask aria-label={label} style={{position: 'relative', width: box.width, height: box.height, flexShrink: 0, borderRadius: theme.radius, overflow: 'hidden', boxShadow: `0 24px 48px -16px ${mix(theme.colors.text, 45)}`}}>
    <div style={{position: 'absolute', inset: 0, transform: cameraTransform(cameraAt(frame, camera)), transformOrigin: '50% 50%'}}>{children}</div>
  </div>;
};

/** Muted footage; the render script checks beforehand that it lasts the whole beat. */
export const VideoCard: React.FC<{src: string; aspect: number; camera: CameraKey[]; trimBefore: number; playbackRate: number}> = ({src, aspect, camera, trimBefore, playbackRate}) => (
  <Frame aspect={aspect} camera={camera} label={src}>
    <OffthreadVideo src={staticFile(src)} muted trimBefore={trimBefore || undefined} playbackRate={playbackRate} style={{display: 'block', width: '100%', height: '100%'}} />
  </Frame>
);

export const ImageCard: React.FC<{src: string; aspect: number; camera: CameraKey[]}> = ({src, aspect, camera}) => (
  <Frame aspect={aspect} camera={camera} label={src}>
    <Img src={staticFile(src)} alt="" style={{display: 'block', width: '100%', height: '100%', objectFit: 'cover'}} />
  </Frame>
);

/** A small label over the footage; it fades and slides in at `from`. */
export const Tag: React.FC<{text: string; kicker?: string; from: number; size?: number}> = ({text, kicker, from, size = 44}) => {
  const theme = useTheme();
  const t = useEntrance(from);
  return <div data-broll-tag style={{opacity: t, visibility: t <= .001 ? 'hidden' : 'visible', transform: `translateY(${(1 - t) * 14}px)`, alignSelf: 'flex-start',
    padding: '14px 26px', borderRadius: Math.min(theme.radius, 20), background: mix(theme.colors.caption, 88), borderLeft: `8px solid ${theme.colors.primary}`, boxShadow: `0 12px 28px -12px ${mix(theme.colors.text, 50)}`, color: theme.colors.onCaption, whiteSpace: 'pre-line'}}>
    {kicker && <div style={{fontSize: Math.round(size * .6), fontWeight: 800, color: theme.colors.primary, marginBottom: 4}}>{kicker}</div>}
    <div style={{fontSize: size, fontWeight: 700, lineHeight: 1.2}}>{text}</div>
  </div>;
};

export const TitleCard: React.FC<{kicker?: string; text: string}> = ({kicker, text}) => {
  const theme = useTheme();
  const t = useEntrance(0, 18);
  const content = useContent();
  return <div data-broll-title style={{width: content.width, padding: '72px 64px', boxSizing: 'border-box', borderRadius: theme.radius, background: theme.colors.surface, boxShadow: `0 24px 48px -16px ${mix(theme.colors.text, 30)}`,
    opacity: t, transform: `translateY(${(1 - t) * 30}px) scale(${.96 + t * .04})`}}>
    {kicker && <div style={{display: 'inline-block', padding: '10px 26px', borderRadius: 999, background: theme.colors.primary, color: theme.colors.onPrimary, fontSize: 40, fontWeight: 800, marginBottom: 36}}>{kicker}</div>}
    <div style={{fontSize: 92, fontWeight: 900, lineHeight: 1.15, color: theme.colors.text}}>{text}</div>
  </div>;
};

/** A short list that builds one line at a time across the beat. */
export const PointsCard: React.FC<{title?: string; items: string[]; frames: number}> = ({title, items, frames}) => {
  const theme = useTheme();
  const step = Math.max(6, Math.floor(frames * .7 / items.length));
  const content = useContent();
  return <div data-broll-points style={{width: content.width, padding: '64px 56px', boxSizing: 'border-box', borderRadius: theme.radius, background: theme.colors.surface, boxShadow: `0 24px 48px -16px ${mix(theme.colors.text, 30)}`, display: 'flex', flexDirection: 'column', gap: 34}}>
    {title && <div style={{fontSize: 64, fontWeight: 900, color: theme.colors.text, marginBottom: 8}}>{title}</div>}
    {items.map((item, i) => <Point key={i} n={i + 1} text={item} from={i * step} />)}
  </div>;
};

const Point: React.FC<{n: number; text: string; from: number}> = ({n, text, from}) => {
  const theme = useTheme();
  const t = useEntrance(from);
  return <div style={{display: 'flex', alignItems: 'center', gap: 28, opacity: t, transform: `translateX(${(1 - t) * -40}px)`}}>
    <div style={{flex: '0 0 auto', width: 84, height: 84, borderRadius: 999, background: theme.colors.primary, color: theme.colors.onPrimary, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 46, fontWeight: 900}}>{n}</div>
    <div style={{fontSize: 56, fontWeight: 800, lineHeight: 1.2, color: theme.colors.text}}>{text}</div>
  </div>;
};
