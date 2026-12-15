import {
  CuboHttpClient,
  CuboHttpRequest,
  CuboHttpResponse,
} from '../cubo-http-client.interface';

type QueuedHandler =
  | CuboHttpResponse
  | Error
  | ((req: CuboHttpRequest) => Promise<CuboHttpResponse> | CuboHttpResponse);

export class MockCuboHttpClient implements CuboHttpClient {
  readonly requests: CuboHttpRequest[] = [];
  private readonly queue: QueuedHandler[] = [];

  enqueueJson(status: number, body: unknown): this {
    this.queue.push({
      status,
      ok: status >= 200 && status < 300,
      text: async () => JSON.stringify(body),
    });
    return this;
  }

  enqueueRaw(status: number, rawText: string): this {
    this.queue.push({
      status,
      ok: status >= 200 && status < 300,
      text: async () => rawText,
    });
    return this;
  }

  enqueueError(error: Error): this {
    this.queue.push(error);
    return this;
  }

  enqueueTimeout(): this {
    this.queue.push((req) => {
      return new Promise<CuboHttpResponse>((_resolve, reject) => {
        if (req.signal.aborted) {
          const err = new Error('The operation was aborted');
          err.name = 'AbortError';
          reject(err);
          return;
        }
        req.signal.addEventListener('abort', () => {
          const err = new Error('The operation was aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });
    });
    return this;
  }

  async request(req: CuboHttpRequest): Promise<CuboHttpResponse> {
    this.requests.push(req);
    const next = this.queue.shift();
    if (!next) {
      throw new Error('MockCuboHttpClient: no hay respuestas en cola.');
    }
    if (next instanceof Error) {
      throw next;
    }
    if (typeof next === 'function') {
      return next(req);
    }
    return next;
  }

  reset(): void {
    this.requests.length = 0;
    this.queue.length = 0;
  }
}
