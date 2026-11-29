export function LgpdNotice() {
  return (
    <aside className="notice" aria-label="Aviso sobre uso dos dados">
      <p>
        <strong>Uso responsável.</strong> Os leads são potenciais clientes inferidos de sinais públicos. Essas pessoas
        não consentiram em ser contatadas. O uso dos dados deve seguir a LGPD e os termos de cada fonte. A aplicação
        nunca envia mensagens por você.
      </p>
    </aside>
  );
}

export function Warnings({ items }: { items: string[] }) {
  if (items.length === 0) return null;
  return (
    <section className="warnings" aria-label="Avisos das fontes">
      <h3>Avisos das fontes</h3>
      <ul>
        {items.map((w, i) => (
          <li key={i}>{w}</li>
        ))}
      </ul>
    </section>
  );
}
