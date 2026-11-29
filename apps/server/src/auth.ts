import { createHash, timingSafeEqual } from 'node:crypto';

export const SESSION_COOKIE = 'caca_session';
export const SESSION_TTL_MS = 8 * 3600_000;

export function sessionCookieOptions(secure: boolean) {
  return {
    httpOnly: true,
    sameSite: 'strict' as const,
    path: '/',
    maxAge: SESSION_TTL_MS / 1000,
    secure,
  };
}

const sha256 = (s: string): Buffer => createHash('sha256').update(s, 'utf8').digest();

/** Compara em tempo constante (SHA-256 de ambos + timingSafeEqual). */
export function passwordMatches(given: string, expected: string): boolean {
  return timingSafeEqual(sha256(given), sha256(expected));
}

/** Limite de tentativas de login falhas por IP em janela deslizante. */
export class LoginLimiter {
  readonly #failures = new Map<string, number[]>();
  readonly #max: number;
  readonly #windowMs: number;
  readonly #now: () => number;

  constructor(max: number, windowMs: number, now: () => number) {
    this.#max = max;
    this.#windowMs = windowMs;
    this.#now = now;
  }

  #recent(ip: string): number[] {
    const cutoff = this.#now() - this.#windowMs;
    const list = (this.#failures.get(ip) ?? []).filter((t) => t > cutoff);
    if (list.length === 0) this.#failures.delete(ip);
    else this.#failures.set(ip, list);
    return list;
  }

  isBlocked(ip: string): boolean {
    return this.#recent(ip).length >= this.#max;
  }

  fail(ip: string): void {
    const list = this.#recent(ip);
    list.push(this.#now());
    this.#failures.set(ip, list);
  }

  reset(ip: string): void {
    this.#failures.delete(ip);
  }
}
