import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import express, { type ErrorRequestHandler, type Express, type RequestHandler } from 'express';
import helmet from 'helmet';
import type { ApiError } from '@mmrc/shared';
import { microsoftAuthRoutes } from './auth/microsoft.ts';
import { authRoutes, readToken } from './auth/routes.ts';
import { readSession } from './auth/sessions.ts';
import type { Deps } from './deps.ts';
import { AppError } from './errors.ts';
import { eventRoutes } from './events.ts';
import type { AuthUser, Route } from './http.ts';
import { dailyMenuRoutes } from './menu/dailyMenu.ts';
import { masterMenuRoutes } from './menu/masterMenu.ts';
import { allowanceRoutes } from './money/allowance.ts';
import { historyRoutes } from './orders/history.ts';
import { orderRoutes } from './orders/orders.ts';
import { paymentRequestRoutes } from './orders/paymentRequests.ts';
import { catererRoutes } from './people/caterers.ts';
import { employeeRoutes } from './people/employees.ts';
import { meetingRoutes } from './people/meetings.ts';
import { reportRoutes } from './reports/routes.ts';

export const routes: Route[] = [
  ...authRoutes,
  ...microsoftAuthRoutes,
  ...employeeRoutes,
  ...meetingRoutes,
  ...catererRoutes,
  ...allowanceRoutes,
  ...masterMenuRoutes,
  ...dailyMenuRoutes,
  ...orderRoutes,
  ...historyRoutes,
  ...paymentRequestRoutes,
  ...reportRoutes,
  ...eventRoutes,
  {
    // For MMRC's monitoring and for Docker. It fails when the database can't be reached.
    method: 'get', path: '/health', access: 'public',
    async run({ deps }) {
      await deps.pool.query('SELECT 1');
      return { ok: true };
    },
  },
];

const SITE = fileURLToPath(new URL('../../client/dist/', import.meta.url));

// Browsers don't let another website add this header, so a forged request can't change anything.
const requireOwnHeader: RequestHandler = (req, _res, next) => {
  if (!['GET', 'HEAD'].includes(req.method) && req.get('X-Requested-With') !== 'mmrc-cafe') {
    throw new AppError(403, 'BAD_ORIGIN', 'This request did not come from MMRC Café.');
  }
  next();
};

const BUSY = new Set(['55P03', '57014', '40001', '40P01']); // lock wait, slow query, retries used up

const sendError: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) return next(error);
  const reply = (status: number, body: ApiError) => res.status(status).json(body);
  if (error instanceof AppError) return reply(error.status, { code: error.code, message: error.message, ...error.extra });
  if (typeof error?.status === 'number' && error.status < 500) {
    return reply(error.status, { code: 'BAD_REQUEST', message: 'The request could not be read.' });
  }
  if (BUSY.has(error?.code)) {
    return reply(503, { code: 'BUSY', message: 'The system is busy. Nothing was changed. Please try again.' });
  }
  console.error(error);
  return reply(500, { code: 'SERVER_ERROR', message: 'Something went wrong. Nothing was changed. Please try again.' });
};

export function createApp(deps: Deps): Express {
  const app = express();
  const https = deps.config.publicUrl.startsWith('https:');
  app.disable('x-powered-by');
  app.set('trust proxy', deps.config.trustProxy);
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        'img-src': ["'self'", 'data:', 'blob:'],
        'font-src': ["'self'"],
        'style-src': ["'self'", "'unsafe-inline'"],
        'manifest-src': ["'self'"],
        'worker-src': ["'self'", 'blob:'],
        'media-src': ["'self'", 'blob:'],
        'upgrade-insecure-requests': https ? [] : null,
      },
    },
    strictTransportSecurity: https,
  }));
  app.use((_req, res, next) => {
    res.set('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
    next();
  });

  const api = express.Router();
  api.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  api.use(requireOwnHeader, express.json({ limit: '100kb' }));
  for (const route of routes) {
    api[route.method](route.path, async (req, res) => {
      const now = deps.clock.now();
      const token = readToken(req);
      const user = token ? await readSession(deps.pool, token, now, req.get('X-Idle') === '1') : null;
      if (route.access !== 'public') {
        if (!user) throw new AppError(401, 'SIGNED_OUT', 'Please log in to continue.');
        const allowed = Array.isArray(route.access) ? route.access : [route.access];
        if (route.access !== 'signed_in' && !allowed.includes(user.role)) {
          throw new AppError(403, 'NOT_ALLOWED', 'Your login does not have access to this.');
        }
      }
      // Public routes are the only ones that can see no user, and they check for it themselves.
      const result = await route.run({ deps, req, res, now, user: user as AuthUser });
      if (res.headersSent) return;
      if (result === undefined) res.status(204).end();
      else res.json(result);
    });
  }
  api.use(() => {
    throw new AppError(404, 'NOT_FOUND', 'Not found');
  });
  app.use('/api', api);

  if (existsSync(`${SITE}index.html`)) {
    app.use('/assets', express.static(`${SITE}assets`, { immutable: true, maxAge: '1y', fallthrough: false }));
    app.use(express.static(SITE, {
      index: false,
      setHeaders(res, filePath) {
        if (filePath.endsWith('sw.js')) {
          res.set('Cache-Control', 'no-cache');
          res.set('Service-Worker-Allowed', '/');
        } else if (filePath.endsWith('.webmanifest')) {
          res.set('Content-Type', 'application/manifest+json; charset=utf-8');
          res.set('Cache-Control', 'no-cache');
        } else if (filePath.endsWith('offline.html')) {
          res.set('Cache-Control', 'no-cache');
        }
      },
    }));
    // Page addresses such as /orders are handled in the browser.
    app.get('/{*page}', (_req, res) => res.set('Cache-Control', 'no-cache').sendFile(`${SITE}index.html`));
  }
  app.use(sendError);
  return app;
}
