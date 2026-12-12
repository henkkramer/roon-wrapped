import { withReader } from "./managed.mjs";
import { readLoom } from "./loom.mjs";
const result = await withReader(null, (socket) =>
  readLoom(socket, async (s) => {
    const rows = s.total ? await s.get(0, 1) : [];
    return {
      core: s.core,
      profiles: s.profileCount,
      historyCount: s.total,
      timestamp: !!rows[0]?.playedAt,
      duration: Number.isFinite(rows[0]?.secondsPlayed),
    };
  }),
);
console.log(result);
