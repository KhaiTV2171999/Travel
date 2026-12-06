import { openPostgresStore } from './postgres.js';

export async function connectStore(options = {}) {
  if (options.store) return options.store;
  const databaseUrl = options.databaseUrl ?? process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('Cần DATABASE_URL của Neon PostgreSQL');
  return openPostgresStore(databaseUrl);
}
