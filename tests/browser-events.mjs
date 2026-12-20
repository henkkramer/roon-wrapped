// Feed collector snapshots to a demo page without ever contacting Roon.
// A fresh connection always receives the latest complete state.
export function stubEvents(page, initial) {
  return page.addInitScript((snapshot) => {
    window.snapshot = snapshot;
    window.EventSource = class {
      constructor(url) {
        this.url = url;
        if (window.stream) throw Error("Multiple live streams");
        window.stream = this;
        queueMicrotask(() => {
          if (window.stream !== this) return;
          this.onopen();
          this.onmessage({ data: JSON.stringify(window.snapshot) });
        });
      }
      close() {
        if (window.stream === this) window.stream = null;
      }
    };
  }, initial);
}

export function pushEvent(page, snapshot) {
  return page.evaluate((snapshot) => {
    window.snapshot = snapshot;
    window.stream?.onmessage({ data: JSON.stringify(snapshot) });
  }, snapshot);
}
