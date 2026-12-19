import { useCallback, useEffect, useRef, useState } from "react";

type State<T> = {
  url: string;
  value: T;
  busy: boolean;
  version: number;
  error: string;
};
function useHousehold<T, Input>(kind: string, scope: string, initial: T) {
  const url =
    "/api/household?" +
    new URLSearchParams({
      kind,
      scope,
      ...(kind === "ballot" ? { catalog: "1" } : {}),
    });
  const empty = { url, value: initial, busy: true, version: -1, error: "" };
  const [current, setCurrent] = useState<State<T>>(empty);
  const state = current.url === url ? current : empty;
  const sequence = useRef(0);
  const submit = useCallback(
    async (input?: Input, version?: number) => {
      const n = ++sequence.current;
      setCurrent((prev) => ({ ...prev, busy: true, error: "" }));
      try {
        let response = await fetch(url, {
          ...(input === undefined
            ? {}
            : {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  "X-Wrapped": "household",
                },
                body: JSON.stringify({ value: input, version }),
              }),
          signal: AbortSignal.timeout(15000),
          redirect: "error",
          cache: "no-store",
        });
        // A stale scrapbook edit must be compared with the latest note
        // before any further save. Keep the editor's draft in the component.
        const stale = kind === "scrapbook" && response.status === 409;
        if (stale)
          response = await fetch(url, {
            signal: AbortSignal.timeout(15000),
            redirect: "error",
            cache: "no-store",
          });
        const result = await response.json();
        if (n !== sequence.current) return false;
        if (!response.ok) {
          setCurrent((prev) => ({
            ...prev,
            url,
            busy: false,
            error: result.error || "Could not save your changes.",
          }));
          return false;
        }
        setCurrent((prev) => ({
          url,
          value: result.value ?? prev.value,
          version: result.version,
          busy: false,
          error: stale
            ? "Someone else saved a change. Check the latest memories before trying again."
            : "",
        }));
        return !stale;
      } catch {
        if (n === sequence.current)
          setCurrent((prev) => ({
            ...prev,
            url,
            busy: false,
            error: "Cannot reach Wrapped. Check the connection and reload.",
          }));
        return false;
      }
    },
    [url, kind],
  );
  const reload = useCallback(() => submit(), [submit]);
  useEffect(() => {
    setCurrent(empty);
    void reload();
    return () => {
      sequence.current++;
    };
  }, [reload]);
  const save = (value: Input) =>
    state.busy || state.version < 0
      ? Promise.resolve(false)
      : submit(value, state.version);
  return {
    value: state.value,
    save,
    busy: state.busy,
    error: state.error,
    reload,
  };
}

export function useJournal<T>(
  kind: "challenge" | "scrapbook",
  scope: string,
  initial: T,
) {
  return useHousehold<T, T>(kind, scope, initial);
}

type Ballot = {
  voted: string[];
  participants: string[];
  catalog?: {
    trackId: string;
    label: string;
    detail: string;
    album: string;
    count: number;
  }[];
  results:
    | null
    | { trackId: string; points: number; topVotes: string[]; rank?: number }[];
};
export function useBallot(year: string) {
  return useHousehold<
    Ballot,
    { profile: string; participants: string[]; tracks: string[] }
  >("ballot", year, { voted: [], participants: [], results: null });
}
