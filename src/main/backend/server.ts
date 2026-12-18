import cors from 'cors';
import express from 'express';
import { createServer, type Server as HttpServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import type { AddressInfo } from 'node:net';
import { Server as SocketIOServer } from 'socket.io';
import { createExpressMiddleware } from '@trpc/server/adapters/express';
import { appRouter } from '../trpc/router';
import { createContext } from '../trpc/context';
import { errorHandler } from './middleware/error-handler';
import { registerRealtimeSocket } from './realtime';
import { registerRoutes } from './routes';

function getLanIp(): string {
  const nets = networkInterfaces();
  for (const iface of Object.values(nets)) {
    for (const net of iface ?? []) {
      if (net.family === 'IPv4' && !net.internal) return net.address;
    }
  }
  return '127.0.0.1';
}

export interface BackendServer {
  url: string;
  io: SocketIOServer;
  close: () => Promise<void>;
}

async function listen(httpServer: HttpServer, port: number, host: string): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(port, host, () => {
      const address = httpServer.address();
      if (!address || typeof address === 'string') {
        reject(new Error('Unable to determine backend port.'));
        return;
      }
      resolve((address as AddressInfo).port);
    });
  });
}

import { getSettings } from '../config/settings';

const ALLOWED_ORIGIN_RE =
  /^(file:\/\/|app:\/\/|null$|https?:\/\/(localhost|127\.0\.0\.1|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})(:\d+)?$)/i;

function corsOriginCheck(origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void): void {
  if (!origin || ALLOWED_ORIGIN_RE.test(origin)) {
    callback(null, true);
  } else {
    callback(new Error(`Origin ${origin} not allowed by CareFlow CORS policy`));
  }
}

export async function startBackendServer(port = Number(process.env.CLINIC_API_PORT ?? 0)): Promise<BackendServer> {
  const settings = getSettings();
  const isLanServer = settings.serverMode === 'lan-server';
  const host = isLanServer ? '0.0.0.0' : '127.0.0.1';
  const resolvedPort = settings.lanPort || port;
  const app = express();
  const httpServer = createServer(app);
  const io = new SocketIOServer(httpServer, {
    cors: { origin: corsOriginCheck, credentials: true },
  });

  app.use(cors({ origin: corsOriginCheck, credentials: true }));
  app.use(express.json({ limit: '250mb' }));
  app.use(express.urlencoded({ limit: '250mb', extended: true }));
  app.get('/health', (_req, res) => {
    res.json({ ok: true, service: 'clinic-backend' });
  });

  app.use(
    '/trpc',
    createExpressMiddleware({
      router: appRouter,
      createContext,
    }),
  );

  registerRoutes(app, io);
  registerRealtimeSocket(io);
  app.use(errorHandler);

  const actualPort = await listen(httpServer, resolvedPort, host);

  const bindHost = host === '0.0.0.0' ? getLanIp() : '127.0.0.1';
  return {
    url: `http://${bindHost}:${actualPort}`,
    io,
    close: async () => {
      await new Promise<void>((resolve) => io.close(() => resolve()));
      await new Promise<void>((resolve, reject) => {
        // io.close() already closes the attached HTTP server, so "not running" here is expected.
        httpServer.close((error) => {
          if (error && (error as NodeJS.ErrnoException).code !== 'ERR_SERVER_NOT_RUNNING') {
            reject(error);
            return;
          }
          resolve();
        });
      });
    },
  };
}
