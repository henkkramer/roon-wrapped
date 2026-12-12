import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { readLoom } from "./loom.mjs";
import { putMeta } from "../server/db.mjs";
import { importSocket } from "./import.mjs";
// Give each reader a private Loom configuration and profile before it connects.
// The only IPC requests are hello, fetchRows and openAlbum on this reader.
export async function withReader(profile, fn) {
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
      try {
        ready = (await fs.stat(socket)).isSocket();
      } catch {}
      if (ready) break;
      const error = await Promise.race([ended, delay(100, null)]);
      if (error) throw Error("Loom reader: " + error);
    }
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
export async function managedHistory(expectedCore) {
  const scope = await withReader(null, (p) =>
    readLoom(p, async (s) => ({
      core: s.core,
      profiles: s.profiles,
      artBase: s.artBase,
    })),
  );
  if (expectedCore && scope.core !== expectedCore)
    throw Error(
      "Loom and the paired extension selected different Roon Servers",
    );
  if (scope.artBase)
    await putMeta("artPort", Number(new URL(scope.artBase).port) || 80);
  const results = [];
  for (const profile of scope.profiles) {
    try {
      results.push(
        await withReader(profile.id, (socket) =>
          importSocket(socket, { core: scope.core, profileId: profile.id }),
        ),
      );
    } catch (e) {
      results.push(profile.name + " history pending: " + e.message);
    }
  }
  return results.join(" · ");
}
