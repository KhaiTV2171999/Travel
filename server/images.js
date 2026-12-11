import { pipeline } from 'node:stream/promises';
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import sharp from 'sharp';
import { fail } from './validation.js';

export const imageName = /^[a-f0-9-]+\.webp$/;
const cacheControl = 'public, max-age=31536000, immutable';

const cdnControl = 'public, max-age=86400'; // CDN chỉ giữ 1 ngày, vì chuyến có thể bị đóng
export const thumbWidths = [240, 480, 1200];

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
  // Ảnh thu nhỏ giữ trong bộ nhớ, bỏ bản cũ nhất khi quá 20 MB.
  const thumbs = new Map();
  let thumbBytes = 0;
  async function thumbnail(key, width) {
    const id = width + ':' + key;
    const cached = thumbs.get(id);
    if (cached) { thumbs.delete(id); thumbs.set(id, cached); return cached; }
    const job = (async () => {
      const object = await send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      const buffer = await sharp(Buffer.from(await object.Body.transformToByteArray())).resize({ width, height: width, fit: 'outside', withoutEnlargement: true }).webp({ quality: 78, effort: 2 }).toBuffer();
      thumbBytes += buffer.length;
      return buffer;
    })();
    thumbs.set(id, job);
    try {
      const buffer = await job;
      for (const [old, value] of thumbs) {
        if (thumbBytes <= 20 * 1024 * 1024) break;
        if (old === id) continue;
        const dropped = await value.catch(() => null);
        if (dropped && thumbs.get(old) === value) { thumbs.delete(old); thumbBytes -= dropped.length; }
      }
      return buffer;
    } catch (error) { thumbs.delete(id); throw error; }
  }
  try { await send(new ListObjectsV2Command({ Bucket: bucket, Prefix: 'trips/', MaxKeys: 1 })); }
  catch { client.destroy(); throw new Error('Không truy cập được R2. Kiểm tra endpoint, bucket và khóa Object Read & Write'); }
  return {
    close: () => client.destroy(),
    put: (trip, name, buffer) => send(new PutObjectCommand({ Bucket: bucket, Key: `trips/${trip.id}/uploads/` + name, Body: buffer, ContentType: 'image/webp', CacheControl: cacheControl })),
    remove: (trip, name) => { for (const width of thumbWidths) { const id = width + ':' + `trips/${trip.id}/uploads/` + name; thumbs.get(id)?.then(buffer => { thumbBytes -= buffer.length; }, () => {}); thumbs.delete(id); } return send(new DeleteObjectCommand({ Bucket: bucket, Key: `trips/${trip.id}/uploads/` + name })); },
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
    async serve(req, res, trip, name, width) {
      const key = `trips/${trip.id}/uploads/` + name;
      if (thumbWidths.includes(width)) {
        const etag = `"${name}-${width}"`; // nội dung của một tên file không bao giờ đổi
        res.type('image/webp').set({ 'Cache-Control': cacheControl, 'CDN-Cache-Control': cdnControl, ETag: etag });
        if (req.get('if-none-match') === etag) return res.status(304).end();
        try { return res.send(await thumbnail(key, width)); }
        catch (error) {
          res.removeHeader('Cache-Control'); res.removeHeader('CDN-Cache-Control'); res.removeHeader('ETag');
          if (error.$metadata?.httpStatusCode === 404 || error.name === 'NoSuchKey') fail('Không tìm thấy ảnh', 404);
          throw error;
        }
      }
      if (publicBase) return res.redirect(302, publicBase + '/' + key);
      let object;
      try { object = await send(new GetObjectCommand({ Bucket: bucket, Key: key })); }
      catch (error) { if (error.$metadata?.httpStatusCode === 404 || error.name === 'NoSuchKey') fail('Không tìm thấy ảnh', 404); throw error; }
      res.type('image/webp').set({ 'Cache-Control': cacheControl, 'CDN-Cache-Control': cdnControl });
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
