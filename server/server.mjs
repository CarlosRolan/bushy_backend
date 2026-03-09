import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { WebSocketServer } from "ws";
import Msg, {
  ACTION_EXIT,
  ACTION_NEW_PLAYER,
  ACTION_NEW_POS,
  ACTION_REGISTER,
  ACTION_WIN,
  ACTION_LOST,
  ACTION_MAP_INFO,
  ACTION_MAX_PLAYERS
} from "../msg.mjs";

loadLocalEnvFile();

const PORT = Number(process.env.PORT) || 5500;
const DEBUG_LOGS = process.env.DEBUG_LOGS === "true";
const ENABLE_HEARTBEAT_LOGS = process.env.ENABLE_HEARTBEAT_LOGS === "true";
const HEARTBEAT_INTERVAL_MS = Number(process.env.HEARTBEAT_INTERVAL_MS) || 3000;

function loadLocalEnvFile() {
  const envPath = resolve(process.cwd(), ".env");
  if (!existsSync(envPath)) {
    return;
  }

  const content = readFileSync(envPath, "utf8");
  for (const rawLine of content.split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }

    const separatorIndex = line.indexOf("=");
    if (separatorIndex <= 0) {
      continue;
    }

    const key = line.slice(0, separatorIndex).trim();
    const value = line.slice(separatorIndex + 1).trim();
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

function debug(...args) {
  if (DEBUG_LOGS) {
    console.log(...args);
  }
}

function info(...args) {
  console.log(...args);
}

function error(...args) {
  console.error(...args);
}

const server = createServer((req, res) => {
  if (req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status: "ok" }));
    return;
  }

  res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("Maze websocket server running");
});

const wss = new WebSocketServer({ server });
const playerIds = new Set();

function listenConnections() {
  wss.on("connection", function connection(ws) {
    debug("onConnection");

    ws.on("message", function incoming(message) {
      debug("onMsg");
      try {
        handleClientMsg(JSON.parse(message), ws);
      } catch (error) {
        error("Invalid message payload", error);
      }
    });

    ws.on("close", function close() {
      debug("onClose");
      onClientExit(ws);
    });
  });
}

//OnNewMsg from Client
function handleClientMsg(message, ws) {
  const { ACTION, CONTENT } = message;

  debug(message);

  switch (ACTION) {

    case ACTION_WIN:
      onPlayerVictory(CONTENT, ws);
      break;

    case ACTION_REGISTER:
      onNewPlayer(CONTENT, ws);
      break;

    case ACTION_NEW_POS:
      onNewPosition(CONTENT);
      break;

    default:
      debug("Unknown action:", ACTION);
      break;
  }
}

//On ACTION_WIN
function onPlayerVictory(playerId, ws) {
  const msgLost = new Msg(ACTION_LOST, playerId);
  broadcastExcept(ws, msgLost);
}

//On ACTION_REGISTER
function onNewPlayer(playerId, ws) {
  ws.id = playerId;
  if (playerIds.size < 3) {
    playerIds.add(playerId);
    //Sending msg to the rest of the players
    broadcastExcept(ws, new Msg(ACTION_NEW_PLAYER, playerId));
    //Sending msg to the player
    sendMsgToClient(ws, new Msg(ACTION_MAP_INFO, Array.from(playerIds)));
  } else {
    debug("MAX Players reached");
    sendMsgToClient(ws, new Msg(ACTION_MAX_PLAYERS));
  }
}

//On ACTION_NEW_POS
function onNewPosition(content) {
  const { id } = content;
  const msg = new Msg(ACTION_NEW_POS, content)
  if (playerIds.has(id)) {
    wss.clients.forEach(function each(client) {
      if (client.id != id) {
        client.send(msg.pack());
      }
    });
  }
}

//On CLOSE conection
function onClientExit(ws) {

  if (ws.id) {
    debug("PLAYER[" + ws.id + "] has left");
    playerIds.delete(ws.id);
    debug(playerIds);
    broadcastExcept(ws, new Msg(ACTION_EXIT, ws.id));
  }
}

//UTILS--
function sendMsgToClient(ws, msg) {
  try {
    ws.send(msg.pack());
  } catch (error) {
    console.error(error);
  }
}

function broadcast(content, msg) {
  wss.clients.forEach(function each(client) {
    client.send(msg.pack());
  });
}

function broadcastExcept(excludedClient, message) {
  wss.clients.forEach(function each(client) {
    if (client !== excludedClient) {
      client.send(message.pack());
    }
  });
}

listenConnections();
server.listen(PORT, () => {
  info(`Server listening on port ${PORT}`);
  info(`Debug logs: ${DEBUG_LOGS ? "enabled" : "disabled"}`);
  info(`Heartbeat logs: ${ENABLE_HEARTBEAT_LOGS ? "enabled" : "disabled"}`);
});

if (ENABLE_HEARTBEAT_LOGS) {
  info(`Heartbeat interval: ${HEARTBEAT_INTERVAL_MS}ms`);
  setInterval(() => {
    info("Connected players:", Array.from(playerIds));
  }, HEARTBEAT_INTERVAL_MS);
}
