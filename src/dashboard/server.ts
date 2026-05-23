import express from 'express';
import { MitmServer } from '../proxy/mitm-server.js';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { InterceptedSession } from '../types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

export class DashboardServer {
  private app = express();

  constructor(
    private port: number,
    private mitmServer: MitmServer,
    private cdpPort: number,
    private proxyId: string,
    private sslCaDir: string
  ) {
    // Enable CORS for frontend development
    this.app.use((req, res, next) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Headers', '*');
      res.setHeader('Access-Control-Allow-Methods', '*');
      next();
    });
    this.setupEndpoints();
  }

  private setupEndpoints() {
    // 1. SSE Events Endpoint
    this.app.get('/api/events', (req, res) => {
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders();

      // Send initial connection state
      res.write(`data: ${JSON.stringify({ event: 'connected', data: 'Connected to event stream' })}\n\n`);

      const onSessionRequest = (session: InterceptedSession) => {
        // Strip response body for stream performance
        const sessionCopy = {
          ...session,
          response: session.response ? {
            ...session.response,
            body: undefined
          } : undefined
        };
        res.write(`data: ${JSON.stringify({ event: 'request', data: sessionCopy })}\n\n`);
      };

      const onSessionResponse = (session: InterceptedSession) => {
        // Strip response body for stream performance
        const sessionCopy = {
          ...session,
          response: session.response ? {
            ...session.response,
            body: undefined
          } : undefined
        };
        res.write(`data: ${JSON.stringify({ event: 'response', data: sessionCopy })}\n\n`);
      };

      this.mitmServer.on('request', onSessionRequest);
      this.mitmServer.on('response', onSessionResponse);

      req.on('close', () => {
        this.mitmServer.off('request', onSessionRequest);
        this.mitmServer.off('response', onSessionResponse);
      });
    });

    // 2. Fetch session body on demand
    this.app.get('/api/sessions/:id/body', (req, res) => {
      const session = this.mitmServer.getSession(req.params.id);
      if (session?.response?.body) {
        res.json({
          body: session.response.body.toString('base64'),
          contentType: session.response.headers['content-type'],
        });
      } else {
        res.status(404).json({ error: 'Body not found or not available' });
      }
    });

    // 3. Download CA Certificate
    this.app.get(['/ca.pem', '/DevProxy-Root-CA.pem', '/DevProxy-Root-CA.crt'], (req, res) => {
      const caPath = join(this.sslCaDir, 'certs', 'ca.pem');
      if (fs.existsSync(caPath)) {
        const filename = req.path.endsWith('.crt') ? 'DevProxy-Root-CA.crt' : 'DevProxy-Root-CA.pem';
        res.download(caPath, filename);
      } else {
        res.status(404).send('CA certificate not found. Start the proxy first.');
      }
    });

    // 4. Static frontend file serving / fallback
    const frontendDist = join(__dirname, '..', '..', 'frontend', 'dist');
    if (fs.existsSync(frontendDist)) {
      this.app.use(express.static(frontendDist));
      this.app.get('*', (req, res, next) => {
        if (req.path.startsWith('/api') || req.path === '/ca.pem' || req.path === '/DevProxy-Root-CA.pem' || req.path === '/DevProxy-Root-CA.crt') {
          return next();
        }
        res.sendFile(join(frontendDist, 'index.html'));
      });
    } else {
      this.app.get('/', (req, res) => {
        res.send(`
          <!DOCTYPE html>
          <html>
          <head>
            <title>MITM Proxy Dashboard</title>
            <style>
              body { font-family: sans-serif; padding: 20px; line-height: 1.6; max-width: 800px; margin: 0 auto; }
              .card { border: 1px solid #ccc; padding: 15px; border-radius: 8px; margin-bottom: 20px; box-shadow: 0 2px 4px rgba(0,0,0,0.1); }
              button { padding: 10px 15px; cursor: pointer; background: #007bff; color: white; border: none; border-radius: 4px; }
              button:hover { background: #0056b3; }
              pre { background: #f4f4f4; padding: 10px; border-radius: 4px; overflow-x: auto; }
              code { color: #d63384; }
              a { color: #007bff; text-decoration: none; }
              a:hover { text-decoration: underline; }
            </style>
          </head>
          <body>
            <h1>MITM Proxy Dashboard (Fallback)</h1>
            
            <div class="card">
              <h2>1. Install Certificate</h2>
              <p>To intercept HTTPS traffic, you must install and trust the Root CA certificate.</p>
              <button onclick="window.location.href='/DevProxy-Root-CA.pem'">Download DevProxy-Root-CA.pem</button>
              <p><small>Note: On macOS, you need to open Keychain Access, import the cert, and set it to "Always Trust".</small></p>
            </div>

            <div class="card">
              <h2>2. Configure Proxy</h2>
              <p>Set your browser or system proxy to:</p>
              <pre>Host: <code>127.0.0.1</code>\nPort: <code>8080</code></pre>
            </div>

            <div class="card">
              <h2>3. Inspect Traffic</h2>
              <p>This proxy exposes a Chrome DevTools compatible endpoint.</p>
              <p>1. Open <code>chrome://inspect</code> in a Chrome-based browser.</p>
              <p>2. Ensure <code>127.0.0.1:${this.cdpPort}</code> is in the "Configure..." list.</p>
              <p>3. Look for <strong>"MITM Proxy"</strong> under Remote Target and click <strong>inspect</strong>.</p>
              
              <hr>
              <p>Direct Link (might require DevTools extensions or specific browser settings):</p>
              <a href="devtools://devtools/bundled/js_app.html?remoteHub=true&ws=127.0.0.1:${this.cdpPort}/devtools/page/${this.proxyId}">
                Open DevTools UI
              </a>
            </div>
          </body>
          </html>
        `);
      });
    }
  }

  public async start(): Promise<void> {
    return new Promise((resolve) => {
      this.app.listen(this.port, '127.0.0.1', () => {
        console.log(`Dashboard Server listening on 127.0.0.1:${this.port}`);
        resolve();
      });
    });
  }
}
