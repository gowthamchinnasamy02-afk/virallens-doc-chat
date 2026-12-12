import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { UserDTO } from '@virallens/shared';
import type { AppDatabase } from '../db/database.js';
import { HttpError } from '../errors.js';

interface UserRow {
  id: string;
  name: string;
  email: string;
  password_hash: string;
  created_at: string;
}

export interface JwtPayload {
  sub: string;
  email: string;
  name: string;
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function toUserDTO(row: Pick<UserRow, 'id' | 'name' | 'email' | 'created_at'>): UserDTO {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    createdAt: row.created_at,
  };
}

export class AuthService {
  constructor(
    private readonly database: AppDatabase,
    private readonly jwtSecret: string,
  ) {}

  public signup(input: { name: string; email: string; password: string }): {
    user: UserDTO;
    token: string;
  } {
    const emailNormalized = input.email.trim().toLowerCase();
    const existing = this.database.db
      .prepare('SELECT id FROM users WHERE email = ?')
      .get(emailNormalized) as { id: string } | undefined;

    if (existing) {
      throw new HttpError(409, 'An account with this email already exists.', 'EMAIL_EXISTS');
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const passwordHash = hashPassword(input.password);

    this.database.db
      .prepare(
        'INSERT INTO users (id, name, email, password_hash, created_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(id, input.name.trim(), emailNormalized, passwordHash, now);

    const user: UserDTO = {
      id,
      name: input.name.trim(),
      email: emailNormalized,
      createdAt: now,
    };
    const token = this.signToken(user);
    return { user, token };
  }

  public login(input: { email: string; password: string }): {
    user: UserDTO;
    token: string;
  } {
    const emailNormalized = input.email.trim().toLowerCase();
    const row = this.database.db
      .prepare('SELECT id, name, email, password_hash, created_at FROM users WHERE email = ?')
      .get(emailNormalized) as UserRow | undefined;

    if (!row || !verifyPassword(input.password, row.password_hash)) {
      throw new HttpError(401, 'Invalid email or password.', 'INVALID_CREDENTIALS');
    }

    const user = toUserDTO(row);
    const token = this.signToken(user);
    return { user, token };
  }

  public getUserById(userId: string): UserDTO | null {
    const row = this.database.db
      .prepare('SELECT id, name, email, created_at FROM users WHERE id = ?')
      .get(userId) as Omit<UserRow, 'password_hash'> | undefined;
    return row ? toUserDTO(row) : null;
  }

  public verifyToken(token: string): JwtPayload {
    try {
      const decoded = jwt.verify(token, this.jwtSecret) as JwtPayload;
      if (!decoded?.sub) {
        throw new HttpError(401, 'Invalid authentication token.', 'INVALID_TOKEN');
      }
      return decoded;
    } catch {
      throw new HttpError(401, 'Authentication required or session expired.', 'UNAUTHORIZED');
    }
  }

  private signToken(user: UserDTO): string {
    return jwt.sign(
      { sub: user.id, email: user.email, name: user.name } satisfies JwtPayload,
      this.jwtSecret,
      { expiresIn: '7d' },
    );
  }
}
