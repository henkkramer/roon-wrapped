// Match exact event IDs first. A re-index can change a Loom track key,
// so reconcile the remaining events one-to-one within the same profile.
// Never match a timestamp alone. Preserve the multiplicity of real repeats.
function moment(r) {
  if (!r.sourceScope || !r.at || !Number.isFinite(r.seconds)) return null;
  return JSON.stringify([r.sourceScope, r.at, r.seconds]);
}

export function absentPlays(earlier, current) {
  const previous = new Map(earlier.map((r) => [r.id, r]));
  const credits = new Map();
  for (const row of current) {
    if (previous.delete(row.id)) continue;
    const k = moment(row);
    if (k) credits.set(k, (credits.get(k) || 0) + 1);
  }
  const missing = [];
  for (const row of previous.values()) {
    const k = moment(row);
    const left = credits.get(k);
    if (left) credits.set(k, left - 1);
    else missing.push(row);
  }
  return missing;
}

// Serialize maintenance with profile publication. Loom fetches its pages
// before taking this transaction lock.
export async function lockHistory(client) {
  await client.query("SELECT pg_advisory_xact_lock(28476213)");
}

export async function retain(client, rows) {
  if (!rows.length) return 0;
  const { rowCount } = await client.query(
    "INSERT INTO play_archive(id,body) SELECT x->>'id',x FROM jsonb_array_elements($1::jsonb) x ON CONFLICT(id) DO NOTHING",
    [JSON.stringify(rows)],
  );
  return rowCount;
}

// Called inside the same transaction that publishes the profile. Exact
// matches between the two snapshots never need to leave PostgreSQL.
export async function preserveProfile(client, scope, delta) {
  const old = delta
    ? []
    : (
        await client.query(
          `SELECT p.body FROM plays p WHERE p.body->>'sourceScope'=$1
       AND NOT EXISTS (SELECT 1 FROM import_stage s WHERE s.scope=$1 AND s.id=p.id)
       ORDER BY p.id`,
          [scope],
        )
      ).rows;
  const saved = (
    await client.query(
      "SELECT body FROM play_archive WHERE body->>'sourceScope'=$1 ORDER BY id",
      [scope],
    )
  ).rows;
  if (!old.length && !saved.length) return;
  const incoming =
    delta ||
    (
      await client.query(
        `SELECT s.body FROM import_stage s WHERE s.scope=$1
       AND NOT EXISTS (SELECT 1 FROM plays p WHERE p.id=s.id)`,
        [scope],
      )
    ).rows.map((r) => r.body);
  const missing = absentPlays(
    [...old, ...saved].map((r) => r.body),
    incoming,
  );
  const archived = new Set(saved.map((r) => r.body.id));
  const newlyMissing = missing.filter((r) => !archived.has(r.id));
  for (const row of missing) archived.delete(row.id);
  await retain(client, newlyMissing);
  // Only release the archive copy of a play present in the new source.
  if (archived.size)
    await client.query("DELETE FROM play_archive WHERE id=ANY($1::text[])", [
      [...archived],
    ]);
}
