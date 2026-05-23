# dev-proxy

A Node.js HTTP/HTTPS Man-in-the-Middle (MITM) proxy server that streams intercepted traffic to Chrome DevTools Protocol (CDP) client endpoints. This allows you to inspect real-time backend/API HTTP/HTTPS traffic of your application using Chrome's native DevTools frontend!

## Project Overview

This project intercepts network calls flowing from a client (e.g., your browser or application under development) via a proxy, and maps HTTP/HTTPS requests/responses into CDP Network domain events (`Network.requestWillBeSent`, `Network.responseReceived`, etc.). 

By exposing a Chrome DevTools compatible target endpoint, you can use the standard Chrome DevTools Inspector interface (specifically `chrome://inspect`) to view, inspect, filter, and analyze the intercepted traffic.

## Architecture

### High-Level Flow

```
┌───────────────────────────────────────┐
│ Chrome DevTools (chrome://inspect)    │
└───────────────────┬───────────────────┘
                    │ CDP (WebSocket)
                    ▼
┌───────────────────────────────────────┐
│ CDP Server (Port 9222)                │
│ - Translates HTTP events to CDP       │
│ - Serves /json metadata endpoints     │
└───────────────────▲───────────────────┘
                    │ Events (Request/Response)
┌───────────────────┴───────────────────┐
│ MITM Proxy (Port 8080)                │
│ - Intercepts HTTP/HTTPS traffic       │
│ - Uses http-mitm-proxy library        │
└───────────────────────────────────────┘
                    ▲
┌───────────────────┴───────────────────┐
│ Dashboard Server (Port 3000)          │
│ - Serves CA certificate download      │
│ - Displays instructions / fallback UI │
└───────────────────────────────────────┘
```

### Folder Structure

```
dev-proxy/
├── src/                          # TypeScript source files
│   ├── main.ts                   # Entry point (initializes all servers)
│   ├── types.ts                  # Shared TypeScript interfaces
│   ├── proxy/
│   │   └── mitm-server.ts        # HTTPS MITM Proxy Server using http-mitm-proxy
│   ├── cdp/
│   │   ├── cdp-server.ts         # WebSocket/HTTP server for DevTools Protocol
│   │   └── event-mapper.ts       # Maps proxy events to CDP Network events
│   └── dashboard/
│       └── server.ts             # Express server for CA download and setup guide
├── package.json                  # Scripts & dependencies
├── tsconfig.json                 # TypeScript compiler configuration
└── Readme.md                     # Project documentation

~/.dev-proxy/                     # Globally stored SSL CA certificate & keys
```

### Key Components

1. **MitmServer (MITM Proxy)**
   - Listens on port `8080` (binds to `127.0.0.1`).
   - Acts as an HTTP/HTTPS Man-in-the-Middle proxy using the `http-mitm-proxy` package.
   - Automatically generates a custom CA certificate and signs on-the-fly certificates to decrypt SSL/TLS traffic.
   - Emits `request` and `response` events with complete payload data.

2. **CdpServer (Chrome DevTools Protocol Server)**
   - Listens on port `9222` (binds to `127.0.0.1`).
   - Implements a subset of the Chrome DevTools Protocol, specifically `/json/list` and `/json/version` HTTP endpoints.
   - Accepts WebSocket connections from Chrome DevTools and maps `Network.getResponseBody` requests to retrieve raw HTTP response bodies.

3. **EventMapper**
   - Connects `MitmServer` events to `CdpServer`.
   - Formats proxy traffic into CDP Network domain events (`Network.requestWillBeSent`, `Network.responseReceived`, and `Network.loadingFinished`) and broadcasts them to all connected DevTools instances.

4. **Dashboard Server**
   - Listens on port `3000` (binds to `127.0.0.1`).
   - Serves the generated root CA certificate `ca.pem` for installation.
   - Hosts a quick-setup instruction interface.

---

## Quick Start

### 1. Install Dependencies

Ensure you have Node.js 20+ installed.

```bash
npm install
```

### 2. Start the Proxy Server

To run the proxy in development mode (watches for changes and auto-restarts):

```bash
npm run dev
```

Or to build and run in production mode:

```bash
npm run build
npm start
```

Once started, the console will output:
- **MITM Proxy**: `127.0.0.1:8080`
- **CDP Server**: `127.0.0.1:9222`
- **Dashboard**: `http://127.0.0.1:3000`

---

## Setup & Configuration

To intercept HTTPS traffic, you must configure your operating system or browser to trust the proxy's CA certificate and route traffic through the proxy.

### 1. Trust the CA Certificate
1. Open `http://127.0.0.1:3000` in your browser.
2. Click **Download DevProxy-Root-CA.pem** (or the `.crt` version) to download the root certificate.
3. Trust the downloaded certificate:
   - **macOS**: Double-click `DevProxy-Root-CA.crt` to open Keychain Access -> drag/import it into System/login -> Right-click the certificate -> Get Info -> Expand **Trust** -> Change "When using this certificate" to **Always Trust**.
   - **Windows**: Open `certmgr.msc` -> Import `DevProxy-Root-CA.pem` into **Trusted Root Certification Authorities**.

### 2. Configure System/Browser Proxy
Configure your client application or system network proxy to:
- **Protocol**: HTTP / HTTPS
- **Host**: `127.0.0.1`
- **Port**: `8080`

### 3. Open Chrome DevTools Inspector
1. Open a Chromium-based browser (Chrome, Edge, Brave).
2. Navigate to `chrome://inspect`.
3. Click **Configure...** next to "Discover network targets".
4. Add `127.0.0.1:9222`.
5. Under **Remote Target**, find the **"MITM Proxy"** target and click **inspect**.
6. Switch to the **Network** tab in the newly opened DevTools window.
7. Send some traffic through the proxy (port `8080`) to see it recorded in real time!

---

## Architecture Rationale

- **Node.js + http-mitm-proxy**: Utilizing Node.js gives us access to robust stream manipulation and established proxy libraries.
- **CDP Integration**: By mapping traffic to the native Chrome DevTools Protocol, we completely bypass the need to build a custom, complex UI for log analysis. We leverage Chrome's built-in, highly optimized DevTools frontend for searching, filtering, and inspecting headers/payloads.
- **TypeScript**: Ensures type safety and cleaner structure for routing events between the proxy listener and WebSocket broadcasts.

## Future Enhancements

- Support for request and response modification/blocking (mocking API responses).
- Direct HAR file export support.
- Configurable rules to ignore specific domains or hosts to reduce noise.
- Automated system proxy configuration utility helper script.
