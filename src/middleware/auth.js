import jwt from 'jsonwebtoken';
import { config } from '../config/index.js';
import { AppError } from '../utils/AppError.js';

function getJwtSecret() {
  if (!config.jwtSecret) {
    throw new AppError({
      statusCode: 500,
      code: 'AUTH_MISCONFIGURED',
      message: 'JWT_SECRET is not configured',
    });
  }

  return config.jwtSecret;
}

export function signToken(user) {
  return jwt.sign(
    { sub: user.id, role: user.role },
    getJwtSecret(),
    { expiresIn: '7d' },
  );
}

export function requireAuth(...roles) {
  return (request, _response, next) => {
    const header = request.headers.authorization;

    if (!header || !header.startsWith('Bearer ')) {
      next(
        new AppError({
          statusCode: 401,
          code: 'UNAUTHORIZED',
          message: 'Missing or invalid Authorization header',
        }),
      );
      return;
    }

    const token = header.slice('Bearer '.length).trim();
    if (!token) {
      next(
        new AppError({
          statusCode: 401,
          code: 'UNAUTHORIZED',
          message: 'Missing bearer token',
        }),
      );
      return;
    }

    let payload;
    try {
      payload = jwt.verify(token, getJwtSecret());
    } catch {
      next(
        new AppError({
          statusCode: 401,
          code: 'INVALID_TOKEN',
          message: 'Invalid or expired token',
        }),
      );
      return;
    }

    request.user = {
      id: payload.sub,
      role: payload.role,
    };

    if (roles.length > 0 && !roles.includes(request.user.role)) {
      next(
        new AppError({
          statusCode: 403,
          code: 'FORBIDDEN',
          message: 'Insufficient permissions',
        }),
      );
      return;
    }

    next();
  };
}
