// Read pg_restore COPY data. No SQL from the old database is executed.
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline";

const escapes = {
  "\\": "\\",
  t: "\t",
  r: "\r",
  n: "\n",
  b: "\b",
  f: "\f",
  v: "\v",
};
export async function extract(input, ids) {
  let state = "start";
  const selected = new Map();
  for await (const line of createInterface({ input, crlfDelay: Infinity })) {
    if (line === "COPY public.plays (id, body) FROM stdin;") {
      if (state !== "start") throw Error("Multiple tables");
      state = "copy";
    } else if (state === "copy") {
      if (line === "\\.") {
        state = "end";
        continue;
      }
      const [id, body] = line.split("\t");
      if (ids && !ids.has(id)) continue;
      const row = JSON.parse(
        body.replace(/\\([\\tnrfbv])/g, (_, c) => escapes[c]),
      );
      if (id !== row.id || selected.has(id)) throw Error("Inconsistent IDs");
      selected.set(id, row);
    }
  }
  if (state !== "end" || !selected.size || (ids && selected.size !== ids.size))
    throw Error("Incomplete input");
  return { format: "wrapped-plays-v1", rows: [...selected.values()] };
}

if (import.meta.main) {
  try {
    const args = process.argv.slice(2);
    if (
      process.stdout.isTTY ||
      (args.length && (args.length !== 2 || args[0] !== "--ids"))
    )
      throw Error();
    const ids = args.length
      ? new Set((await readFile(args[1], "utf8")).trim().split(/\s+/))
      : null;
    process.stdout.write(JSON.stringify(await extract(process.stdin, ids)));
  } catch {
    console.error(
      "Could not export. Check the plays dump, optional --ids file and output pipe.",
    );
    process.exitCode = 1;
  }
}
