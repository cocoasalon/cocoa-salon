import { Injectable } from '@nestjs/common';

export const CUBO_HTTP_CLIENT = Symbol('CUBO_HTTP_CLIENT');

export interface CuboHttpRequest {
  url: string;
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  body?: string;
  signal: AbortSignal;
  redirect: 'error';
}

export interface CuboHttpResponse {
  status: number;
  ok: boolean;
  text(): Promise<string>;
}

export interface CuboHttpClient {
  request(req: CuboHttpRequest): Promise<CuboHttpResponse>;
}

@Injectable()
export class FetchCuboHttpClient implements CuboHttpClient {
  async request(req: CuboHttpRequest): Promise<CuboHttpResponse> {
    const res = await fetch(req.url, {
      method: req.method,
      headers: req.headers,
      body: req.body,
      signal: req.signal,
      redirect: req.redirect,
    });
    return {
      status: res.status,
      ok: res.ok,
      text: () => res.text(),
    };
  }
}
