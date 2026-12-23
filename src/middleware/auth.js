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

export function verifyJwtToken(token) {
  if (!token || typeof token !== 'string') {
    throw new AppError({
      statusCode: 401,
      code: 'UNAUTHORIZED',
      message: 'Missing bearer token',
    });
  }

  try {
    const payload = jwt.verify(token, getJwtSecret());
    return {
      id: payload.sub,
      role: payload.role,
    };
  } catch {
    throw new AppError({
      statusCode: 401,
      code: 'INVALID_TOKEN',
      message: 'Invalid or expired token',
    });
  }
}

function extractToken(request, allowQueryToken = false) {
  const header = request.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    return header.slice('Bearer '.length).trim();
  }

  if (allowQueryToken && typeof request.query?.token === 'string') {
    return request.query.token.trim();
  }

  if (!header || !header.startsWith('Bearer ')) {
    throw new AppError({
      statusCode: 401,
      code: 'UNAUTHORIZED',
      message: 'Missing or invalid Authorization header',
    });
  }

  return '';
}

function createAuthMiddleware(allowQueryToken, roles) {
  return (request, _response, next) => {
    let user;
    try {
      const token = extractToken(request, allowQueryToken);
      user = verifyJwtToken(token);
    } catch (error) {
      next(error);
      return;
    }

    request.user = user;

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

export function requireAuth(...roles) {
  return createAuthMiddleware(false, roles);
}

export function requireAuthOrQueryToken(...roles) {
  return createAuthMiddleware(true, roles);
}
