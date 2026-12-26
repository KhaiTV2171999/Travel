import { copyFile, mkdir, readdir } from 'node:fs/promises';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const frontendFiles = {
  'join.html': 'index.html', 'index.html': 'trip.html',
  'app.js': 'app.js', 'styles.css': 'styles.css', 'join.js': 'join.js', 'estimate.js': 'estimate.js',
  'assets/travel-landscape.webp': 'assets/travel-landscape.webp',
  'admin/index.html': 'admin/index.html', 'admin/admin.js': 'admin/admin.js',
  'admin/admin.css': 'admin/admin.css', 'admin/schema.js': 'admin/schema.js', 'admin/sheet.js': 'admin/sheet.js', 'admin/collect.js': 'admin/collect.js',
};

export async function buildFrontend(outputDirectory = join(root, 'dist')) {
  const output = resolve(outputDirectory);
  if (output === root) throw new Error('Không dùng thư mục mã nguồn làm thư mục build');
  const allowed = new Set(Object.values(frontendFiles));
  // Không để file cũ hoặc file ngoài giao diện bị public nhầm khi build lại.
  async function check(directory, prefix = '') {
    let entries;
    try { entries = await readdir(directory, { withFileTypes: true }); }
    catch (error) { if (error.code === 'ENOENT') return; throw error; }
    for (const entry of entries) {
      const relative = prefix + entry.name;
      if (entry.isSymbolicLink()) throw new Error('Không build vào thư mục chứa liên kết: ' + relative);
      if (entry.isDirectory()) await check(join(directory, entry.name), relative + '/');
      else if (!allowed.has(relative)) throw new Error('Thư mục build có file ngoài giao diện: ' + relative);
    }
  }
  await check(output);
  for (const [source, destination] of Object.entries(frontendFiles)) {
    await mkdir(dirname(join(output, destination)), { recursive: true });
    await copyFile(join(root, source), join(output, destination));
  }
  return output;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await buildFrontend();
  console.log('Frontend built: dist/ (static UI only, no server files or secrets).');
}
