import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import { createCyberxcapeApp } from './server/app.ts';

// Load .env without letting platform placeholder defaults (e.g. MY_ADMIN_PASSWORD,
// https://YOUR-PROJECT.supabase.co, or default ADMIN_ID=ADMIN) mask real .env values.
const envPath = path.resolve(process.cwd(), '.env');
if (fs.existsSync(envPath)) {
  const parsed = dotenv.parse(fs.readFileSync(envPath));
  const isPlaceholder = (key: string, val: string | undefined) =>
    !val ||
    val.startsWith('MY_') ||
    val.includes('YOUR-PROJECT') ||
    (key === 'ADMIN_ID' && val === 'ADMIN');
  for (const [key, val] of Object.entries(parsed)) {
    if (key === 'PORT' || key === 'NODE_ENV') continue;
    if (isPlaceholder(key, process.env[key]) && !isPlaceholder(key, val)) {
      process.env[key] = val;
    }
  }
}

const PORT = Number(process.env.PORT) || 3000;

async function startServer() {
  const { app, ready, store, close, releaseLock } = createCyberxcapeApp();

  try {
    await ready;
  } catch (err) {
    console.error('Could not load saved state from the database. Check SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY and that supabase/schema.sql has been run.');
    console.error(err);
    process.exit(1);
  }
  console.log(
    store.kind === 'supabase'
      ? 'Storage: Supabase (data survives restarts).'
      : 'Storage: local file .cyberxcape-state.json (set SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY to use Supabase).'
  );

  // Write any pending changes before the process stops (Cloud Run sends SIGTERM).
  const shutdown = async (signal: string) => {
    console.log(`${signal} received, saving state...`);
    close();
    try {
      await store.flush();
    } catch (err) {
      console.error('Final save failed:', err);
    }
    try {
      await releaseLock();
    } catch (err) {
      console.error('Runtime lock release failed:', err);
    }
    process.exit(0);
  };
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  process.once('SIGINT', () => void shutdown('SIGINT'));

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, allowedHosts: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`CYBERXCAPE server listening on http://localhost:${PORT}`);
  });
}

void startServer();
