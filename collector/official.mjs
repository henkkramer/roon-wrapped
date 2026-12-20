import fs from "node:fs";
import path from "node:path";
import Roon from "node-roon-api";
import Browse from "node-roon-api-browse";
import Transport from "node-roon-api-transport";
import Images from "node-roon-api-image";
export const allowedRequest = (name) =>
  new Set([
    "com.roonlabs.registry:1/info",
    "com.roonlabs.registry:1/register",
    "com.roonlabs.browse:1/browse",
    "com.roonlabs.browse:1/load",
    "com.roonlabs.transport:2/subscribe_zones",
    "com.roonlabs.transport:2/unsubscribe_zones",
    "com.roonlabs.image:1/get_image",
  ]).has(name);
const invoke = (obj, key, args) =>
  new Promise((resolve, reject) =>
    obj[key](args, (err, body) =>
      err ? reject(Error(String(err))) : resolve(body),
    ),
  );
export async function inspectBrowse(service, check = () => {}) {
  const request = (key, args) => {
    check();
    return invoke(service, key, args);
  };
  const base = { hierarchy: "browse", multi_session_key: "wrapped-history" };
  const root = await request("browse", { ...base, pop_all: true });
  const page = await request("load", {
    ...base,
    level: root.list?.level,
    offset: 0,
    count: 100,
  });
  const item = page.items?.find(
    (i) =>
      /^(my |play |listening )?history$/i.test(i.title) && i.hint === "list",
  );
  if (!item)
    return { supported: false, reason: "Browse root exposes no history list" };
  await request("browse", { ...base, item_key: item.item_key });
  const history = await request("load", {
    ...base,
    offset: 0,
    count: 100,
  });
  const usable = (r) =>
    r.play_id &&
    r.profile_id &&
    r.track_id &&
    r.title &&
    Number.isFinite(Date.parse(r.played_at));
  if (!history.items?.length || !history.items.every(usable))
    return {
      supported: false,
      reason: "Browse history lacks verified per-profile event fields",
    };
  return { supported: true, history, base, usable };
}
// The SDK reports an error without its close callback if the TCP connection
// fails before opening. Always release discovery's slot or schedule one retry.
export function readOnlyConnection(connect, opts, status, subscribed) {
  let closed = false,
    deadline;
  const finish = () => {
    if (closed) return;
    closed = true;
    clearTimeout(deadline);
    opts.onclose?.();
  };
  function abort() {
    if (closed) return;
    try {
      channel.transport.close();
    } finally {
      finish();
    }
  }
  const channel = connect({
    ...opts,
    onclose: finish,
    onerror: (moo) => {
      if (closed) return;
      // SDK cleanup calls pending subscription callbacks synchronously.
      // Let that complete before closing the transport ourselves.
      queueMicrotask(abort);
      opts.onerror?.(moo);
    },
  });
  const send = channel.send_request.bind(channel);
  deadline = setTimeout(abort, 15000);
  channel.send_request = (name, ...args) => {
    if (!allowedRequest(name))
      throw Error("Read-only Roon request denied: " + name);
    if (name.endsWith("/register")) {
      // Server reached. First-time authorization can take as long as needed.
      clearTimeout(deadline);
      status(
        "Roon Server reached. Enable Roon Wrapped in Settings → Extensions.",
      );
    }
    if (name.endsWith("/subscribe_zones")) {
      clearTimeout(deadline);
      deadline = setTimeout(abort, 15000);
      const receive = args.pop();
      args.push((message, body) => {
        if (closed) return;
        if (message?.name === "Subscribed") {
          clearTimeout(deadline);
          subscribed?.();
        } else if (message?.name !== "Changed") queueMicrotask(abort);
        receive(message, body);
      });
    }
    return send(name, ...args);
  };
  return channel;
}

export function official({ stateDir, status, connected, disconnected }) {
  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const file = path.join(stateDir, "extension.json");
  let active;
  function lost(core) {
    if (!active || (core && active !== core)) return;
    active = null;
    disconnected();
  }
  const sdk = new Roon({
    extension_id: process.env.ROON_EXTENSION_ID || "org.roon-wrapped.dashboard",
    display_name: "Roon Wrapped",
    display_version: "1.0",
    publisher: "Roon Wrapped",
    email: "roon-wrapped@localhost",
    log_level: "none",
    get_persisted_state: () =>
      fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {},
    set_persisted_state: (state) => {
      fs.writeFileSync(file + ".new", JSON.stringify(state), { mode: 0o600 });
      fs.renameSync(file + ".new", file);
    },
    core_paired: (core) => {
      active = core;
      connected(core);
    },
    core_unpaired: lost,
  });
  sdk.init_services({
    required_services: [Browse, Transport, Images],
    provided_services: [],
  });
  // Wrap each connection before the socket opens, including discovery and reconnects.
  const connect = sdk.ws_connect.bind(sdk);
  // TCP success alone does not mean the zone subscription recovered.
  let retryMs = 5000;
  sdk.ws_connect = (opts) =>
    readOnlyConnection(connect, opts, status, () => {
      retryMs = 5000;
    });
  if (process.env.ROON_HOST) {
    const dial = () =>
      sdk.ws_connect({
        host: process.env.ROON_HOST,
        port: Number(process.env.ROON_PORT || 9330),
        onclose: () => {
          lost();
          setTimeout(dial, retryMs);
          retryMs = Math.min(60000, retryMs * 2);
        },
      });
    dial();
  } else sdk.start_discovery();
  return sdk;
}
