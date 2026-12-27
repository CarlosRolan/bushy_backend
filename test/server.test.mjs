import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";

const GOOD_ORIGIN = "https://bushy-frontend.vercel.app";
const SERVER_FILE = fileURLToPath(new URL("../server/server.mjs", import.meta.url));

let server;
let url;

async function getFreePort() {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  probe.close();
  await once(probe, "close");
  return port;
}

// Resolves with the open socket, or with the HTTP status of the rejection.
function connect(origin) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { origin });
    ws.on("open", () => resolve({ ws }));
    ws.on("unexpected-response", (req, res) => {
      req.destroy();
      resolve({ status: res.statusCode });
    });
    ws.on("error", reject);
  });
}

async function close(ws) {
  ws.close();
  await once(ws, "close");
}

before(async () => {
  const port = await getFreePort();
  url = `ws://127.0.0.1:${port}`;
  server = spawn(process.execPath, [SERVER_FILE], {
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      ALLOWED_ORIGINS: GOOD_ORIGIN,
      MAX_PAYLOAD_BYTES: "4096",
      MAX_CONNECTIONS: "2",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  await once(server.stdout, "data");
});

after(() => server.kill());

test("a valid origin connects", async () => {
  const { ws } = await connect(GOOD_ORIGIN);
  assert.ok(ws);
  await close(ws);
});

test("another origin, or none, is rejected", async () => {
  assert.equal((await connect("https://evil.example")).status, 403);
  assert.equal((await connect(undefined)).status, 403);
});

test("a message that is too big closes only that connection", async () => {
  const { ws } = await connect(GOOD_ORIGIN);
  ws.send("x".repeat(5000));
  const [code] = await once(ws, "close");
  assert.equal(code, 1009);

  const next = await connect(GOOD_ORIGIN);
  assert.ok(next.ws);
  await close(next.ws);
});

test("connections over the maximum are rejected", async () => {
  const first = await connect(GOOD_ORIGIN);
  const second = await connect(GOOD_ORIGIN);
  assert.equal((await connect(GOOD_ORIGIN)).status, 503);
  await close(first.ws);
  await close(second.ws);
});
