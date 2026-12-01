// @vitest-environment jsdom
import { EXPORT_COLUMNS } from '@caca-lead/shared';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '../src/App';
import { LeadsTable } from '../src/Results';
import { ID, makeLead, makeSearch, progress, stubEventSource, stubFetch, unauthorized } from './helpers';

const session = { 'GET /api/session': { body: { ok: true } } };
const noCurrent = { 'GET /api/searches/current': { status: 404, body: { error: { code: 'not_found', message: 'Nenhuma busca.' } } } };

describe('login', () => {
  it('sem sessão mostra o login, envia a senha e entra', async () => {
    let logged = false;
    stubFetch({
      'GET /api/session': () => (logged ? { body: { ok: true } } : unauthorized),
      'POST /api/login': (b) => {
        logged = true;
        expect(b).toEqual({ password: 'segredo-de-teste' });
        return { body: { ok: true } };
      },
      ...noCurrent,
    });
    const user = userEvent.setup();
    render(<App />);
    await user.type(await screen.findByLabelText('Senha'), 'segredo-de-teste');
    await user.click(screen.getByRole('button', { name: 'Entrar' }));
    expect(await screen.findByRole('button', { name: 'Buscar leads' })).toBeInTheDocument();
  });

  it('senha errada mostra a mensagem do servidor como alerta', async () => {
    stubFetch({
      'GET /api/session': unauthorized,
      'POST /api/login': { status: 401, body: { error: { code: 'invalid_credentials', message: 'Senha incorreta.' } } },
    });
    const user = userEvent.setup();
    render(<App />);
    await user.type(await screen.findByLabelText('Senha'), 'x');
    await user.click(screen.getByRole('button', { name: 'Entrar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Senha incorreta.');
  });
});

describe('estados', () => {
  it('mostra carregando, depois estado vazio sem busca', async () => {
    stubFetch({ ...session, ...noCurrent });
    render(<App />);
    expect(screen.getByText('Carregando…')).toBeInTheDocument();
    expect(await screen.findByText(/Nenhuma busca ainda/)).toBeInTheDocument();
  });

  it('erro ao carregar a sessão mostra alerta com nova tentativa', async () => {
    stubFetch({ 'GET /api/session': { status: 500, body: { error: { code: 'internal_error', message: 'Erro interno.' } } } });
    render(<App />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Erro interno.');
    expect(screen.getByRole('button', { name: 'Tentar de novo' })).toBeInTheDocument();
  });

  it('URL inválida mostra o erro do servidor', async () => {
    stubFetch({
      ...session,
      ...noCurrent,
      'POST /api/searches': { status: 400, body: { error: { code: 'invalid_request', message: 'Informe a URL de um site ou repositório.' } } },
    });
    const user = userEvent.setup();
    render(<App />);
    await user.type(await screen.findByLabelText(/URL do site/), 'https://exemplo.invalid/x');
    await user.click(screen.getByRole('button', { name: 'Buscar leads' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Informe a URL de um site ou repositório.');
  });

  it('faixa DADOS FICTÍCIOS só aparece com demo=true', async () => {
    stubFetch({ 'GET /api/session': { body: { ok: true, demo: true } }, ...noCurrent });
    const { unmount } = render(<App />);
    expect(await screen.findByText('DADOS FICTÍCIOS')).toBeInTheDocument();
    unmount();
    stubFetch({ ...session, ...noCurrent });
    render(<App />);
    await screen.findByText(/Nenhuma busca ainda/);
    expect(screen.queryByText('DADOS FICTÍCIOS')).not.toBeInTheDocument();
  });

  it('401 em qualquer chamada volta ao login', async () => {
    stubFetch({
      ...session,
      ...noCurrent,
      'POST /api/searches': unauthorized,
    });
    const user = userEvent.setup();
    render(<App />);
    await user.type(await screen.findByLabelText(/URL do site/), 'https://exemplo.invalid/x');
    await user.click(screen.getByRole('button', { name: 'Buscar leads' }));
    expect(await screen.findByLabelText('Senha')).toBeInTheDocument();
  });
});

describe('progresso por SSE', () => {
  it('inicia a busca, mostra o progresso ao vivo, avisos e o resultado final', async () => {
    const ES = stubEventSource();
    let finished = false;
    stubFetch({
      ...session,
      'GET /api/searches/current': () => (finished ? { body: makeSearch({ leadCount: 1 }) } : { status: 404, body: { error: { code: 'not_found', message: 'x' } } }),
      'POST /api/searches': { status: 202, body: makeSearch({ status: 'running', leadCount: 0, finishedAt: null }) },
      [`GET /api/searches/${ID}/leads`]: { body: { leads: [makeLead()] } },
    });
    const user = userEvent.setup();
    render(<App />);
    await user.type(await screen.findByLabelText(/URL do site/), 'https://exemplo.invalid/produto');
    await user.click(screen.getByRole('button', { name: 'Buscar leads' }));

    await screen.findByRole('button', { name: 'Cancelar' });
    await waitFor(() => expect(ES.instances.length).toBeGreaterThan(0));
    const es = ES.instances.at(-1)!;
    expect(es.url).toBe(`/api/searches/${ID}/events`);

    act(() => es.emit('progress', progress()));
    const status = await screen.findByText(/Rodada 1 de busca/);
    expect(status.closest('[aria-live="polite"]')).not.toBeNull();
    expect(screen.getByText('Web: 4 · GitHub: 2')).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
    expect(screen.getByText('1 min 05 s')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveValue(40);

    act(() => es.emit('warning', { code: 'source_failed', message: 'Fonte Stack Exchange limitada; seguimos com as demais.' }));
    expect(await screen.findByText(/Stack Exchange limitada/)).toBeInTheDocument();

    finished = true;
    act(() => es.emit('done', { status: 'completed', leadCount: 1 }));
    expect(await screen.findByRole('heading', { name: 'Busca concluída' })).toBeInTheDocument();
    expect(await screen.findByText('ana_fictícia')).toBeInTheDocument();
    expect(es.closed).toBe(true);
  });

  it('retoma a busca em andamento ao abrir e permite cancelar', async () => {
    const ES = stubEventSource();
    stubFetch({
      ...session,
      'GET /api/searches/current': { body: makeSearch({ status: 'running', progress: progress(), leadCount: 3, finishedAt: null }) },
      [`POST /api/searches/${ID}/cancel`]: { body: makeSearch({ status: 'canceled', leadCount: 3 }) },
      [`GET /api/searches/${ID}/leads`]: { body: { leads: [] } },
    });
    const user = userEvent.setup();
    render(<App />);
    expect(await screen.findByText(/Rodada 1 de busca/)).toBeInTheDocument();
    // o texto vem do estado; o EventSource nasce no efeito seguinte: espera pela condição, não pela ordem
    await waitFor(() => expect(ES.instances).toHaveLength(1));
    expect(screen.getByRole('button', { name: 'Buscar leads' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(await screen.findByRole('heading', { name: 'Busca cancelada' })).toBeInTheDocument();
  });

  it('evento inválido é ignorado e queda de conexão avisa', async () => {
    const ES = stubEventSource();
    stubFetch({
      ...session,
      'GET /api/searches/current': { body: makeSearch({ status: 'running', progress: progress(), finishedAt: null }) },
    });
    render(<App />);
    await screen.findByText(/Rodada 1 de busca/);
    await waitFor(() => expect(ES.instances.length).toBeGreaterThan(0));
    const es = ES.instances[0]!;
    act(() => es.emit('progress', { phase: 'x' }));
    expect(screen.getByText(/Rodada 1 de busca/)).toBeInTheDocument();
    act(() => es.emit('error'));
    expect(await screen.findByText(/Conexão com o servidor interrompida/)).toBeInTheDocument();
  });
});

describe('resultados', () => {
  const finishedRoutes = (search = makeSearch(), leads = [makeLead()]) => ({
    ...session,
    'GET /api/searches/current': { body: search },
    [`GET /api/searches/${search.id}/leads`]: { body: { leads } },
  });

  it('tabela com as 7 colunas na ordem de EXPORT_COLUMNS', async () => {
    stubFetch(finishedRoutes());
    render(<App />);
    const table = await screen.findByRole('table');
    const headers = within(table).getAllByRole('columnheader').map((h) => h.textContent);
    expect(headers).toEqual([...EXPORT_COLUMNS]);
    const cells = within(table).getAllByRole('row')[1]!.querySelectorAll('td');
    expect(cells).toHaveLength(7);
    expect(cells[0]).toHaveTextContent('ana_fictícia');
    expect(cells[6]).toHaveTextContent('Cidade Fictícia');
  });

  it('texto malicioso é renderizado como texto, sem HTML', async () => {
    const evil = '<img src=x onerror=alert(1)><script>alert(2)</script>';
    stubFetch(finishedRoutes(undefined, [makeLead({ username: evil, location: '"><svg onload=alert(3)>' })]));
    const { container } = render(<App />);
    expect(await screen.findByText(evil)).toBeInTheDocument();
    expect(container.querySelector('img, script, svg')).toBeNull();
  });

  it('link do post usa target=_blank e rel noopener noreferrer', async () => {
    stubFetch(finishedRoutes());
    render(<App />);
    await screen.findByRole('table');
    const link = screen.getByRole('link', { name: 'https://exemplo.invalid/post/1' });
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('javascript: e data: não viram link (defesa em profundidade além do esquema https)', () => {
    render(
      <LeadsTable
        leads={[
          makeLead({ postUrl: 'javascript:alert(1)' }),
          makeLead({ id: '33333333-3333-4333-8333-333333333333', postUrl: 'data:text/html,<b>x</b>' }),
        ]}
      />,
    );
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.getByText('javascript:alert(1)')).toBeInTheDocument();
  });

  it.each(['javascript:alert(1)', 'data:text/html,<b>x</b>', 'http://exemplo.invalid/p'])(
    'caminho real: resposta com URL %s é rejeitada pelo esquema e nada vira link',
    async (postUrl) => {
      stubFetch(finishedRoutes(undefined, [makeLead({ postUrl })]));
      render(<App />);
      expect(await screen.findByRole('alert')).toHaveTextContent('Resposta inesperada do servidor.');
      expect(screen.queryByRole('link', { name: postUrl })).not.toBeInTheDocument();
      expect(screen.queryByRole('table')).not.toBeInTheDocument();
    },
  );

  it('busca incompleta mostra o número real e o motivo', async () => {
    stubFetch(finishedRoutes(makeSearch({ status: 'incomplete', leadCount: 7, reason: 'Fontes esgotadas com 7 leads verificados.' }), [makeLead()]));
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Busca incompleta' })).toBeInTheDocument();
    const summary = screen.getByText(/leads verificados encontrados/);
    expect(summary).toHaveTextContent('7 leads verificados encontrados (meta mínima: 20).');
    expect(summary).toHaveTextContent('Motivo: Fontes esgotadas com 7 leads verificados.');
  });

  it('motivo do servidor com contagem e meta não repete o número na faixa', async () => {
    stubFetch(
      finishedRoutes(
        makeSearch({ status: 'incomplete', leadCount: 7, reason: 'Foram encontrados 7 leads verificados (meta: 20). Motivo: as fontes se esgotaram. Nenhum lead foi completado com dados fracos.' }),
        [makeLead()],
      ),
    );
    render(<App />);
    const summary = await screen.findByText(/leads verificados encontrados/);
    expect(summary.textContent).toBe('7 leads verificados encontrados (meta mínima: 20). Motivo: as fontes se esgotaram. Nenhum lead foi completado com dados fracos.');
    expect(summary.textContent).not.toMatch(/Foram encontrados/);
  });

  it('sem leads mostra estado vazio; falha ao carregar leads mostra erro', async () => {
    stubFetch(finishedRoutes(makeSearch({ leadCount: 0 }), []));
    const { unmount } = render(<App />);
    expect(await screen.findByText('Nenhum lead verificado nesta busca.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Exportar CSV' })).not.toBeInTheDocument();
    unmount();
    stubFetch({
      ...session,
      'GET /api/searches/current': { body: makeSearch() },
      [`GET /api/searches/${ID}/leads`]: { status: 500, body: { error: { code: 'internal_error', message: 'Falha ao ler leads.' } } },
    });
    render(<App />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Falha ao ler leads.');
  });

  it('exportações são links same-origin e apagar pede confirmação', async () => {
    const { calls } = stubFetch({ ...finishedRoutes(), [`DELETE /api/searches/${ID}`]: { status: 204 } });
    const user = userEvent.setup();
    render(<App />);
    await screen.findByRole('table');
    expect(screen.getByRole('link', { name: 'Exportar CSV' })).toHaveAttribute('href', `/api/searches/${ID}/export.csv`);
    expect(screen.getByRole('link', { name: 'Exportar XLSX' })).toHaveAttribute('href', `/api/searches/${ID}/export.xlsx`);
    await user.click(screen.getByRole('button', { name: 'Apagar busca' }));
    expect(calls.some((c) => c.key.startsWith('DELETE'))).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Sim, apagar' }));
    await waitFor(() => expect(screen.getByText(/Nenhuma busca ainda/)).toBeInTheDocument());
    expect(calls.some((c) => c.key === `DELETE /api/searches/${ID}`)).toBe(true);
  });
});

describe('avisos, supressão e teclado', () => {
  it('aviso LGPD sempre presente, inclusive no login', async () => {
    stubFetch({ 'GET /api/session': unauthorized });
    render(<App />);
    await screen.findByLabelText('Senha');
    const note = screen.getByRole('complementary', { name: 'Aviso sobre uso dos dados' });
    expect(note).toHaveTextContent('LGPD');
    expect(note).toHaveTextContent('não consentiram');
    expect(note).toHaveTextContent('termos de cada fonte');
  });

  it('formulário de supressão envia o identificador', async () => {
    const { calls } = stubFetch({ ...session, ...noCurrent, 'POST /api/suppress': { body: { ok: true } } });
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByText('Pedir remoção de um identificador'));
    await user.type(screen.getByLabelText('Identificador'), 'pessoa@exemplo.invalid');
    await user.click(screen.getByRole('button', { name: 'Registrar pedido' }));
    expect(await screen.findByText(/Pedido registrado/)).toBeInTheDocument();
    expect(calls.find((c) => c.key === 'POST /api/suppress')?.body).toEqual({ identifier: 'pessoa@exemplo.invalid' });
  });

  it('ordem de tabulação: link de pulo, URL, botão de busca e a remoção', async () => {
    stubFetch({ ...session, ...noCurrent });
    const user = userEvent.setup();
    render(<App />);
    const input = await screen.findByLabelText(/URL do site/);
    await user.type(input, 'https://exemplo.invalid/x');
    await user.click(document.body);
    await user.tab();
    expect(screen.getByRole('link', { name: 'Ir para o conteúdo' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Sair' })).toHaveFocus();
    await user.tab();
    expect(input).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Buscar leads' })).toHaveFocus();
    await user.tab();
    expect(screen.getByText('Pedir remoção de um identificador')).toHaveFocus();
  });
});
