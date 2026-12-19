// Operator-only tool for a trusted Wrapped backup. Never exposed by HTTP.
import { json } from "node:stream/consumers";
import { absentPlays, lockHistory, retain } from "./archive.mjs";
import { pool } from "./db.mjs";

export function checkBackup(snapshot, current) {
  const { format, rows } = snapshot ?? {};
  if (format !== "wrapped-plays-v1" || !Array.isArray(rows) || !rows.length)
    throw Error("Incomplete backup");
  const profiles = new Map(
    current
      .filter((r) => r.source === "Loom")
      .map((r) => [r.sourceScope, r.profileId]),
  );
  const ids = new Set();
  for (const r of rows) {
    if (
      !r ||
      r.source !== "Loom" ||
      !/^[0-9a-f]{64}$/.test(r.id) ||
      ids.has(r.id) ||
      !profiles.has(r.sourceScope) ||
      !r.profileId ||
      profiles.get(r.sourceScope) !== r.profileId ||
      ![r.trackId, r.track, r.album, r.artist, r.profile, r.at].every(
        (s) => typeof s === "string" && s.length,
      ) ||
      !Number.isFinite(Date.parse(r.at)) ||
      (r.seconds !== null && !(Number.isFinite(r.seconds) && r.seconds >= 0)) ||
      r.archived ||
      r.relinked ||
      r.grouped
    )
      throw Error("Invalid play or unknown profile");
    ids.add(r.id);
  }
  return absentPlays(rows, current);
}

export async function recover(client, snapshot, expected) {
  await client.query("BEGIN");
  try {
    await lockHistory(client);
    const provider = await client.query(
      "SELECT body FROM metadata WHERE key='historyProvider'",
    );
    if (provider.rows[0]?.body !== "Loom") throw Error("Loom history required");
    const { rows } = await client.query(
      "SELECT body FROM plays UNION ALL SELECT body FROM play_archive",
    );
    const missing = checkBackup(
      snapshot,
      rows.map((r) => r.body),
    );
    const apply = expected !== undefined;
    if (
      apply &&
      (expected !== missing.length ||
        (await retain(client, missing)) !== expected)
    )
      throw Error("Unexpected recovery count");
    await client.query(apply ? "COMMIT" : "ROLLBACK");
    return {
      selected: snapshot.rows.length,
      missing: missing.length,
      inserted: apply ? missing.length : 0,
    };
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  }
}

if (import.meta.main) {
  let client;
  try {
    const args = process.argv.slice(2);
    if (
      !process.env.DATABASE_URL ||
      (args.length &&
        (args.length !== 2 ||
          args[0] !== "--apply" ||
          !/^[1-9]\d*$/.test(args[1])))
    )
      throw Error();
    const snapshot = await json(process.stdin);
    client = await pool.connect();
    console.log(
      JSON.stringify(
        await recover(
          client,
          snapshot,
          args.length ? Number(args[1]) : undefined,
        ),
      ),
    );
  } catch {
    console.error(
      "Recovery failed. Verify the input, Loom profiles, database and preview count before retrying.",
    );
    process.exitCode = 1;
  } finally {
    client?.release();
    await pool.end();
  }
}
