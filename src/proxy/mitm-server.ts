import { Proxy } from 'http-mitm-proxy';
import { EventEmitter } from 'events';
import { InterceptedSession } from '../types.js';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import os from 'node:os';
import fs from 'node:fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

/** Older sessions are dropped, so a long run does not keep every body in memory. */
export const MAX_SESSIONS = 1000;

export class MitmServer extends EventEmitter {
  private proxy: Proxy;
  private sessions: Map<string, InterceptedSession> = new Map();
  private sslCaDir: string;
  private requestIds: WeakMap<object, string> = new WeakMap();

  constructor(sslCaDir?: string) {
    super();
    this.proxy = new Proxy();
    const localCaDir = join(__dirname, '..', '..', '.http-mitm-proxy');
    const globalCaDir = join(os.homedir(), '.dev-proxy');
    this.sslCaDir = sslCaDir || (fs.existsSync(localCaDir) ? localCaDir : globalCaDir);
  }

  public async start(port: number = 8080): Promise<void> {
    this.proxy.onError((ctx: any, err: any) => {
      console.error('Proxy Error:', err);
      this.fail(ctx, err);
    });

    this.proxy.onRequest((ctx: any, callback: any) => {
      const requestId = randomUUID();
      const requestData = {
        id: requestId,
        method: ctx.clientToProxyRequest.method,
        url: ctx.clientToProxyRequest.url,
        headers: ctx.clientToProxyRequest.headers,
        startTime: Date.now(),
      };

      // Correctly handle full URL
      const host = ctx.clientToProxyRequest.headers.host;
      const protocol = ctx.isSSL ? 'https' : 'http';
      requestData.url = `${protocol}://${host}${ctx.clientToProxyRequest.url}`;

      const session: InterceptedSession = {
        id: requestId,
        request: requestData,
      };

      this.sessions.set(requestId, session);
      this.requestIds.set(ctx, requestId);
      if (this.sessions.size > MAX_SESSIONS) {
        this.sessions.delete(this.sessions.keys().next().value!);
      }
      this.emit('request', session);

      ctx.onResponse((ctx: any, callback: any) => {
        const responseChunks: Buffer[] = [];
        ctx.onResponseData((ctx: any, chunk: Buffer, callback: any) => {
          responseChunks.push(chunk);
          return callback(undefined, chunk);
        });

        ctx.onResponseEnd((ctx: any, callback: any) => {
          const session = this.sessions.get(requestId);
          if (session) {
            const response = ctx.serverToProxyResponse;
            session.response = {
              id: requestId,
              status: response ? response.statusCode : ctx.proxyToClientResponse.statusCode,
              statusText: response?.statusMessage ?? '',
              headers: response ? response.headers : {},
              endTime: Date.now(),
              body: Buffer.concat(responseChunks),
            };
            this.emit('response', session);
          }
          return callback();
        });

        return callback();
      });

      return callback();
    });

    return new Promise((resolve, reject) => {
      // The library reports a port already in use here, not to the listen callback
      this.proxy.onError((_ctx: any, err: any, kind?: string) => {
        if (kind === 'HTTP_SERVER_ERROR') reject(err);
      });
      this.proxy.listen({ port, host: '127.0.0.1', sslCaDir: this.sslCaDir }, (err: any) => {
        if (err) {
          reject(err);
          return;
        }
        console.log(`MITM Proxy listening on 127.0.0.1:${port}`);
        console.log(`SSL CA directory: ${this.sslCaDir}`);
        resolve();
      });
    });
  }

  /** Report a request that will never get a response, such as when the server is down. */
  private fail(ctx: any, err: any) {
    const id = ctx && this.requestIds.get(ctx);
    const session = id && this.sessions.get(id);
    if (!session || session.response || session.error) return;
    session.error = err?.code ?? err?.message ?? 'unknown error';
    this.emit('failure', session);
  }

  public getSession(id: string): InterceptedSession | undefined {
    return this.sessions.get(id);
  }

  public stop() {
    this.proxy.close();
  }
}
