import assert from 'node:assert/strict';
import test from 'node:test';
import { speakingPoses } from '../tools/live2d.mjs';

const speech = ['ParamEyeLOpen', 'ParamEyeROpen', 'ParamMouthOpenY'];

test('the speech sheet matches the local presenter row and column order', () => {
  const poses = speakingPoses([...speech, 'ParamAngleX', 'ParamEyeBallX']);
  assert.equal(poses.length, 72);
  for (let i = 0; i < 9; i++) {
    const row = poses.slice(i * 8, i * 8 + 8);
    assert.deepEqual(row.map((p) => p.ParamMouthOpenY), [0, 1 / 3, 2 / 3, 1, 0, 1 / 3, 2 / 3, 1]);
    assert.deepEqual(row.map((p) => p.ParamEyeLOpen), [1, 1, 1, 1, 0, 0, 0, 0]);
    assert.ok(row.every((p) => p.ParamEyeLOpen === p.ParamEyeROpen && p.ParamAngleX === (i - 4) * 3.5));
    assert.ok(row.every((p) => p.ParamEyeBallX === (i - 4) * 0.08));
  }
});

test('a new character needs eyes and mouth but can omit head tracking', () => {
  for (const id of speech) {
    assert.throws(() => speakingPoses(speech.filter((name) => name !== id)), new RegExp(id));
  }
  assert.deepEqual(Object.keys(speakingPoses(speech)[0]).sort(), speech);
});
