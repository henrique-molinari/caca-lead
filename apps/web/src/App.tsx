import type { Lead, Search, SearchProgress } from '@caca-lead/shared';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, setUnauthorizedHandler, subscribeEvents } from './api';
import { Login } from './Login';
import { LgpdNotice, Warnings } from './Notices';
import { ProgressPanel } from './ProgressPanel';
import { Results } from './Results';
import { SearchForm } from './SearchForm';
import { SuppressForm } from './SuppressForm';

/** Meta mínima de leads verificados por busca (invariante do produto). */
const MIN_LEADS_TARGET = 20;
const RECONNECT_MS = 2000;
const MAX_WARNINGS = 20;

type Auth = 'loading' | 'anon' | 'ok' | 'error';

const messageOf = (e: unknown, fallback: string): string => (e instanceof ApiError ? e.message : fallback);

export function App() {
  const [auth, setAuth] = useState<Auth>('loading');
  const [bootError, setBootError] = useState<string | null>(null);
  const [demo, setDemo] = useState(false);
  const [search, setSearch] = useState<Search | null>(null);
  const [progress, setProgress] = useState<SearchProgress | null>(null);
  const [liveCount, setLiveCount] = useState(0);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [connLost, setConnLost] = useState(false);
  const [retry, setRetry] = useState(0);
  const [leads, setLeads] = useState<Lead[] | null>(null);
  const [leadsLoading, setLeadsLoading] = useState(false);
  const [leadsError, setLeadsError] = useState<string | null>(null);
  const [leadsTick, setLeadsTick] = useState(0);
  const [formError, setFormError] = useState<string | null>(null);
  const [canceling, setCanceling] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const resetSearchState = useCallback(() => {
    setProgress(null);
    setLiveCount(0);
    setWarnings([]);
    setConnLost(false);
    setLeads(null);
    setLeadsError(null);
    setCanceling(false);
    setDeleting(false);
  }, []);

  const boot = useCallback(async () => {
    setAuth('loading');
    setBootError(null);
    try {
      const session = await api.session();
      setDemo(session.demo === true);
      const current = await api.currentSearch();
      resetSearchState();
      setSearch(current);
      if (current?.progress) {
        setProgress(current.progress);
        setLiveCount(current.leadCount);
      }
      setAuth('ok');
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        setAuth('anon');
      } else {
        setBootError(messageOf(e, 'Não foi possível carregar a aplicação.'));
        setAuth('error');
      }
    }
  }, [resetSearchState]);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setSearch(null);
      resetSearchState();
      setDemo(false);
      setAuth('anon');
    });
    void boot();
  }, [boot, resetSearchState]);

  const searchId = search?.id;
  const running = search?.status === 'running' || search?.status === 'queued';

  // Progresso ao vivo (SSE). Em queda de conexão, tenta de novo depois de um intervalo.
  useEffect(() => {
    if (!searchId || !running) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      try {
        const current = await api.currentSearch();
        if (current) setSearch(current);
      } catch {
        // 401 já volta ao login; outros erros: o resultado final é recarregado ao reabrir
      }
    };
    const unsubscribe = subscribeEvents(searchId, {
      onEvent: (ev) => {
        setConnLost(false);
        if (ev.type === 'progress') {
          setProgress(ev.data);
          setLiveCount(ev.data.leadCount);
        } else if (ev.type === 'lead_count') {
          setLiveCount(ev.data.count);
        } else if (ev.type === 'warning') {
          setWarnings((w) => (w.includes(ev.data.message) ? w : [...w, ev.data.message].slice(-MAX_WARNINGS)));
        } else {
          void refresh();
        }
      },
      onConnectionLost: () => {
        setConnLost(true);
        unsubscribe();
        timer = setTimeout(() => setRetry((n) => n + 1), RECONNECT_MS);
      },
    });
    return () => {
      unsubscribe();
      if (timer) clearTimeout(timer);
    };
  }, [searchId, running, retry]);

  // Leads quando a busca termina com resultado.
  const status = search?.status;
  useEffect(() => {
    if (!searchId || (status !== 'completed' && status !== 'incomplete' && status !== 'canceled')) return;
    let alive = true;
    setLeadsLoading(true);
    setLeadsError(null);
    api
      .leads(searchId)
      .then((l) => alive && setLeads(l))
      .catch((e: unknown) => alive && setLeadsError(messageOf(e, 'Não foi possível carregar os leads.')))
      .finally(() => alive && setLeadsLoading(false));
    return () => {
      alive = false;
    };
  }, [searchId, status, leadsTick]);

  async function startSearch(url: string) {
    setFormError(null);
    try {
      const created = await api.createSearch(url);
      resetSearchState();
      setSearch(created);
    } catch (e) {
      setFormError(messageOf(e, 'Não foi possível iniciar a busca.'));
    }
  }

  async function cancel() {
    if (!search) return;
    setCanceling(true);
    try {
      setSearch(await api.cancelSearch(search.id));
    } catch (e) {
      setFormError(messageOf(e, 'Não foi possível cancelar a busca.'));
    } finally {
      setCanceling(false);
    }
  }

  async function remove() {
    if (!search) return;
    setDeleting(true);
    try {
      await api.deleteSearch(search.id);
      setSearch(null);
      resetSearchState();
    } catch (e) {
      setFormError(messageOf(e, 'Não foi possível apagar a busca.'));
      setDeleting(false);
    }
  }

  async function logout() {
    try {
      await api.logout();
    } catch {
      // sem sessão ou sem conexão: de todo modo volta ao login
    }
    setSearch(null);
    resetSearchState();
    setDemo(false);
    setAuth('anon');
  }

  return (
    <>
      {demo && (
        <div className="demo-banner" role="note">
          DADOS FICTÍCIOS
        </div>
      )}
      <a className="skip" href="#conteudo">
        Ir para o conteúdo
      </a>
      <header className="top">
        <h1>Caça-Lead</h1>
        {auth === 'ok' && (
          <button type="button" className="secondary" onClick={() => void logout()}>
            Sair
          </button>
        )}
      </header>
      <main id="conteudo" tabIndex={-1}>
        <LgpdNotice />
        {auth === 'loading' && (
          <p role="status" className="card">
            Carregando…
          </p>
        )}
        {auth === 'error' && (
          <div role="alert" className="card error">
            <p>{bootError}</p>
            <button type="button" onClick={() => void boot()}>
              Tentar de novo
            </button>
          </div>
        )}
        {auth === 'anon' && <Login onLoggedIn={() => void boot()} />}
        {auth === 'ok' && (
          <>
            <SearchForm disabled={running} error={formError} onSubmit={startSearch} />
            {!search && <p className="empty">Nenhuma busca ainda. Informe uma URL acima para começar.</p>}
            {search && running && (
              <ProgressPanel
                progress={progress}
                leadCount={liveCount}
                canceling={canceling}
                connectionLost={connLost}
                onCancel={() => void cancel()}
              />
            )}
            {search && !running && (
              <Results
                search={search}
                leads={leads}
                loading={leadsLoading}
                error={leadsError}
                minTarget={MIN_LEADS_TARGET}
                deleting={deleting}
                onDelete={() => void remove()}
                onRetry={() => setLeadsTick((n) => n + 1)}
              />
            )}
            <Warnings items={warnings} />
            <SuppressForm />
          </>
        )}
      </main>
    </>
  );
}
