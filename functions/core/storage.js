// Lesson pictures and audio in the private bucket "lessons" (Neon Object Storage).
// The browser never gets a storage key: only a link for one file, for a short time.
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { randomUUID } from 'node:crypto';
import { ApiError } from './errors.js';

const BUCKET = 'lessons';
const READ_SECONDS = 60 * 60; // long enough to finish a lesson
const UPLOAD_SECONDS = 5 * 60;
const MB = 1024 * 1024;
// SVG is left out on purpose: it can carry scripts.
const KINDS = {
  image: { max: 5 * MB, types: { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' } },
  audio: { max: 15 * MB, types: { 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/webm': 'webm' } },
};

let client;
// Neon gives the Function its AWS_* settings. Neon needs path-style addresses.
const s3 = () => (client ??= new S3Client({ forcePathStyle: true, requestChecksumCalculation: 'WHEN_REQUIRED' }));

export function fileKind(kind) {
  if (!Object.hasOwn(KINDS, kind ?? '')) throw new ApiError(400, 'invalid');
  return kind;
}

const prefix = (lessonId, kind) => `${lessonId}/${kind}-`;

// A form the browser can post one file to. Neon checks the type and size.
export async function signUpload(lessonId, kind, contentType) {
  const { max, types } = KINDS[fileKind(kind)];
  if (!Object.hasOwn(types, contentType ?? '')) throw new ApiError(400, 'file_type');
  const key = `${prefix(lessonId, kind)}${randomUUID()}.${types[contentType]}`;
  const { url, fields } = await createPresignedPost(s3(), {
    Bucket: BUCKET,
    Key: key,
    Fields: { 'Content-Type': contentType },
    Conditions: [['content-length-range', 1, max], ['eq', '$Content-Type', contentType]],
    Expires: UPLOAD_SECONDS,
  });
  return { key, url, fields };
}

// The key must belong to this lesson, and the file must really be there.
export async function checkUploaded(lessonId, kind, key) {
  if (typeof key !== 'string' || !key.startsWith(prefix(lessonId, fileKind(kind))) || !/^[\w./-]+$/.test(key)) {
    throw new ApiError(400, 'invalid');
  }
  try {
    await s3().send(new HeadObjectCommand({ Bucket: BUCKET, Key: key }));
  } catch (err) {
    if (err?.$metadata?.httpStatusCode === 404) throw new ApiError(400, 'file_missing');
    throw err;
  }
}

export const signRead = (key) => (key
  ? getSignedUrl(s3(), new GetObjectCommand({ Bucket: BUCKET, Key: key }), { expiresIn: READ_SECONDS })
  : null);

// A file that stays behind costs a little space but breaks nothing, so only log.
export async function deleteFiles(keys) {
  await Promise.all(keys.filter(Boolean).map((key) => s3()
    .send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key }))
    .catch((err) => console.error('file not deleted', err?.name))));
}
