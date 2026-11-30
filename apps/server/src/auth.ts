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

const MINUTE_MS = 60_000;

/**
 * Bloqueio progressivo de login por IP. Depois de `max` falhas seguidas, o IP é rejeitado (mesmo com a
 * senha certa) por 1 min; cada nova falha depois do desbloqueio dobra o prazo (2, 4, 8...), com teto
 * de `maxLockMs` (15 min). Sucesso zera. O histórico é esquecido após `forgetMs` sem falhas.
 * Em loopback todo processo local compartilha o IP: o bloqueio é curto no início para não travar o dono.
 */
export class LoginLimiter {
  readonly #state = new Map<string, { failures: number; last: number; lockedUntil: number }>();
  readonly #max: number;
  readonly #forgetMs: number;
  readonly #maxLockMs: number;
  readonly #now: () => number;

  constructor(max: number, forgetMs: number, now: () => number, maxLockMs = 15 * MINUTE_MS) {
    this.#max = max;
    this.#forgetMs = forgetMs;
    this.#maxLockMs = maxLockMs;
    this.#now = now;
  }

  #get(ip: string) {
    const st = this.#state.get(ip);
    if (st && this.#now() - st.last > this.#forgetMs && st.lockedUntil <= this.#now()) {
      this.#state.delete(ip);
      return undefined;
    }
    return st;
  }

  isBlocked(ip: string): boolean {
    return (this.#get(ip)?.lockedUntil ?? 0) > this.#now();
  }

  /** Falha registrada; devolve a duração do bloqueio aplicado (0 = ainda sem bloqueio). */
  fail(ip: string): number {
    const now = this.#now();
    const st = this.#get(ip) ?? { failures: 0, last: now, lockedUntil: 0 };
    st.failures++;
    st.last = now;
    let lock = 0;
    if (st.failures >= this.#max) {
      lock = Math.min(this.#maxLockMs, MINUTE_MS * 2 ** (st.failures - this.#max));
      st.lockedUntil = now + lock;
    }
    this.#state.set(ip, st);
    return lock;
  }

  reset(ip: string): void {
    this.#state.delete(ip);
  }
}
