"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const vm = require("node:vm");
const { serviceFactory, serviceSource } = require("./helpers/load_service.cjs");

const createMode = serviceFactory("home-mode", "launcher/src/service/createHomeMode.ts");

function memoryStore() {
  let saved = null;
  return {
    exists: () => saved !== null,
    getValue: () => saved,
    setValue: (_key, value) => {
      saved = value;
    },
  };
}

function loadControl(store) {
  const server = {
    handler: undefined,
    listeners: [],
    closed: false,
    listen(port, host) {
      this.listeners.push({ host, port });
    },
    close() {
      this.closed = true;
    },
  };
  const http = {
    createServer(handler) {
      server.handler = handler;
      return server;
    },
  };
  const module = { exports: {} };
  vm.runInNewContext(serviceSource("control", "launcher/src/service/control.ts"), {
    module,
    exports: module.exports,
    require(name) {
      if (name === "http") return http;
      if (name === "url") return require("url");
      if (name === "./home-mode") return createMode;
      if (name === "./home-store") {
        return (_host, ready) => ready(store, !store);
      }
      throw new Error("Unexpected module: " + name);
    },
  });
  function request(method, url, headers = {}, body = "") {
    const response = {
      code: null,
      headers: null,
      payload: null,
      writeHead(code, headers) {
        this.code = code;
        this.headers = headers;
      },
      end(payload) {
        this.payload = payload;
      },
    };
    const req = {
      method,
      url,
      headers,
      setEncoding() {},
      on(name, callback) {
        if (name === "data") callback(body);
        if (name === "end") callback();
        return this;
      },
    };
    assert.equal(typeof server.handler, "function");
    server.handler(req, response);
    return { ...response, json: JSON.parse(response.payload) };
  }
  return { control: module.exports, server, request };
}

test("control-only service coordinates Home without launching or watching apps", () => {
  const source = serviceSource("control", "launcher/src/service/control.ts");
  assert.doesNotMatch(source, /setInterval/);
  assert.doesNotMatch(source, /\/watch/);
  assert.doesNotMatch(source, /application\.launch/);

  const { control, server, request } = loadControl(memoryStore());
  control.onStart();
  assert.deepEqual(server.listeners, [{ host: "127.0.0.1", port: 47790 }]);

  const status = request("GET", "/");
  assert.equal(status.code, 200);
  assert.equal(status.json.leaving, false);
  assert.deepEqual(status.json.homeControl, {
    app_id: "DclHome001.Home",
    baseline_sha256: null,
    mode: "watcher",
    persistent: true,
    protocol: 1,
    transaction: null,
  });

  const rejected = request(
    "POST",
    "/control/home",
    { "content-type": "application/json" },
    JSON.stringify({
      expected_mode: "watcher",
      expected_transaction: null,
      expected_baseline_sha256: null,
      mode: "hold",
      transaction: "a".repeat(32),
      baseline_sha256: "b".repeat(64),
    }),
  );
  assert.equal(rejected.code, 403);

  const changed = request(
    "POST",
    "/control/home",
    { "content-type": "application/json", "x-aerotizen-home": "1" },
    JSON.stringify({
      expected_mode: "watcher",
      expected_transaction: null,
      expected_baseline_sha256: null,
      mode: "hold",
      transaction: "a".repeat(32),
      baseline_sha256: "b".repeat(64),
    }),
  );
  assert.equal(changed.code, 200);
  assert.equal(changed.json.mode, "hold");
  assert.equal(request("GET", "/").json.homeControl.mode, "hold");

  control.onExit();
  assert.equal(server.closed, true);
});

test("control-only service refuses a handoff when private storage is unavailable", () => {
  const { control, request } = loadControl(null);
  control.onStart();
  const status = request("GET", "/");
  assert.equal(status.json.homeControl.persistent, false);
  const refused = request(
    "POST",
    "/control/home",
    { "content-type": "application/json", "x-aerotizen-home": "1" },
    JSON.stringify({
      expected_mode: "watcher",
      expected_transaction: null,
      expected_baseline_sha256: null,
      mode: "hold",
      transaction: "a".repeat(32),
      baseline_sha256: "b".repeat(64),
    }),
  );
  assert.equal(refused.code, 409);
  assert.equal(refused.json.homeControl.mode, "watcher");
  control.onExit();
});
