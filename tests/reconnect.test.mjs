import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { official } from "../collector/official.mjs";

// Keep the installed SDK, including its response parser, heartbeat and cleanup.
// Only the underlying WebSocket is fake, so no Roon Server is ever contacted.
function fixture(t) {
  const sockets = [],
    states = [];
  const stateDir = mkdtempSync(join(tmpdir(), "wrapped-pairing-"));
  t.after(() => rmSync(stateDir, { recursive: true, force: true }));
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  t.mock.property(process, "env", {
    ...process.env,
    ROON_HOST: "roon.invalid",
    ROON_PORT: "9330",
  });
  class FakeSocket extends EventEmitter {
    requests = [];
    closed = false;
    constructor(url) {
      super();
      assert.equal(url, "ws://roon.invalid:9330/api");
      sockets.push(this);
    }
    send(frame) {
      const [header, body] = frame.toString().split("\n\n");
      const name = header.split("\n")[0].split(" ")[2];
      this.requests.push({ name, body: body && JSON.parse(body) });
    }
    ping() {
      this.emit("pong");
    }
    close() {
      this.closed = true;
    }
    terminate() {
      this.close();
      queueMicrotask(() => this.onclose());
    }
    reply(verb, name, body) {
      const json = JSON.stringify(body);
      this.onmessage({
        data: Buffer.from(
          "MOO/1 " +
            verb +
            " " +
            name +
            "\nRequest-Id: " +
            (this.requests.length - 1) +
            "\nContent-Length: " +
            Buffer.byteLength(json) +
            "\nContent-Type: application/json\n\n" +
            json,
        ),
      });
    }
    register() {
      this.onopen();
      this.reply("COMPLETE", "Success", { core_id: "demo" });
    }
    pair(state) {
      this.reply("CONTINUE", "Registered", {
        core_id: "demo",
        token: "fixture",
        provided_services: ["com.roonlabs.transport:2"],
      });
      if (state)
        this.reply("CONTINUE", "Subscribed", {
          zones: [{ zone_id: "1", state }],
        });
      assert.deepEqual(
        this.requests.map((r) => r.name),
        [
          "com.roonlabs.registry:1/info",
          "com.roonlabs.registry:1/register",
          "com.roonlabs.transport:2/subscribe_zones",
        ],
      );
    }
  }
  t.mock.property(globalThis, "WebSocket", FakeSocket);
  official({
    stateDir,
    status() {},
    connected(core) {
      core.services.RoonApiTransport.subscribe_zones((kind, body) => {
        if (kind === "Subscribed") states.push(body.zones[0].state);
      });
    },
    disconnected() {
      states.push("offline");
    },
  });
  assert.equal(sockets.length, 1);
  return { sockets, states, tick: (ms) => t.mock.timers.tick(ms) };
}

test("a server restart followed by refused connections recovers the saved pairing and current zones", async (t) => {
  const { sockets, states, tick } = fixture(t);
  sockets[0].register();
  sockets[0].pair("playing");
  sockets[0].onclose();
  await Promise.resolve();
  tick(5000);
  for (const [index, delay] of [
    [1, 10000],
    [2, 20000],
    [3, 40000],
    [4, 60000],
    [5, 60000],
  ]) {
    assert.equal(sockets.length, index + 1);
    // The SDK omits its own onclose callback if the socket never opened.
    sockets[index].onerror(new Error("ECONNREFUSED"));
    sockets[index].onclose();
    await Promise.resolve();
    tick(delay - 1);
    assert.equal(sockets.length, index + 1);
    tick(1);
  }
  assert.equal(sockets.length, 7);
  sockets[6].register();
  assert.equal(sockets[6].requests[1].body.token, "fixture");
  sockets[6].pair("paused");
  assert.deepEqual(states, ["playing", "offline", "paused"]);
  tick(30000);
  assert.equal(sockets.length, 7);
  assert.equal(sockets[6].closed, false);
  sockets[6].onclose();
  await Promise.resolve();
  tick(4999);
  assert.equal(sockets.length, 7);
  tick(1);
  assert.equal(sockets.length, 8);
});

for (const stage of ["stalled", "ended"])
  test("a " + stage + " zone subscription reconnects only once", async (t) => {
    const { sockets, states, tick } = fixture(t);
    sockets[0].register();
    sockets[0].pair(stage === "ended" ? "playing" : undefined);
    if (stage === "ended") sockets[0].reply("COMPLETE", "Unsubscribed", {});
    else tick(15000);
    await Promise.resolve();
    assert.ok(sockets[0].closed);
    assert.equal(states.at(-1), "offline");
    tick(10000);
    assert.equal(sockets.length, 2);
    sockets[1].register();
    sockets[1].pair("paused");
    tick(30000);
    assert.equal(sockets.length, 2);
    assert.equal(states.at(-1), "paused");
  });

test("error and close on an open socket schedule only one new connection", async (t) => {
  const { sockets, states, tick } = fixture(t);
  sockets[0].register();
  sockets[0].pair("stopped");
  sockets[0].onerror(new Error("ECONNRESET"));
  sockets[0].onclose();
  await Promise.resolve();
  tick(10000);
  assert.equal(sockets.length, 2);
  sockets[1].register();
  sockets[1].pair("paused");
  tick(30000);
  assert.equal(sockets.length, 2);
  assert.deepEqual(states, ["stopped", "offline", "paused"]);
});

for (const stage of ["socket opening", "registry info"])
  test(
    "a stalled " +
      stage +
      " times out and retries without overlapping connections",
    async (t) => {
      const { sockets, tick } = fixture(t);
      if (stage === "registry info") sockets[0].onopen();
      tick(14999);
      assert.equal(sockets[0].closed, false);
      tick(1);
      await Promise.resolve();
      assert.equal(sockets[0].closed, true);
      tick(10000);
      assert.equal(sockets.length, 2);
      sockets[1].register();
      // A user can take longer than the connection timeout to approve pairing.
      tick(30000);
      assert.equal(sockets.length, 2);
      assert.equal(sockets[1].closed, false);
      sockets[1].pair("paused");
    },
  );
