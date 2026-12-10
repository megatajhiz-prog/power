import { AnalysisRequest, AnalysisResponse, Schema } from './types';

/** The one place the Angular code asks a calculator for anything. Implementations: HttpEngine (now), PyodideEngine (phase 2). */
export interface PowerPlantEngine {
  readonly kind: string;
  schema(): Promise<Schema>;
  analyze(request: AnalysisRequest): Promise<AnalysisResponse>;
}

export class EngineError extends Error {
  constructor(message: string, readonly status?: number) { super(message); this.name = 'EngineError'; }
}

type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: unknown }) =>
  Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

/** Talks to `python -m powerplant.api --serve PORT` (same JSON contract as the CLI). Local use only: the server has no authentication. */
export class HttpEngine implements PowerPlantEngine {
  readonly kind = 'http';
  private cachedSchema?: Schema;
  constructor(private readonly baseUrl: string = 'http://127.0.0.1:8080',
              private readonly fetchImpl: FetchLike = (globalThis as unknown as { fetch: FetchLike }).fetch) {}

  private async call(path: string, init?: { method?: string; body?: string }): Promise<unknown> {
    let res;
    try {
      res = await this.fetchImpl(this.baseUrl.replace(/\/$/, '') + path,
        { ...init, headers: init?.body ? { 'Content-Type': 'application/json' } : undefined });
    } catch (e) {
      throw new EngineError(`Cannot reach the analysis service at ${this.baseUrl}: ${(e as Error).message}`);
    }
    const text = await res.text();
    let json: unknown;
    try { json = JSON.parse(text); } catch { throw new EngineError(`Analysis service returned non-JSON (HTTP ${res.status})`, res.status); }
    if (!res.ok && !(json as AnalysisResponse)?.error) throw new EngineError(`HTTP ${res.status}`, res.status);
    return json;
  }

  async schema(): Promise<Schema> {
    if (!this.cachedSchema) this.cachedSchema = (await this.call('/schema')) as Schema;
    return this.cachedSchema;
  }

  /** Never throws for an analysis the service rejected: the response has ok=false and a message. Throws EngineError when the service is unreachable. */
  async analyze(request: AnalysisRequest): Promise<AnalysisResponse> {
    return (await this.call('/analyze', { method: 'POST', body: JSON.stringify(request) })) as AnalysisResponse;
  }
}
