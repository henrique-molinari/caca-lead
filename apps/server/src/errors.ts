import { ZodError } from 'zod';

export interface ErrorBody {
  error: { code: string; message: string };
}

/** Erro de aplicação com mensagem própria (segura para o cliente). */
export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
  }
}

const body = (code: string, message: string): ErrorBody => ({ error: { code, message } });

/**
 * Converte qualquer erro em resposta {error:{code,message}}. Nunca devolve stack nem a
 * mensagem original de erros que não sejam HttpError (podem conter dados sensíveis).
 */
export function toErrorResponse(err: unknown): { status: number; body: ErrorBody } {
  if (err instanceof HttpError) return { status: err.status, body: body(err.code, err.message) };
  if (err instanceof ZodError) return { status: 400, body: body('invalid_request', 'Requisição inválida.') };
  const status =
    typeof err === 'object' && err !== null && 'statusCode' in err ? Number((err as { statusCode: unknown }).statusCode) : 500;
  switch (status) {
    case 401:
      return { status, body: body('unauthorized', 'Autenticação necessária.') };
    case 403:
      return { status, body: body('forbidden', 'Acesso negado.') };
    case 404:
      return { status, body: body('not_found', 'Não encontrado.') };
    case 413:
      return { status, body: body('payload_too_large', 'Corpo da requisição grande demais.') };
    case 415:
      return { status, body: body('unsupported_media_type', 'Tipo de conteúdo não suportado.') };
    case 429:
      return { status, body: body('rate_limited', 'Muitas requisições. Tente mais tarde.') };
    default:
      if (status >= 400 && status < 500) return { status, body: body('invalid_request', 'Requisição inválida.') };
      return { status: 500, body: body('internal_error', 'Erro interno.') };
  }
}
