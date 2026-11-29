import type { Lead, Search, SearchProgress } from '@caca-lead/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, exportUrl, setUnauthorizedHandler, subscribeEvents } from './api';
import { Login } from './Login';
import { LgpdNotice, Warnings } from './Notices';
import { ProgressPanel } from './ProgressPanel';
import { Results } from './Results';
import { SearchForm } from './SearchForm';
import { SuppressForm } from './SuppressForm';

/** Meta mínima de leads verificados por busca (invariante do produto). */
const MIN_LEADS_TARGET = 20;
const RECONNECT_BASE_MS = 1000;
const MAX_RECONNECTS = 5;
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
  const [conn, setConn] = useState<'ok' | 'reconnecting' | 'failed'>('ok');
  const attemptsRef = useRef(0);
  const searchRef = useRef<Search | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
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
    setConn('ok');
    attemptsRef.current = 0;
    setExportError(null);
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

  searchRef.current = search;
  const searchId = search?.id;
  const running = search?.status === 'running' || search?.status === 'queued';

  // Progresso ao vivo (SSE). Na queda, consulta a busca atual (401 volta ao login, 404 encerra,
  // status final mostra o resultado) e só reconecta enquanto estiver rodando, com backoff e teto.
  useEffect(() => {
    if (!searchId || !running) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancelled = false;
    const refresh = async () => {
      try {
        const current = await api.currentSearch();
        if (cancelled) return;
        if (current) setSearch(current);
        else {
          setSearch(null);
          resetSearchState();
        }
      } catch {
        // 401 já volta ao login; outros erros: o resultado final é recarregado ao reabrir
      }
    };
    const handleLost = async () => {
      let current: Search | null;
      try {
        current = await api.currentSearch();
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return;
        current = searchRef.current;
      }
      if (cancelled) return;
      if (current === null) {
        setSearch(null);
        resetSearchState();
        return;
      }
      if (current.status !== 'running' && current.status !== 'queued') {
        setSearch(current);
        return;
      }
      attemptsRef.current += 1;
      if (attemptsRef.current > MAX_RECONNECTS) {
        setConn('failed');
        return;
      }
      timer = setTimeout(() => setRetry((n) => n + 1), RECONNECT_BASE_MS * 2 ** (attemptsRef.current - 1));
    };
    const unsubscribe = subscribeEvents(searchId, {
      onEvent: (ev) => {
        attemptsRef.current = 0;
        setConn('ok');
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
        unsubscribe();
        setConn('reconnecting');
        void handleLost();
      },
    });
    return () => {
      cancelled = true;
      unsubscribe();
      if (timer) clearTimeout(timer);
    };
  }, [searchId, running, retry, resetSearchState]);

  function retryConnection() {
    attemptsRef.current = 0;
    setConn('reconnecting');
    setRetry((n) => n + 1);
  }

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

  /** Confere a sessão antes do download (401 volta ao login) e então baixa pelo link same-origin. */
  async function download(format: 'csv' | 'xlsx') {
    if (!search) return;
    setExportError(null);
    try {
      await api.session();
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 401)) setExportError(messageOf(e, 'Não foi possível exportar agora.'));
      return;
    }
    const a = document.createElement('a');
    a.href = exportUrl(search.id, format);
    a.download = '';
    a.click();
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
                connection={conn}
                onRetryConnection={retryConnection}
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
                exportError={exportError}
                onExport={(f) => void download(f)}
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
