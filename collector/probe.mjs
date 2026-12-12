import { official, inspectBrowse } from "./official.mjs";
let registered = false;
official({
  stateDir: process.env.STATE_DIR || ".state",
  status: (m) => {
    registered = true;
    console.log(m);
  },
  disconnected: () => {},
  connected: async (core) => {
    console.log("Authorized Core:", core.display_name);
    try {
      const verdict = await inspectBrowse(core.services.RoonApiBrowse);
      console.log(verdict.reason || "Structured history available");
      process.exit(0);
    } catch (e) {
      console.error(e.message);
      process.exit(1);
    }
  },
});
setTimeout(
  () => {
    console.error(
      registered
        ? "Waiting for owner authorization in Roon."
        : "Roon Server connection not established.",
    );
    process.exit(2);
  },
  Number(process.env.PROBE_TIMEOUT || 90) * 1000,
);
