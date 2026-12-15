import { useState, type FormEvent } from 'react';
import { api, ApiError } from './api';

export function SuppressForm() {
  const [identifier, setIdentifier] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      await api.suppress(identifier);
      setIdentifier('');
      setMsg({ ok: true, text: 'Pedido registrado. Buscas futuras vão excluir esse identificador.' });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof ApiError ? err.message : 'Não foi possível registrar o pedido.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="suppress">
      <summary>Pedir remoção de um identificador</summary>
      <form onSubmit={(e) => void submit(e)}>
        <p className="hint">
          Informe e-mail, @usuário, link de perfil (GitHub, Hacker News, Stack Overflow) ou site/domínio de quem pediu
          para não ser contatado. Só códigos irreversíveis (HMAC) são guardados. E-mail corporativo também suprime o
          domínio; Gmail, Outlook e similares suprimem só o endereço.
        </p>
        <label htmlFor="identificador">Identificador</label>
        <div className="row">
          <input
            id="identificador"
            type="text"
            autoComplete="off"
            maxLength={200}
            required
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
          />
          <button type="submit" disabled={busy || identifier.trim() === ''}>
            {busy ? 'Enviando…' : 'Registrar pedido'}
          </button>
        </div>
        {msg && (
          <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'ok' : 'error'}>
            {msg.text}
          </p>
        )}
      </form>
    </details>
  );
}
