import type { SearchProgress } from '@caca-lead/shared';
import { formatElapsed, phaseLabel, sourceName } from './format';

export function ProgressPanel({
  progress,
  leadCount,
  canceling,
  connection,
  onRetryConnection,
  onCancel,
}: {
  progress: SearchProgress | null;
  leadCount: number;
  canceling: boolean;
  connection: 'ok' | 'reconnecting' | 'failed';
  onRetryConnection: () => void;
  onCancel: () => void;
}) {
  const percent = progress ? Math.round(progress.percent) : 0;
  const sources = progress?.sources ? Object.entries(progress.sources) : [];
  return (
    <section className="card" aria-labelledby="progresso-titulo">
      <h2 id="progresso-titulo">Busca em andamento</h2>
      <div role="status" aria-live="polite" aria-atomic="true">
        {progress ? (
          <p>
            Etapa: <strong>{phaseLabel(progress.phase)}</strong> ({percent}%). Leads verificados até agora: {leadCount}.
          </p>
        ) : (
          <p>Carregando o andamento da busca…</p>
        )}
      </div>
      <progress max={100} value={percent} aria-label="Andamento da busca">
        {percent}%
      </progress>
      {connection === 'reconnecting' && (
        <p role="status" className="error">
          Conexão com o servidor interrompida. Tentando reconectar…
        </p>
      )}
      {connection === 'failed' && (
        <div role="alert" className="error">
          <p>Não foi possível reconectar ao acompanhamento da busca.</p>
          <button type="button" onClick={onRetryConnection}>
            Tentar novamente
          </button>
        </div>
      )}
      {progress && (
        <dl className="stats">
          <div>
            <dt>Fontes consultadas</dt>
            <dd>{sources.length === 0 ? '—' : sources.map(([k, v]) => `${sourceName(k)}: ${v}`).join(' · ')}</dd>
          </div>
          <div>
            <dt>Candidatos recebidos</dt>
            <dd>{progress.candidates ?? 0}</dd>
          </div>
          <div>
            <dt>Verificados</dt>
            <dd>{progress.verified ?? 0}</dd>
          </div>
          <div>
            <dt>Tempo decorrido</dt>
            <dd>{formatElapsed(progress.elapsedSeconds)}</dd>
          </div>
        </dl>
      )}
      <button type="button" className="secondary" onClick={onCancel} disabled={canceling}>
        {canceling ? 'Cancelando…' : 'Cancelar'}
      </button>
    </section>
  );
}
