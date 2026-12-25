import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import type { NextFunction, Request, Response } from 'express';
import type { Database } from './db.js';
import type { Role, User } from './types.js';
import { AppError } from './errors.js';
import { logger } from './logger.js';

export interface AuthPayload {
  sub: string;
  email: string;
  name: string;
  role: Role;
}

declare global {
  namespace Express {
    interface Request {
      user?: User;
    }
  }
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function signToken(user: User, secret: string, expiresIn: string): string {
  const payload: AuthPayload = {
    sub: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
  };
  return jwt.sign(payload, secret, { expiresIn: expiresIn as jwt.SignOptions['expiresIn'] });
}

export function verifyToken(token: string, secret: string): AuthPayload {
  return jwt.verify(token, secret) as AuthPayload;
}

export function requireAuth(jwtSecret: string) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return next(new AppError(401, 'Authentication required'));
    }
    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      return next(new AppError(401, 'Authentication required'));
    }
    try {
      const payload = verifyToken(token, jwtSecret);
      req.user = {
        id: payload.sub,
        email: payload.email,
        name: payload.name,
        role: payload.role,
      };
      next();
    } catch {
      next(new AppError(401, 'Invalid or expired token'));
    }
  };
}

export function requireAdmin(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) {
    return next(new AppError(401, 'Authentication required'));
  }
  if (req.user.role !== 'admin') {
    return next(new AppError(403, 'Admin privileges required'));
  }
  next();
}

export async function seedAdmin(
  db: Database,
  email: string,
  password: string
): Promise<void> {
  const normalized = email.trim().toLowerCase();
  const existing = await db.query<{ id: string; role: string }>(
    'SELECT id, role FROM users WHERE email = $1',
    [normalized]
  );
  if (existing.rows.length > 0) {
    if (existing.rows[0].role !== 'admin') {
      await db.query("UPDATE users SET role = 'admin' WHERE id = $1", [existing.rows[0].id]);
    }
    return;
  }
  const passwordHash = await hashPassword(password);
  await db.query(
    `INSERT INTO users (id, email, password_hash, name, role)
     VALUES ($1, $2, $3, $4, 'admin')`,
    [crypto.randomUUID(), normalized, passwordHash, 'Match Admin']
  );
  logger.info('Seeded admin user', { email: normalized });
}
