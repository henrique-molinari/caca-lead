import { EXPORT_COLUMNS, type Lead, type Search } from '@caca-lead/shared';
import { useState } from 'react';
import { exportUrl } from './api';
import { safeHttpUrl } from './format';

function Cell({ value }: { value: string }) {
  return value === '' ? <span aria-label="vazio">—</span> : <>{value}</>;
}

function PostLink({ url }: { url: string }) {
  const href = safeHttpUrl(url);
  if (!href) return <>{url}</>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {url}
    </a>
  );
}

export function LeadsTable({ leads }: { leads: Lead[] }) {
  return (
    <div className="table-wrap" role="region" aria-label="Tabela de leads (role com as setas)" tabIndex={0}>
      <table>
        <caption className="sr-only">Leads verificados, na ordem de exportação</caption>
        <thead>
          <tr>
            {EXPORT_COLUMNS.map((c) => (
              <th key={c} scope="col">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {leads.map((l) => (
            <tr key={l.id}>
              <td>
                <Cell value={l.username} />
              </td>
              <td>
                <Cell value={l.network} />
              </td>
              <td>
                <PostLink url={l.postUrl} />
              </td>
              <td>
                <Cell value={l.email} />
              </td>
              <td>
                <Cell value={l.phone} />
              </td>
              <td>
                <Cell value={l.address} />
              </td>
              <td>
                <Cell value={l.location} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const TITLE: Record<string, string> = {
  completed: 'Busca concluída',
  incomplete: 'Busca incompleta',
  canceled: 'Busca cancelada',
  failed: 'Busca não concluída',
};

/** O motivo do servidor pode já trazer "Foram encontrados N ... (meta: M). Motivo: ..."; aqui só fica o motivo. */
function reasonSentence(reason: string): string {
  const i = reason.indexOf('Motivo:');
  return i >= 0 ? reason.slice(i) : `Motivo: ${reason}`;
}

export function Results({
  search,
  leads,
  loading,
  error,
  minTarget,
  deleting,
  onDelete,
  onRetry,
  exportError,
  onExport,
}: {
  search: Search;
  leads: Lead[] | null;
  loading: boolean;
  error: string | null;
  minTarget: number;
  deleting: boolean;
  onDelete: () => void;
  onRetry: () => void;
  exportError: string | null;
  onExport: (format: 'csv' | 'xlsx') => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const canExport = search.status !== 'failed' && search.leadCount > 0;
  return (
    <section className="card" aria-labelledby="resultado-titulo">
      <h2 id="resultado-titulo">{TITLE[search.status] ?? 'Resultado'}</h2>
      <p role="status" className={search.status === 'completed' ? '' : 'attention'}>
        {search.status === 'failed' ? (
          <>A busca não pôde ser concluída.</>
        ) : (
          <>
            <strong>{search.leadCount}</strong>{' '}
            {search.leadCount === 1 ? 'lead verificado encontrado' : 'leads verificados encontrados'}
            {search.status === 'incomplete' && <> (meta mínima: {minTarget})</>}.
          </>
        )}
        {search.reason && search.status !== 'completed' && <> {reasonSentence(search.reason)}</>}
      </p>

      {error && (
        <div role="alert" className="error">
          <p>{error}</p>
          <button type="button" className="secondary" onClick={onRetry}>
            Tentar de novo
          </button>
        </div>
      )}
      {loading && <p role="status">Carregando leads…</p>}
      {!loading && !error && leads && leads.length === 0 && <p className="empty">Nenhum lead verificado nesta busca.</p>}
      {!loading && leads && leads.length > 0 && <LeadsTable leads={leads} />}

      {exportError && (
        <p role="alert" className="error">
          {exportError}
        </p>
      )}
      <div className="actions">
        {canExport && (
          <>
            <a
              className="button"
              href={exportUrl(search.id, 'csv')}
              download
              onClick={(e) => {
                e.preventDefault();
                onExport('csv');
              }}
            >
              Exportar CSV
            </a>
            <a
              className="button"
              href={exportUrl(search.id, 'xlsx')}
              download
              onClick={(e) => {
                e.preventDefault();
                onExport('xlsx');
              }}
            >
              Exportar XLSX
            </a>
          </>
        )}
        {!confirming ? (
          <button type="button" className="danger" onClick={() => setConfirming(true)} disabled={deleting}>
            Apagar busca
          </button>
        ) : (
          <span role="group" aria-label="Confirmar exclusão" className="confirm">
            <span>Apagar a busca e todos os leads?</span>
            <button type="button" className="danger" onClick={onDelete} disabled={deleting}>
              {deleting ? 'Apagando…' : 'Sim, apagar'}
            </button>
            <button type="button" className="secondary" onClick={() => setConfirming(false)}>
              Manter
            </button>
          </span>
        )}
      </div>
    </section>
  );
}
