// Capturas de tela e checagem simples de teclado/foco contra o servidor de DEMONSTRAÇÃO
// (dados 100% fictícios). Uso (na raiz): npm run build && node apps/web/scripts/capturas.mjs
// Sobe a demo (mesmo comando de `npm run demo`, sem shell). Usa o Microsoft Edge instalado (sem baixar navegador). Não faz parte do build.
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';

const root = resolve(import.meta.dirname, '../../..');
const out = resolve(root, 'docs/img');
const PORT = '8798';
const base = `http://127.0.0.1:${PORT}`;
mkdirSync(out, { recursive: true });

const demo = spawn(process.execPath, ['--import', 'tsx', 'apps/server/src/demo.ts'], { cwd: root, env: { ...process.env, PORT } });
const password = await new Promise((ok, fail) => {
  let buf = '';
  const t = setTimeout(() => fail(new Error('demo não iniciou')), 30000);
  demo.stdout.on('data', (d) => {
    buf += d.toString();
    const m = /Senha desta execução \(só para a demo\): (\S+)/.exec(buf);
    if (m) {
      clearTimeout(t);
      ok(m[1]);
    }
  });
});

const problems = [];
const check = (cond, msg) => {
  console.log(`${cond ? 'OK   ' : 'FALHA'} ${msg}`);
  if (!cond) problems.push(msg);
};

let browser;
try {
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.goto(base);
  await page.getByLabel('Senha').waitFor();
  await page.screenshot({ path: `${out}/01-login.png` });

  // Teclado no login: Tab chega à senha e ao botão com foco visível.
  const focusInfo = () =>
    page.evaluate(() => {
      const el = document.activeElement;
      const cs = el ? getComputedStyle(el) : null;
      return {
        tag: el?.tagName,
        name: el?.getAttribute('aria-label') || el?.textContent?.trim().slice(0, 40) || el?.id || el?.tagName,
        outline: cs ? `${cs.outlineStyle} ${cs.outlineWidth}` : '',
      };
    });
  const order = [];
  await page.locator('body').click({ position: { x: 1, y: 1 } });
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('Tab');
    const f = await focusInfo();
    if (f.tag === 'BODY' || f.tag === 'HTML') {
      order.push('(fim da página)');
      continue; // botão "Entrar" está desabilitado com a senha vazia; o foco sai da página
    }
    order.push(f.name);
    check(f.outline.startsWith('solid') && !f.outline.endsWith(' 0px'), `foco visível em "${f.name}" (${f.outline})`);
  }
  console.log('Ordem de tabulação (login):', order.join(' > '));

  await page.getByLabel('Senha').fill(password);
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Buscar leads' }).waitFor();
  check(await page.getByText('DADOS FICTÍCIOS').isVisible(), 'faixa DADOS FICTÍCIOS visível');

  // Busca completa: tenta capturar o progresso em andamento.
  await page.getByLabel(/URL do site/).fill('https://exemplo.invalid/produto');
  await page.getByRole('button', { name: 'Buscar leads' }).click();
  let progressShot = false;
  try {
    await page.getByRole('button', { name: 'Cancelar' }).waitFor({ timeout: 3000 });
    await page.getByText(/Etapa:/).waitFor({ timeout: 3000 });
    if (!(await page.getByRole('heading', { name: 'Busca em andamento' }).isVisible())) throw new Error('já concluída');
    await page.screenshot({ path: `${out}/02-progresso.png` });
    progressShot = true;
  } catch {
    rmSync(`${out}/02-progresso.png`, { force: true }); // não deixar imagem que não mostra o progresso
    console.log('progresso terminou rápido demais para captura (02-progresso.png não criada)');
  }
  await page.getByRole('heading', { name: 'Busca concluída' }).waitFor({ timeout: 60000 });
  await page.getByRole('table').waitFor();
  const cols = await page.locator('thead th').allTextContents();
  check(cols.length === 7 && cols[0] === 'nome/username' && cols[6] === 'localização', `tabela com 7 colunas: ${cols.join(' | ')}`);
  await page.screenshot({ path: `${out}/03-resultados.png` });

  // Tab order nos resultados.
  await page.locator('body').click({ position: { x: 1, y: 1 } });
  const order2 = [];
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab');
    const f = await focusInfo();
    order2.push(f.name);
    check(f.outline.startsWith('solid') && !f.outline.endsWith(' 0px'), `foco visível em "${f.name}"`);
    if (f.name === 'Pedir remoção de um identificador') break;
  }
  console.log('Ordem de tabulação (resultados):', order2.join(' > '));

  // Busca incompleta.
  await page.getByLabel(/URL do site/).fill('https://exemplo.invalid/pouco');
  await page.getByRole('button', { name: 'Buscar leads' }).click();
  await page.getByRole('heading', { name: 'Busca incompleta' }).waitFor({ timeout: 60000 });
  await page.getByRole('table').waitFor();
  await page.screenshot({ path: `${out}/04-incompleta.png` });

  // Mobile 390px: sem rolagem horizontal da página.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(200);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check(overflow <= 0, `sem rolagem horizontal da página em 390px (excesso: ${overflow}px)`);
  await page.screenshot({ path: `${out}/05-mobile.png`, fullPage: true });
  console.log(`Capturas em docs/img/ (progresso: ${progressShot ? 'sim' : 'não'})`);
} finally {
  if (browser) await browser.close();
  spawnSync('taskkill', ['/T', '/F', '/PID', String(demo.pid)], { stdio: 'ignore' });
}
if (problems.length) {
  console.error(`${problems.length} problema(s)`);
  process.exitCode = 1;
}
