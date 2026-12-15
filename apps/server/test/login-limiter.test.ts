import { describe, expect, it } from 'vitest';
import { LoginLimiter } from '../src/auth.js';

const MIN = 60_000;

describe('LoginLimiter: bloqueio progressivo (MM-AUTHN-03-1)', () => {
  it('5 falhas bloqueiam por 1 min; o dono volta a entrar depois; falhas seguintes dobram o prazo até 15 min', () => {
    let t = 0;
    const l = new LoginLimiter(5, 60 * MIN, () => t);
    for (let i = 0; i < 4; i++) expect(l.fail('ip')).toBe(0);
    expect(l.isBlocked('ip')).toBe(false);
    expect(l.fail('ip')).toBe(MIN);
    expect(l.isBlocked('ip')).toBe(true);
    t += MIN - 1;
    expect(l.isBlocked('ip')).toBe(true); // rejeição mantida durante o bloqueio
    t += 1;
    expect(l.isBlocked('ip')).toBe(false); // 1 min depois o dono consegue tentar
    const locks: number[] = [];
    for (let i = 0; i < 6; i++) {
      locks.push(l.fail('ip'));
      t += locks[locks.length - 1] as number;
    }
    expect(locks).toEqual([2 * MIN, 4 * MIN, 8 * MIN, 15 * MIN, 15 * MIN, 15 * MIN]);
  });

  it('login correto zera o histórico; histórico antigo é esquecido; IPs são independentes', () => {
    let t = 0;
    const l = new LoginLimiter(5, 60 * MIN, () => t);
    for (let i = 0; i < 5; i++) l.fail('a');
    t += MIN;
    l.reset('a');
    expect(l.fail('a')).toBe(0);
    for (let i = 0; i < 3; i++) l.fail('a');
    t += 61 * MIN;
    expect(l.fail('a')).toBe(0); // esquecido: volta a contar do zero
    expect(l.isBlocked('b')).toBe(false);
  });
});
