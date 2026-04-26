import jwt, { type SignOptions } from 'jsonwebtoken';
import { env } from '../config/env';

export type Role = 'rider' | 'driver';

export interface AccessTokenPayload {
  sub: string;
  role: Role;
}

export interface RefreshTokenPayload {
  sub: string;
}

function decodeKey(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.includes('-----BEGIN')) {
    return trimmed.replace(/\\n/g, '\n');
  }
  return Buffer.from(trimmed, 'base64').toString('utf8');
}

function getPrivateKey(): string {
  if (!env.JWT_PRIVATE_KEY) {
    throw new Error('JWT_PRIVATE_KEY is not configured');
  }
  return decodeKey(env.JWT_PRIVATE_KEY);
}

function getPublicKey(): string {
  if (!env.JWT_PUBLIC_KEY) {
    throw new Error('JWT_PUBLIC_KEY is not configured');
  }
  return decodeKey(env.JWT_PUBLIC_KEY);
}

export function signAccessToken(payload: AccessTokenPayload): string {
  const options: SignOptions = {
    algorithm: 'RS256',
    expiresIn: env.JWT_ACCESS_TTL as SignOptions['expiresIn'],
    subject: payload.sub,
  };
  return jwt.sign({ role: payload.role }, getPrivateKey(), options);
}

export function signRefreshToken(payload: RefreshTokenPayload): string {
  const options: SignOptions = {
    algorithm: 'RS256',
    expiresIn: env.JWT_REFRESH_TTL as SignOptions['expiresIn'],
    subject: payload.sub,
    audience: 'refresh',
  };
  return jwt.sign({}, getPrivateKey(), options);
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  const decoded = jwt.verify(token, getPublicKey(), { algorithms: ['RS256'] });
  if (typeof decoded === 'string' || decoded === null) {
    throw new Error('Invalid token payload');
  }
  const sub = decoded.sub;
  const role = (decoded as { role?: unknown }).role;
  if (typeof sub !== 'string' || (role !== 'rider' && role !== 'driver')) {
    throw new Error('Invalid access token payload');
  }
  return { sub, role };
}

export function verifyRefreshToken(token: string): RefreshTokenPayload {
  const decoded = jwt.verify(token, getPublicKey(), {
    algorithms: ['RS256'],
    audience: 'refresh',
  });
  if (typeof decoded === 'string' || decoded === null) {
    throw new Error('Invalid token payload');
  }
  const sub = decoded.sub;
  if (typeof sub !== 'string') {
    throw new Error('Invalid refresh token payload');
  }
  return { sub };
}
