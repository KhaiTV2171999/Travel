export const productionFrontend = 'https://cungdichoithoi.funi.io.vn';
const renderFrontends = [productionFrontend, 'https://cungdichoithoi.vercel.app'];

export function originConfig(options = {}, env = process.env) {
  const configured = options.publicOrigin !== undefined
    ? [options.publicOrigin]
    : [env.PUBLIC_ORIGIN, env.RENDER_EXTERNAL_URL, ...(env.RENDER === 'true' ? renderFrontends : [])];
  const extra = options.allowedOrigins ?? (env.ALLOWED_ORIGINS || '').split(',');
  const origins = new Set();
  for (const input of [...configured, ...extra].filter(Boolean)) {
    let url;
    try { url = new URL(input.trim()); } catch { throw new Error('Origin phải là URL HTTP(S) đầy đủ'); }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('Origin chỉ chứa protocol và tên miền, không có đường dẫn hoặc khóa');
    origins.add(url.origin);
  }
  return { origins, secureCookies: Array.from(origins).some(origin => origin.startsWith('https://')) };
}
