import WebSocket from 'ws';

async function main() {
  try {
    const listResponse = await fetch("http://127.0.0.1:9222/json/list");
    if (!listResponse.ok) {
      throw new Error(`CDP server returned status ${listResponse.status}`);
    }
    const targets = await listResponse.json();
    const proxyTarget = targets.find(t => t.title === "MITM Proxy" || t.description === "MITM Proxy Session");
    if (!proxyTarget) {
      console.error("Could not find MITM Proxy target. Is the proxy server running?");
      process.exit(1);
    }
    const wsUrl = proxyTarget.webSocketDebuggerUrl;
    console.log(`Connecting to CDP WebSocket at: ${wsUrl}`);
    const ws = new WebSocket(wsUrl);

    ws.on('open', () => {
      console.log("Connected to proxy. Listening for traffic in real-time... Send requests through port 8080 to see them here.");
      ws.send(JSON.stringify({
        id: 1,
        method: "Network.enable",
        params: {}
      }));
    });

    ws.on('message', (data) => {
      const msg = JSON.parse(data.toString());
      if (msg.method === "Network.requestWillBeSent") {
        console.log(`\x1b[36m[REQUEST]\x1b[0m  ${msg.params.request.method} ${msg.params.request.url}`);
      } else if (msg.method === "Network.responseReceived") {
        console.log(`\x1b[32m[RESPONSE]\x1b[0m Status: ${msg.params.response.status} | Content-Type: ${msg.params.response.mimeType}`);
      }
    });

    ws.on('close', () => {
      console.log("Connection closed.");
    });
  } catch (err) {
    console.error("Error:", err.message);
  }
}

main();
