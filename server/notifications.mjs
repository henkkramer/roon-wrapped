// Notify after commit, even for imports and restores outside the web process.
// One message per statement (deduplicated per transaction by PostgreSQL), never
// one per play. No history, credentials or album identifiers on the channel.
const sources = {
  plays: "report",
  play_archive: "report",
  wrapped_corrections: "correction",
  household: "household",
  segments: "evidence",
  album_info: "batch",
  album_tracklists: "batch",
  album_artwork: "batch",
  art: "batch",
  art_misses: "batch",
};

export const notificationSchema = `
  CREATE OR REPLACE FUNCTION wrapped_changed() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    PERFORM pg_notify('wrapped_events', TG_ARGV[0]);
    RETURN NULL;
  END $$;
  ${Object.entries(sources)
    .map(
      ([table, topic]) => `
    CREATE OR REPLACE TRIGGER wrapped_notify
      AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON ${table}
      FOR EACH STATEMENT EXECUTE FUNCTION wrapped_changed('${topic}');
  `,
    )
    .join("")}

  CREATE OR REPLACE FUNCTION wrapped_metadata_changed() RETURNS trigger LANGUAGE plpgsql AS $$
  DECLARE
    k text := COALESCE(NEW.key, OLD.key);
    topic text;
  BEGIN
    IF k = 'syncState' THEN
      -- A collector heartbeat extends the expiry timer in memory. Only
      -- meaningful transitions need a new status snapshot for browsers.
      IF NEW.body->'lastSyncedAt' IS DISTINCT FROM OLD.body->'lastSyncedAt' THEN
        topic := 'synced:' || COALESCE(NEW.body->>'lastSyncedAt','');
      ELSIF TG_OP = 'UPDATE' AND NEW.body - 'seenAt' - 'lastPlay' - 'quietAfter'
                          = OLD.body - 'seenAt' - 'lastPlay' - 'quietAfter'
          AND (NEW.body->>'playing' = 'true' OR
               NEW.body->'quietAfter' IS NOT DISTINCT FROM OLD.body->'quietAfter')
          AND NEW.body->>'seenAt' ~ '^[0-9]{1,16}$' THEN
        topic := 'seen:' || (NEW.body->>'seenAt');
      ELSE
        topic := 'status';
      END IF;
    ELSIF k = 'backgroundPaused' THEN
      PERFORM pg_notify('wrapped_sync', '');
      topic := 'status';
    ELSIF k IN ('genreJob','artJob','trackJob') THEN
      IF TG_OP = 'DELETE' OR NEW.body->>'state' IN ('queued','complete','error') THEN
        PERFORM pg_notify('wrapped_sync', '');
        topic := 'status';
      ELSIF NEW.body->>'state' IS DISTINCT FROM OLD.body->>'state' THEN
        topic := 'status';
      ELSE
        topic := 'progress';
      END IF;
    ELSIF k = 'coverage' THEN
      topic := 'evidence';
    ELSIF k IN ('historyProvider','libraryIndex','loom','official') THEN
      IF NEW.body IS NOT DISTINCT FROM OLD.body THEN RETURN NULL; END IF;
      topic := CASE WHEN k = 'historyProvider' THEN 'provider'
                    WHEN k = 'libraryIndex' THEN 'batch' ELSE 'details' END;
    ELSE
      RETURN NULL;
    END IF;
    PERFORM pg_notify('wrapped_events', topic);
    RETURN NULL;
  END $$;
  CREATE OR REPLACE TRIGGER wrapped_meta_notify
    AFTER INSERT OR UPDATE OR DELETE ON metadata
    FOR EACH ROW EXECUTE FUNCTION wrapped_metadata_changed();
`;

// One dedicated connection per web service. A gap in LISTEN loses any
// notifications that arrived during it, so resnapshot on every reconnect.
export function listen(db, changed, availability) {
  let stopped = false,
    client,
    timer,
    retry = 1000;
  async function connect() {
    let c;
    function lost() {
      if (c !== client || stopped) return;
      client = undefined;
      c?.release(true);
      availability(false);
      timer = setTimeout(connect, retry);
      retry = Math.min(30000, retry * 2);
    }
    try {
      c = await db.connect();
      if (stopped) return c.release();
      client = c;
      c.once("error", lost);
      c.once("end", lost);
      c.on("notification", ({ channel, payload }) => {
        if (client === c && channel === "wrapped_events") changed(payload);
      });
      await c.query("LISTEN wrapped_events");
      if (client !== c) return;
      retry = 1000;
      availability(true);
    } catch {
      lost();
    }
  }
  void connect();
  return () => {
    stopped = true;
    clearTimeout(timer);
    client?.release(true);
    client = undefined;
  };
}
