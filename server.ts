import 'dotenv/config';
import path from 'node:path';
import express from 'express';
import { createCyberxcapeApp } from './server/app.ts';

const PORT = Number(process.env.PORT) || 3000;

async function startServer() {
  const { app, ready, store } = createCyberxcapeApp();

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
    try {
      await store.flush();
    } catch (err) {
      console.error('Final save failed:', err);
    }
    process.exit(0);
  };
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  process.once('SIGINT', () => void shutdown('SIGINT'));

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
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
