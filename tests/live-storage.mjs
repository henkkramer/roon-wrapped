// Run only from album-metadata-storage.mjs, against its private tmpfs database.
// Use a loopback Roon stand-in with a real SDK connection and SSE clients.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import net from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import { renewViews } from "../server/sync.mjs";
import { WebSocketServer } from "ws";

async function stream(url, signal) {
  const res = await fetch(url, { signal });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /text\/event-stream/);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  return async (match = () => true) => {
    for (;;) {
      if (!buffer.includes("\n\n")) {
        const { done, value } = await reader.read();
        assert.ok(!done, "status stream ended unexpectedly");
        buffer += value;
        continue;
      }
      const i = buffer.indexOf("\n\n"),
        line = buffer.slice(0, i);
      buffer = buffer.slice(i + 2);
      if (line.startsWith("data: ")) {
        const event = JSON.parse(line.slice(6));
        if (match(event)) return event;
      }
    }
  };
}

function fixture() {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  const requests = [];
  let subscription;
  server.on("connection", (ws) => {
    ws.on("message", (data) => {
      const header = data.toString().split("\n\n")[0];
      const id = header.match(/Request-Id: (\d+)/)[1];
      const request = header.split("\n")[0].split("/").at(-1);
      requests.push(request);
      function send(verb, name, body) {
        const json = JSON.stringify(body);
        ws.send(
          Buffer.from(
            "MOO/1 " +
              verb +
              " " +
              name +
              "\nRequest-Id: " +
              id +
              "\nContent-Length: " +
              Buffer.byteLength(json) +
              "\nContent-Type: application/json\n\n" +
              json,
          ),
        );
      }
      const core_id = "fixture";
      if (request === "info") return send("COMPLETE", "Success", { core_id });
      if (request === "register")
        return send("CONTINUE", "Registered", {
          core_id,
          token: "fixture",
          provided_services: ["com.roonlabs.transport:2"],
        });
      assert.equal(request, "subscribe_zones");
      subscription = (state) =>
        send("CONTINUE", "Changed", {
          zones_changed: [{ zone_id: "1", state }],
        });
      send("CONTINUE", "Subscribed", {
        zones: [{ zone_id: "1", state: "stopped" }],
      });
    });
  });
  return { server, requests, change: (state) => subscription(state) };
}

// Optional one-minute Linux sample. Read cumulative CPU time only at each
// boundary. The benchmark includes connection health checks and no music.
async function measure(web, collector, container) {
  const ticks = Number(execFileSync("getconf", ["CLK_TCK"]));
  const cpuPath =
    "/sys/fs/cgroup/system.slice/docker-" + container + ".scope/cpu.stat";
  const usage = () => {
    const cpu = ({ pid }) => {
      const stat = readFileSync("/proc/" + pid + "/stat", "utf8").split(" ");
      return (Number(stat[13]) + Number(stat[14])) / ticks;
    };
    const db = existsSync(cpuPath)
      ? readFileSync(cpuPath, "utf8")
      : execFileSync(
          "docker",
          ["exec", container, "cat", "/sys/fs/cgroup/cpu.stat"],
          { encoding: "utf8" },
        );
    return [
      cpu(web),
      cpu(collector),
      Number(db.match(/usage_usec (\d+)/)[1]) / 1e6,
    ];
  };
  // Exclude the processes initialising connections and the temporary database.
  await delay(5000);
  const start = usage(),
    then = performance.now();
  await delay(60000);
  const end = usage(),
    duration = (performance.now() - then) / 1000;
  console.log(
    "Idle CPU over 60s (% of one core), web, collector, PostgreSQL",
    end.map((n, i) => ((100 * (n - start[i])) / duration).toFixed(3)),
  );
}

export async function checkLive(pool, stateDir, container) {
  await pool.query("CREATE DATABASE event_test");
  const env = {
    PATH: process.env.PATH,
    PGHOST: process.env.PGHOST,
    PGDATABASE: "event_test",
    PGUSER: "postgres",
    STATE_DIR: stateDir,
    ROON_HOST: "127.0.0.1",
    BIND: "127.0.0.1",
    NIGHTLY_DURATION_MINUTES: "0",
    METADATA_INTERVAL_MINUTES: "0",
  };
  const db = new pg.Client({
    host: env.PGHOST,
    user: env.PGUSER,
    database: env.PGDATABASE,
  });
  await db.connect();
  const bind = net.createServer().listen(0, env.BIND);
  await once(bind, "listening");
  env.PORT = String(bind.address().port);
  await new Promise((resolve) => bind.close(resolve));
  const base = "http://" + env.BIND + ":" + env.PORT;
  const { server, requests, change } = fixture();
  await once(server, "listening");
  env.ROON_PORT = String(server.address().port);
  const start = (file) =>
    spawn(process.execPath, [file], {
      env,
      stdio: ["ignore", "ignore", "inherit"],
    });
  const web = start("server/main.mjs");
  let collector;
  const ctrl = new AbortController();
  const timeout = setTimeout(
    () => ctrl.abort(),
    process.env.WRAPPED_IDLE_TEST ? 125000 : 25000,
  );
  const signal = ctrl.signal;
  const write = (key, body) =>
    db.query(
      "INSERT INTO metadata VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET body=excluded.body",
      [key, body],
    );
  try {
    for (let i = 0; ; i++) {
      try {
        if ((await fetch(base + "/api/sync", { signal })).ok) break;
      } catch {}
      assert.ok(i < 100, "web startup");
      await delay(50);
    }
    await write("syncState", { lastSyncedAt: Date.now() });
    collector = start("collector/main.mjs");
    for (let i = 0; ; i++) {
      const status = await (await fetch(base + "/api/sync", { signal })).json();
      if (status.connected) break;
      assert.ok(i < 100, "collector startup");
      await delay(50);
    }
    if (process.env.WRAPPED_IDLE_TEST) await measure(web, collector, container);
    const id = "a".repeat(32);
    const open = () => stream(base + "/api/events?id=" + id, signal);
    const a = await open(),
      b = await stream(base + "/api/events", signal);
    const initial = await a();
    assert.equal(initial.sync.connected, true);
    assert.equal(initial.revision, (await b()).revision);
    const view = async (action, seq) => {
      const res = await fetch(base + "/api/sync", {
        signal,
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Wrapped": "1" },
        body: JSON.stringify({ id, action, seq }),
      });
      assert.equal(res.status, 200);
    };
    // Pause belongs to the installation. It wakes the collector and updates
    // both the dashboard and Admin stream without opening a listening view.
    const control = async (action) => {
      const response = await fetch(base + "/api/sync", {
        signal,
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Wrapped": "1" },
        body: JSON.stringify({ action }),
      });
      assert.equal(response.status, 200);
      return (await response.json()).backgroundPaused;
    };
    for (const paused of [true, false]) {
      const action = paused ? "pauseBackground" : "continueBackground";
      assert.equal(await control(action), paused);
      const frames = await Promise.all(
        [a, b].map((next) =>
          next((event) => event.sync.backgroundPaused === paused),
        ),
      );
      for (const frame of frames) {
        assert.equal(frame.revision, initial.revision);
        for (const scan of ["genres", "artwork", "tracklists"])
          assert.equal(frame[scan].backgroundPaused, paused);
      }
      assert.equal(await control(action), paused);
      const status = await (await fetch(base + "/api/sync", { signal })).json();
      assert.equal(status.backgroundPaused, paused);
      assert.equal(
        (await db.query("SELECT key FROM metadata WHERE key='syncViews'"))
          .rowCount,
        0,
      );
    }
    await view("open", 1);
    const report = async () => {
      const res = await fetch(base + "/api/report?year=all", { signal });
      assert.equal(res.status, 200);
      return {
        revision: res.headers.get("x-wrapped-revision"),
        value: await res.json(),
      };
    };
    assert.equal((await report()).revision, initial.revision);
    if (process.env.WRAPPED_IDLE_TEST) {
      const expiry = async () =>
        Number(
          (
            await db.query(
              "SELECT body->$1::text->>'expires' AS expires FROM metadata WHERE key='syncViews'",
              [id],
            )
          ).rows[0].expires,
        );
      const old = await expiry();
      await delay(21000);
      assert.ok((await expiry()) > old);
      assert.equal((await report()).revision, initial.revision);
    }
    change("playing");
    await Promise.all(
      [a, b].map((next) => next((event) => event.sync.playing)),
    );
    const then = performance.now();
    change("paused");
    const paused = await Promise.all(
      [a, b].map((next) => next((event) => event.sync.quietSeconds > 0)),
    );
    const latency = performance.now() - then;
    assert.ok(latency < 1000);
    for (const frame of paused) {
      assert.equal(frame.revision, initial.revision);
      assert.equal(frame.sync.playing, false);
      assert.deepEqual(frame.sync.pendingTasks, ["history"]);
      assert.equal(frame.sync.activeTask, null);
      assert.equal(frame.artwork.playing, false);
      assert.equal(frame.genres.playing, false);
      assert.equal(frame.tracklists.playing, false);
    }
    await db.query("LISTEN wrapped_sync");
    const wake = once(db, "notification", { signal });
    await write("genreJob", {
      id: "test",
      mode: "unknown",
      source: "manual",
      state: "queued",
      done: 0,
      visibleAlbums: ["private"],
    });
    assert.equal((await wake)[0].channel, "wrapped_sync");
    const queued = await b((x) => x.genres.job?.state === "queued");
    assert.ok(!JSON.stringify(queued).includes("private"));
    assert.equal(queued.revision, initial.revision);
    const trackWake = once(db, "notification", { signal });
    await write("trackJob", {
      id: "track-test",
      mode: "missing",
      source: "manual",
      state: "queued",
      done: 0,
    });
    assert.equal((await trackWake)[0].channel, "wrapped_sync");
    const tracks = await b((x) => x.tracklists.job?.state === "queued");
    assert.equal(tracks.tracklists.job.mode, "missing");
    assert.equal(tracks.revision, initial.revision);
    await db.query("DELETE FROM metadata WHERE key='trackJob'");
    await db.query("INSERT INTO plays VALUES ('sample',$1)", [
      {
        id: "sample",
        trackId: "song",
        track: "Song",
        artist: "Artist",
        genre: "Jazz",
        album: "Album",
        profile: "Demo",
        source: "Loom",
        at: "2025-01-03T08:25:00Z",
        seconds: 80,
      },
    ]);
    const updated = await a((x) => x.revision !== initial.revision);
    const result = await report();
    assert.equal(result.value.allTime, 1);
    assert.equal(result.revision, updated.revision);
    const finishedAt = Date.now();
    await db.query(
      "UPDATE metadata SET body=jsonb_set(body,'{lastSyncedAt}',to_jsonb($1::bigint)) WHERE key='syncState'",
      [finishedAt],
    );
    const finished = await a((event) => event.sync.lastSyncedAt === finishedAt);
    assert.equal((await report()).value.lastSyncedAt, finishedAt);
    assert.notEqual(finished.revision, updated.revision);
    assert.ok((await renewViews(db, [id])).has(id));
    await view("close", 2);
    assert.equal((await renewViews(db, [id])).size, 0);
    // Drop just the listener in this throwaway database. A commit made in
    // the gap must be visible when the web process subscribes again.
    const lost = await db.query(
      "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=current_database() AND query='LISTEN wrapped_events'",
    );
    assert.equal(lost.rowCount, 1);
    await assert.rejects(
      a(() => false),
      /status stream ended/,
    );
    await db.query("DELETE FROM plays WHERE id='sample'");
    await delay(1500);
    const reconnected = await (await open())();
    assert.notEqual(reconnected.revision, finished.revision);
    assert.equal((await report()).value.allTime, 0);
    assert.deepEqual(requests, ["info", "register", "subscribe_zones"]);
    console.log(
      "Two SSE clients, pause in " +
        latency.toFixed(1) +
        "ms, manual wake and report revision passed",
    );
  } finally {
    clearTimeout(timeout);
    ctrl.abort();
    for (const child of [web, collector])
      if (child && child.exitCode === null) child.kill();
    for (const ws of server.clients) ws.terminate();
    server.close();
    await db.end();
  }
}
