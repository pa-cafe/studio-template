import React from 'react';
import type {BRollSpec, Focus, Tag as TagSpec} from '../spec';
import type {CameraKey} from './camera';
import {ImageCard, PointsCard, Tag, TitleCard, useContent, VideoCard} from './parts';


const keys = (focus: Focus[] | undefined, fps: number): CameraKey[] => (focus ?? []).map((key) => ({from: Math.round(key.at * fps), x: key.x, y: key.y, zoom: key.zoom}));

const Tags: React.FC<{tags: TagSpec[] | undefined; fps: number}> = ({tags, fps}) => {
  const content = useContent();
  return tags?.length
  ? <div style={{position: 'absolute', left: content.side + 24, right: content.side + 24, top: 24, display: 'flex', flexDirection: 'column', gap: 18}}>
    {tags.map((tag, i) => <Tag key={i} text={tag.text} kicker={tag.kicker} from={Math.round((tag.at ?? 0) * fps)} />)}
  </div>
  : null;
};

/** One B-roll beat inside the content box. Add a kind here and in spec.ts's brollSchema to give bots a new picture. */
export const BRoll: React.FC<{spec: BRollSpec; fps: number; frames: number}> = ({spec, fps, frames}) => {
  const body = (() => {
    switch (spec.kind) {
      case 'title': return <TitleCard kicker={spec.kicker} text={spec.text} />;
      case 'points': return <PointsCard title={spec.title} items={spec.items} frames={frames} />;
      case 'image': return <ImageCard src={spec.src} aspect={spec.aspect ?? 16 / 9} camera={keys(spec.focus, fps)} />;
      case 'video': return <VideoCard src={spec.src} aspect={spec.aspect ?? 16 / 9} camera={keys(spec.focus, fps)} trimBefore={Math.round((spec.trimBefore ?? 0) * fps)} playbackRate={spec.playbackRate ?? 1} />;
    }
  })();
  const content = useContent();
  return <div data-broll={spec.kind} style={{position: 'absolute', left: 0, right: 0, top: content.top, height: content.height, display: 'flex', alignItems: 'center', justifyContent: 'center'}}>
    {body}
    {(spec.kind === 'image' || spec.kind === 'video') && <Tags tags={spec.tags} fps={fps} />}
  </div>;
};
