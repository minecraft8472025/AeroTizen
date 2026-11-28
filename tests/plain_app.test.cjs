const { readFileSync } = require("node:fs");
const path = require("node:path");
const { loadTypeScript } = require("./helpers/load_typescript.cjs");
const assert = require("node:assert/strict");
const test = require("node:test");

const { launcherConfig } = loadTypeScript("launcher/src/launcherConfig.ts");
const manifest = readFileSync(path.join(__dirname, "..", "launcher", "config.xml"), "utf8");
const controlSource = readFileSync(path.join(__dirname, "..", "launcher", "src", "service", "control.ts"), "utf8");

test("the plain launcher has no watcher behavior but exposes Native Home control", () => {
  assert.equal(launcherConfig.PLAIN_APP, true);
  assert.match(manifest, /version="3\.5\.7"/);
  assert.doesNotMatch(manifest, /<tizen:content src="service\/index\.js"\/>/);
  assert.match(manifest, /<tizen:content src="service\/control\.js"\/>/);
  assert.match(manifest, /<tizen:service id="DclHome001\.Watcher" on-boot="true" auto-restart="true">/);
  assert.match(manifest, /<tizen:app-control>/);
  assert.match(manifest, /<tizen:src name="index\.html" reload="disable"\/>/);
  assert.match(manifest, /<tizen:operation name="http:\/\/tizen\.org\/appcontrol\/operation\/main"\/>/);
  assert.match(manifest, /prelaunch\.support" value="true"/);
  assert.match(manifest, /background-support="enable"/);

  assert.doesNotMatch(controlSource, /\/watch\b/);
  assert.doesNotMatch(controlSource, /setInterval/);
  assert.doesNotMatch(controlSource, /application\.launch/);
});
