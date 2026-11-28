import type { IncomingMessage, Server, ServerResponse } from "http";

declare const tizen: import("../diagnostics/service/openDiagnosticsStore").DiagnosticsStorageHost | undefined;
declare const require: (name: string) => unknown;

const http = require("http") as typeof import("http");
const parseUrl = require("url") as typeof import("url");
const createHomeMode = require("./home-mode") as typeof import("./createHomeMode").default;
const openHomeStore = require("./home-store") as typeof import("./openHomeStore").default;

const HOME_CONTROL_PATH = "/control/home";
const LOOPBACK_HOST = "127.0.0.1";
const LOCAL_CONTROL_MARKER = "1";
const WATCHER_PORT = 47790;
const MAX_MODE_REQUEST_CHARACTERS = 4096;
const HTTP_STATUS = {
  ok: 200,
  badRequest: 400,
  forbidden: 403,
  notFound: 404,
  methodNotAllowed: 405,
  conflict: 409,
  tooLarge: 413,
  unsupportedMedia: 415,
} as const;

let homeMode = createHomeMode(null, function () {}, false);
let server: Server | null = null;
let started = false;
let stopped = false;

function listen(): void {
  if (stopped || server) {
    return;
  }
  server = http.createServer(function (req, res) {
    const pathname = parseUrl.parse(req.url || "", true).pathname || "";
    if (pathname === "/") {
      if (req.method === "GET") {
        status(res);
      } else {
        reply(res, HTTP_STATUS.notFound, { error: "Not found" });
      }
      return;
    }
    if (pathname === "/diagnostics/logs") {
      diagnosticsLogs(req, res);
      return;
    }
    if (pathname === HOME_CONTROL_PATH) {
      controlHome(req, res);
      return;
    }
    reply(res, HTTP_STATUS.notFound, { error: "Not found" });
  });
  server.listen(WATCHER_PORT, LOOPBACK_HOST);
}

function reply(res: ServerResponse, code: number, value: unknown): void {
  res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(value));
}

function errorMessage(value: unknown): string | undefined {
  if (value === null || typeof value !== "object") {
    return undefined;
  }
  const message = (value as { message?: unknown }).message;
  return typeof message === "string" ? message : undefined;
}

function status(res: ServerResponse): void {
  reply(res, HTTP_STATUS.ok, {
    apps: [],
    heartbeats: 0,
    homeControl: homeMode.read(),
    last: null,
    leaving: false,
    running: {},
    watched: null,
  });
}

function diagnosticsLogs(req: IncomingMessage, res: ServerResponse): void {
  const headers = req.headers || {};
  if (req.method !== "GET" || headers.origin || headers["x-aerotizen-diagnostics"] !== LOCAL_CONTROL_MARKER) {
    reply(res, HTTP_STATUS.forbidden, { error: "Developer connection required" });
    return;
  }
  reply(res, HTTP_STATUS.ok, { schema_version: 1, records: [] });
}

function controlHome(req: IncomingMessage, res: ServerResponse): void {
  const headers = req.headers || {};
  if (req.method !== "POST") {
    reply(res, HTTP_STATUS.methodNotAllowed, { error: "POST required" });
    return;
  }
  if (headers.origin || headers["x-aerotizen-home"] !== LOCAL_CONTROL_MARKER) {
    reply(res, HTTP_STATUS.forbidden, { error: "Local native control required" });
    return;
  }
  if (headers["content-type"] !== "application/json") {
    reply(res, HTTP_STATUS.unsupportedMedia, { error: "JSON required" });
    return;
  }
  let body = "";
  let finished = false;
  if (req.setEncoding) {
    req.setEncoding("utf8");
  }
  req.on("data", function (chunk: string | Buffer) {
    if (finished) {
      return;
    }
    body += chunk.toString();
    if (body.length > MAX_MODE_REQUEST_CHARACTERS) {
      finished = true;
      reply(res, HTTP_STATUS.tooLarge, { error: "Request too large" });
    }
  });
  req.on("error", function () {
    if (!finished) {
      finished = true;
      reply(res, HTTP_STATUS.badRequest, { error: "Request failed" });
    }
  });
  req.on("end", function () {
    if (finished) {
      return;
    }
    finished = true;
    try {
      reply(res, HTTP_STATUS.ok, homeMode.change(JSON.parse(body)));
    } catch (error) {
      reply(res, HTTP_STATUS.conflict, { error: errorMessage(error), homeControl: homeMode.read() });
    }
  });
}

export const onStart = () => {
  if (started) {
    return;
  }
  started = true;
  // Bind only after storage resolves: the CLI checks persistence as soon as the
  // port answers, so a reachable service must already report its final state.
  openHomeStore(typeof tizen !== "undefined" ? tizen : null, function (storage, failed) {
    if (stopped) {
      return;
    }
    homeMode =
      failed || !storage ? createHomeMode(null, function () {}, false) : createHomeMode(storage, function () {}, false);
    listen();
  });
};

export const onRequest = () => {};

export const onExit = () => {
  stopped = true;
  if (server) {
    server.close();
    server = null;
  }
};
