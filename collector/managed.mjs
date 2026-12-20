import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { readLoom } from "./loom.mjs";
import { putMeta } from "../server/db.mjs";
import { checkSync, importSource } from "./import.mjs";
// Give each reader a private Loom configuration and profile before it connects.
// The only IPC requests are hello, fetchRows and openAlbum on this reader.
export async function withReader(profile, fn, { shouldYield } = {}) {
  checkSync(shouldYield);
  if (profile && !/^[a-f0-9]+$/i.test(profile))
    throw Error("Invalid Loom profile identifier");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "wrapped-history-"));
  const socket = path.join(dir, "reader.sock");
  let child, ended;
  try {
    await fs.mkdir(path.join(dir, "config/noa.codes"), { recursive: true });
    await fs.writeFile(
      path.join(dir, "config/noa.codes/Loom.conf"),
      "[extensions]\nautoApprove=false\n[core]\n" +
        (profile ? "profile=" + profile + "\n" : ""),
    );
    checkSync(shouldYield);
    child = spawn(
      process.env.LOOM_BIN || "loomd",
      ["--dry-run", "--socket", socket],
      {
        stdio: "ignore",
        env: {
          // Keep the collector's database URL and other settings out of Loom.
          HOME: dir,
          PATH: process.env.PATH || "/usr/bin:/bin",
          LANG: "C.UTF-8",
          TZ: "UTC",
          LOOM_CORE_HOST: process.env.ROON_HOST || "",
          LOOM_DRY_RUN: "1",
          LOOM_NO_PUBLIC: "1",
          XDG_CONFIG_HOME: dir + "/config",
          XDG_STATE_HOME: dir + "/state",
          XDG_CACHE_HOME: dir + "/cache",
          XDG_DATA_HOME: dir + "/data",
          XDG_RUNTIME_DIR: dir,
          ...(process.env.LOOM_LIB_DIR
            ? { LD_LIBRARY_PATH: process.env.LOOM_LIB_DIR }
            : {}),
        },
      },
    );
    ended = new Promise((resolve) => {
      child.once("error", (e) => resolve(e.message));
      child.once("exit", (code) => resolve("exit " + code));
    });
    let ready = false;
    for (let i = 0; i < 80; i++) {
      checkSync(shouldYield);
      try {
        ready = (await fs.stat(socket)).isSocket();
      } catch {}
      if (ready) break;
      const error = await Promise.race([ended, delay(100, null)]);
      if (error) throw Error("Loom reader: " + error);
    }
    checkSync(shouldYield);
    if (!ready) throw Error("Loom reader did not open its socket");
    return await fn(socket);
  } finally {
    if (child?.pid && child.exitCode === null) {
      child.kill();
      await Promise.race([ended, delay(1500)]);
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGKILL");
        await ended;
      }
    }
    await fs.rm(dir, { recursive: true, force: true });
  }
}

function openProfile(profile, consume, options) {
  return withReader(profile, (p) => readLoom(p, consume), options);
}

async function pace(ms, shouldYield) {
  for (let remaining = ms; remaining > 0; remaining -= 1000) {
    checkSync(shouldYield);
    await delay(Math.min(remaining, 1000));
  }
}

// Several brief visits should still give every profile a turn. A hint only
// changes which profile we open first. Each pass rediscovers the household
// and must finish all of its profiles to be considered complete.
let resume;
export async function managedHistory(
  expectedCore,
  {
    open = openProfile,
    sync = importSource,
    pause = pace,
    refreshMains,
    full = false,
    shouldYield = () => false,
  } = {},
) {
  checkSync(shouldYield);
  const options = { full, shouldYield };
  const initial =
    expectedCore && resume?.core === expectedCore && resume.full === full
      ? resume.id
      : null;
  resume = undefined;
  const results = new Map();
  async function attempt(profile, work) {
    try {
      results.set(profile.id, await work());
      return true;
    } catch (e) {
      if (e.code === "SYNC_PAUSED") {
        if (expectedCore) resume = { core: expectedCore, id: profile.id, full };
        throw e;
      }
      results.set(profile.id, profile.name + " history pending: " + e.message);
    }
  }
  // Discovery already opens one fully scoped history. Import it before that
  // reader closes rather than reopening the same profile a second time.
  const scope = await open(
    initial,
    async (s) => {
      checkSync(shouldYield);
      if (expectedCore && s.core !== expectedCore)
        throw Error(
          "Loom and the paired extension selected different Roon Servers",
        );
      if (initial && s.profileId !== initial)
        throw Error("Loom returned a different reader scope");
      if (s.artBase)
        await putMeta("artPort", Number(new URL(s.artBase).port) || 80);
      const current = s.profiles.find((p) => p.id === s.profileId);
      if (!current) throw Error("Loom did not identify its active profile");
      const imported = await attempt(current, () => {
        checkSync(shouldYield);
        return sync(s, { core: s.core, profileId: current.id }, options);
      });
      if (full && refreshMains && !shouldYield() && imported) {
        try {
          await refreshMains(s, shouldYield);
        } catch (error) {
          if (error.code === "SYNC_PAUSED") throw error;
          console.warn(
            "Main edition tracklists pending. Keeping cached tracks.",
          );
        }
      }
      return { core: s.core, profiles: s.profiles };
    },
    options,
  );
  const start = initial
    ? scope.profiles.findIndex((p) => p.id === initial) + 1
    : 0;
  for (const profile of [
    ...scope.profiles.slice(start),
    ...scope.profiles.slice(0, start),
  ]) {
    if (results.has(profile.id)) continue;
    await attempt(profile, async () => {
      // Roon keeps doing work for several seconds after a reader disconnects.
      // Wait with no reader open so the next connection doesn't amplify it.
      checkSync(shouldYield);
      await pause(15_000, shouldYield);
      checkSync(shouldYield);
      return open(
        profile.id,
        (s) => {
          checkSync(shouldYield);
          return sync(s, { core: scope.core, profileId: profile.id }, options);
        },
        options,
      );
    });
  }
  checkSync(shouldYield);
  return scope.profiles.map((p) => results.get(p.id)).join(" · ");
}
