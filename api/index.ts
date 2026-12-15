import type { IncomingMessage, ServerResponse } from 'http';
import { createModuSyncApp } from '../server/app.ts';

let appPromise: ReturnType<typeof createModuSyncApp> | null = null;

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  if (!appPromise) {
    appPromise = createModuSyncApp().catch((err) => {
      appPromise = null;
      throw err;
    });
  }
  const app = await appPromise;
  return (app as unknown as (req: IncomingMessage, res: ServerResponse) => void)(req, res);
}
