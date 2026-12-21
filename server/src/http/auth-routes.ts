// POST /api/auth/login (design §6.3; requirements 1.3-1.6, 2.3). Open without a token. app.ts
// mounts the sign-in limiter and the JSON body parser in front of this router (design §6.2 step 5).
import { loginResponseSchema, loginSchema } from '@sudu/shared';
import { Router } from 'express';
import type { AuthService } from '../services/auth-service.js';
import { parseOrThrow } from './validate.js';

/** The `/api/auth` routes. Errors go to errorHandler, which Express 5 reaches from async handlers. */
export function createAuthRouter(authService: AuthService): Router {
  const router = Router();

  router.post('/login', async (req, res) => {
    const { username, password } = parseOrThrow(loginSchema, req.body);
    const token = await authService.login(username, password);
    // Parsed, so the response holds exactly `{ token }` and nothing else (1.3).
    res.status(200).json(loginResponseSchema.parse({ token }));
  });

  return router;
}
