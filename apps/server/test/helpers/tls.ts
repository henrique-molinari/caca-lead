import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface TestCert {
  key: string;
  cert: string;
}

/** Gera um certificado autoassinado sintético (SAN *.example.test e hosts oficiais) com o openssl. */
export function generateTestCert(): TestCert {
  const dir = mkdtempSync(join(tmpdir(), 'cl-tls-'));
  try {
    execFileSync(
      'openssl',
      [
        'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2',
        '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem'),
        '-subj', '/CN=caca-lead-test',
        '-addext',
        'subjectAltName=DNS:*.example.test,DNS:example.test,DNS:api.github.com,DNS:hn.algolia.com,DNS:api.stackexchange.com,DNS:api.anthropic.com',
      ],
      { stdio: 'ignore' },
    );
    return { key: readFileSync(join(dir, 'k.pem'), 'utf8'), cert: readFileSync(join(dir, 'c.pem'), 'utf8') };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
