import { useState, type FormEvent } from 'react';

export function SearchForm({
  disabled,
  error,
  onSubmit,
}: {
  disabled: boolean;
  error: string | null;
  onSubmit: (url: string) => Promise<void>;
}) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await onSubmit(url.trim());
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card search-form" onSubmit={(e) => void submit(e)}>
      <label htmlFor="url">URL do site ou do repositório público do GitHub</label>
      <div className="row">
        <input
          id="url"
          type="url"
          inputMode="url"
          autoComplete="off"
          placeholder="https://exemplo.com.br ou https://github.com/dono/repositorio"
          required
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          aria-describedby={error ? 'busca-erro' : undefined}
        />
        <button type="submit" disabled={disabled || busy || url.trim() === ''}>
          {busy ? 'Iniciando…' : 'Buscar leads'}
        </button>
      </div>
      {error && (
        <p id="busca-erro" role="alert" className="error">
          {error}
        </p>
      )}
    </form>
  );
}
