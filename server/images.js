import { pipeline } from 'node:stream/promises';
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { fail } from './validation.js';

export const imageName = /^[a-f0-9-]+\.webp$/;
const cacheControl = 'public, max-age=31536000, immutable';

export async function createImageStore(options = {}) {
  const config = options.r2 || {};
  const accountId = config.accountId ?? process.env.R2_ACCOUNT_ID;
  const endpoint = config.endpoint ?? process.env.R2_ENDPOINT ?? (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : '');
  const bucket = config.bucket ?? process.env.R2_BUCKET_NAME;
  const accessKeyId = config.accessKeyId ?? process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = config.secretAccessKey ?? process.env.R2_SECRET_ACCESS_KEY;
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) throw new Error('R2 cần R2_ACCOUNT_ID (hoặc R2_ENDPOINT), R2_BUCKET_NAME, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY');
  const publicBase = (config.publicBase ?? process.env.R2_PUBLIC_BASE_URL ?? '').replace(/\/+$/, '');
  if (publicBase && !/^https:\/\/[^?#]+$/.test(publicBase)) throw new Error('R2_PUBLIC_BASE_URL phải là URL HTTPS của public bucket hoặc custom domain');
  const client = new S3Client({ region: 'auto', endpoint, credentials: { accessKeyId, secretAccessKey }, forcePathStyle: true,
    requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED' });
  const send = command => client.send(command);
  try { await send(new ListObjectsV2Command({ Bucket: bucket, Prefix: 'trips/', MaxKeys: 1 })); }
  catch { client.destroy(); throw new Error('Không truy cập được R2. Kiểm tra endpoint, bucket và khóa Object Read & Write'); }
  return {
    close: () => client.destroy(),
    put: (trip, name, buffer) => send(new PutObjectCommand({ Bucket: bucket, Key: `trips/${trip.id}/uploads/` + name, Body: buffer, ContentType: 'image/webp', CacheControl: cacheControl })),
    remove: (trip, name) => send(new DeleteObjectCommand({ Bucket: bucket, Key: `trips/${trip.id}/uploads/` + name })),
    async list(trip) {
      const prefix = `trips/${trip.id}/uploads/`;
      const files = [];
      let token;
      do {
        const page = await send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token }));
        for (const object of page.Contents || []) {
          if (!object.Key?.startsWith(prefix)) continue;
          const name = object.Key.slice(prefix.length);
          if (imageName.test(name)) files.push({ name, url: '/uploads/' + trip.slug + '/' + name, size: object.Size || 0, modified: object.LastModified?.toISOString() || '' });
        }
        const next = page.IsTruncated ? page.NextContinuationToken : undefined;
        if (page.IsTruncated && (!next || next === token)) throw new Error('Phản hồi phân trang R2 không hợp lệ');
        token = next;
      } while (token);
      return files;
    },
    async serve(req, res, trip, name) {
      const key = `trips/${trip.id}/uploads/` + name;
      if (publicBase) return res.redirect(302, publicBase + '/' + key);
      let object;
      try { object = await send(new GetObjectCommand({ Bucket: bucket, Key: key })); }
      catch (error) { if (error.$metadata?.httpStatusCode === 404 || error.name === 'NoSuchKey') fail('Không tìm thấy ảnh', 404); throw error; }
      res.type('image/webp').set('Cache-Control', cacheControl);
      if (object.ETag) res.set('ETag', object.ETag);
      if (object.ContentLength != null) res.set('Content-Length', String(object.ContentLength));
      if (req.method === 'HEAD' || (object.ETag && req.get('if-none-match') === object.ETag)) {
        object.Body?.destroy();
        return res.status(req.method === 'HEAD' ? 200 : 304).end();
      }
      await pipeline(object.Body, res);
    },
  };
}
