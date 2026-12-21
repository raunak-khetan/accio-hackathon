import bcrypt from 'bcryptjs';
import { config } from '../config/index.js';
import { signToken } from '../middleware/auth.js';
import {
  createCustomer,
  findUserByEmail,
  upsertAdmin,
} from '../models/user.model.js';
import { AppError } from '../utils/AppError.js';

const BCRYPT_ROUNDS = 10;

function normalizeEmail(email) {
  return email.trim().toLowerCase();
}

export async function registerCustomer({
  email,
  password,
  full_name,
  phone,
  default_lat,
  default_lng,
}) {
  const normalizedEmail = normalizeEmail(email);
  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

  let user;
  try {
    user = await createCustomer({
      email: normalizedEmail,
      passwordHash,
      fullName: full_name,
      phone,
      defaultLat: default_lat,
      defaultLng: default_lng,
    });
  } catch (error) {
    if (error?.code === '23505') {
      throw new AppError({
        statusCode: 409,
        code: 'EMAIL_EXISTS',
        message: 'An account with this email already exists',
      });
    }
    throw error;
  }

  return {
    token: signToken(user),
    user: {
      id: user.id,
      email: user.email,
      role: user.role,
    },
  };
}

export async function loginUser({ email, password }) {
  const normalizedEmail = normalizeEmail(email);
  const user = await findUserByEmail(normalizedEmail);

  if (!user || !user.password_hash) {
    throw new AppError({
      statusCode: 401,
      code: 'INVALID_CREDENTIALS',
      message: 'Invalid email or password',
    });
  }

  const valid = await bcrypt.compare(password, user.password_hash);
  if (!valid) {
    throw new AppError({
      statusCode: 401,
      code: 'INVALID_CREDENTIALS',
      message: 'Invalid email or password',
    });
  }

  return {
    token: signToken(user),
    user: {
      id: user.id,
      email: user.email,
      role: user.role,
    },
  };
}

export async function bootstrapAdmin() {
  if (!config.adminEmail || !config.adminPassword) {
    return null;
  }

  const passwordHash = await bcrypt.hash(config.adminPassword, BCRYPT_ROUNDS);
  return upsertAdmin({
    email: normalizeEmail(config.adminEmail),
    passwordHash,
  });
}
