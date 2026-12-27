import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";

const ALLOWED = "https://bushy-frontend.vercel.app";
const serverPath = fileURLToPath(new URL("../server/server.mjs", import.meta.url));
let server;
let url;

async function freePort() {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  probe.close();
  await once(probe, "close");
  return port;
}

// Resolves to the open socket, or to the HTTP status when the server rejects it.
function connect(origin) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { origin });
    ws.on("open", () => resolve(ws));
    ws.on("unexpected-response", (req, res) => {
      req.destroy();
      resolve(res.statusCode);
    });
    ws.on("error", reject);
  });
}

async function close(ws) {
  ws.close();
  await once(ws, "close");
}

before(async () => {
  const port = await freePort();
  url = `ws://127.0.0.1:${port}`;
  server = spawn(process.execPath, [serverPath], {
    // An empty ALLOWED_ORIGINS checks the default value.
    env: { ...process.env, PORT: String(port), HOST: "", ALLOWED_ORIGINS: "", MAX_CONNECTIONS: "2", MAX_PAYLOAD_BYTES: "4096" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const [output] = await once(server.stdout, "data");
  assert.match(String(output), /127\.0\.0\.1/);
});

after(() => server.kill());

test("accepts the allowed origin", async () => {
  const ws = await connect(ALLOWED);
  assert.ok(ws instanceof WebSocket);
  await close(ws);
});

test("rejects another origin and a missing origin", async () => {
  assert.equal(await connect("https://evil.example"), 403);
  assert.equal(await connect(undefined), 403);
});

test("closes a connection that sends too much and keeps running", async () => {
  const ws = await connect(ALLOWED);
  ws.send("x".repeat(5000));
  const [code] = await once(ws, "close");
  assert.equal(code, 1009);
  await close(await connect(ALLOWED));
});

test("rejects connections over the limit", async () => {
  const open = [await connect(ALLOWED), await connect(ALLOWED)];
  assert.equal(await connect(ALLOWED), 503);
  await Promise.all(open.map(close));
});
