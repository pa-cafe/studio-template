import { createHash } from 'node:crypto';
import { z } from 'zod';
export const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const text = z.string().trim().min(1).max(500);
const id = z.enum(['A', 'B', 'C']);
const revision = z.string().regex(/^[0-9a-f]{64}$/);
export const brief = z.strictObject({
  projectId: text,
  subject: text,
  goal: text,
  action: text,
  url: z.url({ protocol: /^https$/ }),
  brand: text,
  recommended: id,
});
export function packagingJob(input, brandAssets) {
  const config = {
    brief: brief.parse(input),
    brandAssets: z.strictObject({ id: z.string().regex(/^[a-z0-9-]+$/), revision }).parse(brandAssets),
  };
  return { ...config, jobId: digest(config) };
}

const jpeg = z
  .base64()
  .max(2000000)
  .refine((data) => {
    const b = Buffer.from(data, 'base64');
    return b.length > 100 && b.readUInt16BE(0) === 0xffd8 && b.readUInt16BE(b.length - 2) === 0xffd9;
  });
const pitch = z.strictObject({
  id,
  angle: text,
  audience: text,
  title: text.max(100),
  opening: text,
  story: z.array(text).min(1).max(6),
  proof: text,
  tradeoff: text,
  thumbnail: jpeg,
});
export const report = z.strictObject({
  jobId: revision,
  proposals: z
    .array(pitch)
    .length(3)
    .refine(
      (p) =>
        new Set(p.map((x) => x.id)).size === 3 &&
        new Set(p.map((x) => x.title)).size === 3 &&
        new Set(p.map((x) => x.thumbnail)).size === 3,
    ),
});
export const choice = z.strictObject({ revision, id });
export function coverArtifacts(proposals, attachments) {
  return proposals.map(({ id, title, opening }) => ({
    kind: 'cover',
    label: id + ' · ' + title,
    note: opening,
    attachmentId: z
      .string()
      .regex(/^[a-f0-9]{48}$/)
      .parse(attachments[id]),
  }));
}
