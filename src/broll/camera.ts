import {Easing, interpolate} from 'remotion';

/** A camera key in frames from the start of the beat: `x`, `y` are the point to look at (0–1 of the picture), `zoom` ≥ 1. */
export type CameraKey = {from: number; x: number; y: number; zoom: number};

/** The largest box with the footage's aspect ratio that fits `max`, so the mask hugs the picture. */
export function fitBox(max: {width: number; height: number}, aspect: number): {width: number; height: number} {
  const width = Math.min(max.width, max.height * aspect);
  return {width: Math.round(width), height: Math.round(width / aspect)};
}

const ease = Easing.bezier(0.16, 1, 0.3, 1);
const clamp = (value: number, limit: number) => Math.max(-limit, Math.min(limit, value));

/**
 * Where the camera is at `frame`: eases from each key to the next over `duration` frames.
 * A pure function of the frame, so seeking forwards or backwards lands on the same picture.
 */
export function cameraAt(frame: number, keys: CameraKey[], duration = 18): {x: number; y: number; zoom: number} {
  const sorted = [...keys].sort((a, b) => a.from - b.from);
  let state = {x: .5, y: .5, zoom: 1};
  for (const key of sorted) {
    if (frame < key.from) break;
    const k = interpolate(frame, [key.from, key.from + duration], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: ease});
    state = {x: state.x + (key.x - state.x) * k, y: state.y + (key.y - state.y) * k, zoom: state.zoom + (key.zoom - state.zoom) * k};
  }
  return state;
}

/** CSS transform that brings the focus point toward the centre without exposing the mask's edge. */
export function cameraTransform({x, y, zoom}: {x: number; y: number; zoom: number}): string {
  const z = Math.max(1, zoom);
  const limit = (z - 1) / 2;
  const tx = clamp(-(x - .5) * z, limit);
  const ty = clamp(-(y - .5) * z, limit);
  return `translate(${(tx * 100).toFixed(3)}%, ${(ty * 100).toFixed(3)}%) scale(${z.toFixed(4)})`;
}
