import { useState, type FormEvent } from 'react';
import { api, ApiError } from './api';

export function Login({ onLoggedIn }: { onLoggedIn: () => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.login(password);
      setPassword('');
      onLoggedIn();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Não foi possível entrar. Tente novamente.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card login" onSubmit={(e) => void submit(e)}>
      <h2>Entrar</h2>
      <label htmlFor="senha">Senha</label>
      <input
        id="senha"
        type="password"
        autoComplete="current-password"
        required
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        aria-describedby={error ? 'login-erro' : undefined}
      />
      {error && (
        <p id="login-erro" role="alert" className="error">
          {error}
        </p>
      )}
      <button type="submit" disabled={busy || password === ''}>
        {busy ? 'Entrando…' : 'Entrar'}
      </button>
    </form>
  );
}
