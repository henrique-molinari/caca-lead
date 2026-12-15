import { z } from 'zod';

/** Colunas de exportação (CSV/XLSX), nesta ordem exata. */
export const EXPORT_COLUMNS = [
  'nome/username',
  'rede social encontrada',
  'post feito (link)',
  'email',
  'telefone',
  'endereço',
  'localização',
] as const;

export const DATE_UNAVAILABLE = 'data indisponível' as const;

export const LeadSourceSchema = z.enum(['web', 'github', 'hackernews', 'stackexchange']);
export type LeadSource = z.infer<typeof LeadSourceSchema>;

const HttpsUrl = z
  .string()
  .max(2048)
  .refine((v) => {
    try {
      return new URL(v).protocol === 'https:';
    } catch {
      return false;
    }
  }, 'URL https inválida');

/** Data ISO (AAAA-MM-DD ou data-hora ISO) ou o texto fixo "data indisponível". */
export const PostDateSchema = z.union([
  z.literal(DATE_UNAVAILABLE),
  z.string().regex(/^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:\d{2})?)?$/),
]);

export const ContactSourceSchema = z
  .object({
    field: z.enum(['email', 'phone', 'address']),
    url: HttpsUrl,
  })
  .strict();
export type ContactSource = z.infer<typeof ContactSourceSchema>;

export const EvidenceSchema = z
  .object({
    quote: z.string().min(1).max(1000),
    url: HttpsUrl,
  })
  .strict();

export const LeadSchema = z
  .object({
    id: z.uuid(),
    // campos de exportação (mesma ordem de EXPORT_COLUMNS)
    username: z.string().min(1).max(200),
    network: z.string().min(1).max(100),
    postUrl: HttpsUrl,
    email: z.string().max(320),
    phone: z.string().max(50),
    address: z.string().max(500),
    location: z.string().max(200),
    // metadados
    score: z.number().min(0).max(100),
    evidence: EvidenceSchema,
    source: LeadSourceSchema,
    postDate: PostDateSchema,
    contactSources: z.array(ContactSourceSchema).max(10),
  })
  .strict();
export type Lead = z.infer<typeof LeadSchema>;

/** Linha de exportação (sem neutralização de fórmulas: isso é feito no exportador). */
export function leadToExportRow(l: Lead): string[] {
  return [l.username, l.network, l.postUrl, l.email, l.phone, l.address, l.location];
}

export const SearchStatusSchema = z.enum(['queued', 'running', 'completed', 'incomplete', 'failed', 'canceled']);
export type SearchStatus = z.infer<typeof SearchStatusSchema>;

export const SearchLimitsSchema = z
  .object({
    maxLeads: z.number().int().positive(),
    maxWebSearches: z.number().int().positive(),
    maxMinutes: z.number().positive(),
    maxLlmCalls: z.number().int().positive(),
    maxTokens: z.number().int().positive(),
  })
  .strict();
export type SearchLimits = z.infer<typeof SearchLimitsSchema>;

export const SearchProgressSchema = z
  .object({
    phase: z.string().min(1).max(50),
    percent: z.number().min(0).max(100),
    leadCount: z.number().int().min(0),
    webSearches: z.number().int().min(0),
    llmCalls: z.number().int().min(0),
    tokens: z.number().int().min(0),
    elapsedSeconds: z.number().min(0),
    /** Candidatos recebidos das fontes (antes da verificação). */
    candidates: z.number().int().min(0).optional(),
    /** Candidatos com autor e trecho confirmados na fonte. */
    verified: z.number().int().min(0).optional(),
    /** Consultas feitas por fonte (web, github, hackernews, stackexchange). */
    sources: z.record(z.string().max(32), z.number().int().min(0)).optional(),
  })
  .strict();
export type SearchProgress = z.infer<typeof SearchProgressSchema>;

const MessageData = z.object({ code: z.string().min(1).max(64), message: z.string().max(500) }).strict();

export const SearchEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('progress'), data: SearchProgressSchema }).strict(),
  z.object({ type: z.literal('lead_count'), data: z.object({ count: z.number().int().min(0) }).strict() }).strict(),
  z.object({ type: z.literal('warning'), data: MessageData }).strict(),
  z
    .object({
      type: z.literal('done'),
      data: z.object({ status: SearchStatusSchema, leadCount: z.number().int().min(0), reason: z.string().max(500).optional() }).strict(),
    })
    .strict(),
  z.object({ type: z.literal('error'), data: MessageData }).strict(),
]);
export type SearchEvent = z.infer<typeof SearchEventSchema>;

// ---- Rotas ----

export const ErrorResponseSchema = z
  .object({ error: z.object({ code: z.string(), message: z.string() }).strict() })
  .strict();
export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;

export const LoginRequestSchema = z.object({ password: z.string().min(1).max(256) }).strict();
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const OkResponseSchema = z.object({ ok: z.literal(true) }).strict();

/** GET /api/session: `demo: true` só no modo de demonstração (dados sintéticos). */
export const SessionResponseSchema = z.object({ ok: z.literal(true), demo: z.boolean().optional() }).strict();
export type SessionResponse = z.infer<typeof SessionResponseSchema>;

export const CreateSearchRequestSchema = z.object({ url: HttpsUrl }).strict();
export type CreateSearchRequest = z.infer<typeof CreateSearchRequestSchema>;

export const SearchIdParamsSchema = z.object({ id: z.uuid() }).strict();

export const SearchSchema = z
  .object({
    id: z.uuid(),
    status: SearchStatusSchema,
    createdAt: z.string(),
    finishedAt: z.string().nullable(),
    progress: SearchProgressSchema.nullable(),
    leadCount: z.number().int().min(0),
    /** Motivo quando "incomplete"/"failed" (ex.: fontes esgotadas com N leads). */
    reason: z.string().max(500).nullable(),
  })
  .strict();
export type Search = z.infer<typeof SearchSchema>;

export const LeadsResponseSchema = z.object({ leads: z.array(LeadSchema) }).strict();

export const SuppressRequestSchema = z.object({ identifier: z.string().trim().min(1).max(200) }).strict();
export type SuppressRequest = z.infer<typeof SuppressRequestSchema>;
