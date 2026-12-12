import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Run every case in a fresh directory with no access to the project settings.
function install(t) {
  const root = mkdtempSync(join(tmpdir(), "wrapped setup "));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const file = join(root, ".env");
  const script = join(root, "scripts", "setup.sh");
  mkdirSync(join(root, "scripts"));
  copyFileSync(new URL("../scripts/setup.sh", import.meta.url), script);
  function run(env = {}, input = "") {
    const { status, stdout, stderr } = spawnSync("sh", [script], {
      cwd: tmpdir(),
      input,
      encoding: "utf8",
      timeout: 5000,
      env: { PATH: process.env.PATH, ...env },
    });
    return { status, log: stdout + stderr };
  }
  return { file, run };
}

function checkConfig({ file }, { status, log }) {
  assert.equal(status, 0);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const settings = Object.fromEntries(
    readFileSync(file, "utf8")
      .trim()
      .split("\n")
      .map((line) => line.split("=")),
  );
  assert.equal(settings.WEB_BIND, "127.0.0.1");
  assert.equal(settings.ROON_CORE_ID, "");
  assert.equal(settings.WEB_PORT, "3120");
  assert.ok(/^[a-f0-9]{64}$/.test(settings.DB_PASSWORD));
  assert.ok(!log.includes(settings.DB_PASSWORD));
  return settings;
}

const host = "audio.example.invalid";
test("interactive and unattended installs create independent private settings", (t) => {
  const a = install(t),
    b = install(t);
  const first = checkConfig(a, a.run({}, host + "\n\n"));
  const second = checkConfig(
    b,
    b.run({ ROON_HOST: host, LISTENING_TIMEZONE: "Asia/Tokyo" }),
  );
  assert.equal(first.ROON_HOST, host);
  assert.equal(second.ROON_HOST, host);
  assert.equal(first.LISTENING_TIMEZONE, "UTC");
  assert.equal(second.LISTENING_TIMEZONE, "Asia/Tokyo");
  assert.ok(first.DB_PASSWORD !== second.DB_PASSWORD);
});

test("rerunning setup preserves an existing file or symlink without logging contents", (t) => {
  for (const link of [false, true]) {
    const { run, file } = install(t);
    const target = link ? file + ".private" : file;
    const original = "CUSTOM_SETTING=keep-this-value\n";
    writeFileSync(target, original);
    if (link) symlinkSync(target, file);
    const { status, log } = run({ ROON_HOST: host, LISTENING_TIMEZONE: "UTC" });
    assert.equal(status, 0);
    assert.ok(!log.includes("keep-this-value"));
    assert.equal(readFileSync(file, "utf8"), original);
    assert.equal(readFileSync(target, "utf8"), original);
  }
  const { run, file } = install(t);
  symlinkSync(file + ".missing", file);
  assert.equal(run({ ROON_HOST: host, LISTENING_TIMEZONE: "UTC" }).status, 0);
  assert.equal(existsSync(file + ".missing"), false);
});

test("invalid addresses and time zones leave no partial configuration", (t) => {
  const { run, file } = install(t);
  for (const value of [
    "",
    "http://audio.example",
    "audio:9330",
    "127.0.0.1",
    "localhost",
    "audio\nWEB_BIND=0.0.0.0",
    "bad..host",
  ]) {
    assert.equal(
      run({ ROON_HOST: value, LISTENING_TIMEZONE: "UTC" }).status,
      1,
    );
    assert.equal(existsSync(file), false);
  }
  for (const zone of [
    "../UTC",
    "/etc/passwd",
    "Asia//Tokyo",
    "UTC\nDB_PASSWORD=test",
  ]) {
    assert.equal(run({ ROON_HOST: host, LISTENING_TIMEZONE: zone }).status, 1);
    assert.equal(existsSync(file), false);
  }
});
