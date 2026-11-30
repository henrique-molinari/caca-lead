// @vitest-environment jsdom
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { ID, makeLead, makeSearch, progress, stubEventSource, stubFetch, unauthorized } from './helpers';

const session = { 'GET /api/session': { body: { ok: true } } };
const running = makeSearch({ status: 'running', progress: progress(), finishedAt: null });
const notFound = { status: 404, body: { error: { code: 'not_found', message: 'x' } } };

const advance = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

describe('reconexão do SSE', () => {
  afterEach(() => vi.useRealTimers());

  it('reconecta com backoff, desiste após o teto e oferece "Tentar novamente"', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const ES = stubEventSource();
    stubFetch({ ...session, 'GET /api/searches/current': { body: running } });
    render(<App />);
    await screen.findByText(/Rodada 1 de busca/);
    await waitFor(() => expect(ES.instances.length).toBeGreaterThan(0));
    // conexão inicial + 5 reconexões; a 6ª queda desiste
    for (let i = 0; i < 6; i++) {
      act(() => ES.instances.at(-1)!.emit('error'));
      await advance(40000);
    }
    expect(ES.instances).toHaveLength(6);
    expect(await screen.findByRole('alert')).toHaveTextContent(/Não foi possível reconectar/);
    await advance(120000);
    expect(ES.instances).toHaveLength(6);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await user.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    expect(ES.instances).toHaveLength(7);
  });

  it('o atraso dobra a cada tentativa', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const ES = stubEventSource();
    stubFetch({ ...session, 'GET /api/searches/current': { body: running } });
    render(<App />);
    await screen.findByText(/Rodada 1 de busca/);
    await waitFor(() => expect(ES.instances.length).toBeGreaterThan(0));
    act(() => ES.instances[0]!.emit('error'));
    await advance(500);
    expect(ES.instances).toHaveLength(1);
    await advance(700);
    expect(ES.instances).toHaveLength(2);
    act(() => ES.instances[1]!.emit('error'));
    await advance(1500);
    expect(ES.instances).toHaveLength(2);
    await advance(700);
    expect(ES.instances).toHaveLength(3);
  });

  it('na queda, 401 volta ao login e não reconecta', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const ES = stubEventSource();
    let expired = false;
    stubFetch({ ...session, 'GET /api/searches/current': () => (expired ? unauthorized : { body: running }) });
    render(<App />);
    await screen.findByText(/Rodada 1 de busca/);
    await waitFor(() => expect(ES.instances.length).toBeGreaterThan(0));
    expired = true;
    act(() => ES.instances[0]!.emit('error'));
    expect(await screen.findByLabelText('Senha')).toBeInTheDocument();
    await advance(120000);
    expect(ES.instances).toHaveLength(1);
  });

  it('na queda, 404 (busca apagada) encerra o acompanhamento', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const ES = stubEventSource();
    let gone = false;
    stubFetch({ ...session, 'GET /api/searches/current': () => (gone ? notFound : { body: running }) });
    render(<App />);
    await screen.findByText(/Rodada 1 de busca/);
    await waitFor(() => expect(ES.instances.length).toBeGreaterThan(0));
    gone = true;
    act(() => ES.instances[0]!.emit('error'));
    expect(await screen.findByText(/Nenhuma busca ainda/)).toBeInTheDocument();
    await advance(120000);
    expect(ES.instances).toHaveLength(1);
  });

  it('na queda, busca já terminada mostra o resultado e não reconecta', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const ES = stubEventSource();
    let done = false;
    stubFetch({
      ...session,
      'GET /api/searches/current': () =>
        done ? { body: makeSearch({ status: 'incomplete', leadCount: 3, reason: 'Fontes esgotadas.' }) } : { body: running },
      [`GET /api/searches/${ID}/leads`]: { body: { leads: [makeLead()] } },
    });
    render(<App />);
    await screen.findByText(/Rodada 1 de busca/);
    await waitFor(() => expect(ES.instances.length).toBeGreaterThan(0));
    done = true;
    act(() => ES.instances[0]!.emit('error'));
    expect(await screen.findByRole('heading', { name: 'Busca incompleta' })).toBeInTheDocument();
    await advance(120000);
    expect(ES.instances).toHaveLength(1);
  });
});

describe('exportação verifica a sessão', () => {
  const routes = (session401: () => boolean, status = 401) => ({
    'GET /api/session': () =>
      session401() ? { status, body: { error: { code: status === 401 ? 'unauthorized' : 'internal_error', message: 'Servidor indisponível.' } } } : { body: { ok: true } },
    'GET /api/searches/current': { body: makeSearch() },
    [`GET /api/searches/${ID}/leads`]: { body: { leads: [makeLead()] } },
  });

  it('sessão válida dispara o download; 401 volta ao login sem baixar', async () => {
    let expired = false;
    stubFetch(routes(() => expired));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const user = userEvent.setup();
    render(<App />);
    await screen.findByRole('table');
    await user.click(screen.getByRole('link', { name: 'Exportar CSV' }));
    await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
    expired = true;
    await user.click(screen.getByRole('link', { name: 'Exportar XLSX' }));
    expect(await screen.findByLabelText('Senha')).toBeInTheDocument();
    expect(click).toHaveBeenCalledTimes(1);
    click.mockRestore();
  });

  it('falha do servidor mostra erro e não baixa', async () => {
    let down = false;
    stubFetch(routes(() => down, 500));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const user = userEvent.setup();
    render(<App />);
    await screen.findByRole('table');
    down = true;
    await user.click(screen.getByRole('link', { name: 'Exportar CSV' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Servidor indisponível.');
    expect(click).not.toHaveBeenCalled();
    click.mockRestore();
  });
});
