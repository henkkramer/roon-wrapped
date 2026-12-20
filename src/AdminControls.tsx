import { useState, type CSSProperties } from "react";

const matchSizes = [10, 25, 50, 100];
const sizeKey = "wrapped.admin.matchPageSize";

export function useMatchPageSize() {
  const [size, setSize] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(sizeKey));
      if (matchSizes.includes(saved)) return saved;
    } catch {
      // Storage can be disabled in private browsing.
    }
    return 10;
  });
  function change(size: number) {
    setSize(size);
    try {
      localStorage.setItem(sizeKey, String(size));
    } catch {
      // The current list still works without browser storage.
    }
  }
  return [size, change] as const;
}

export function MatchPageSize({
  size,
  change,
}: {
  size: number;
  change: (size: number) => void;
}) {
  return (
    <label className="wa-label wa-page-size">
      Rows per page
      <select value={size} onChange={(e) => change(Number(e.target.value))}>
        {matchSizes.map((value) => (
          <option key={value} value={value}>
            {value}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Pages({
  page,
  pages,
  go,
}: {
  page: number;
  pages: number;
  go: (page: number) => void;
}) {
  if (pages < 2) return null;
  return (
    <div className="wa-pages">
      <button
        className="wa-btn"
        disabled={page <= 1}
        onClick={() => go(page - 1)}
      >
        ← Previous
      </button>
      <span>
        {page} / {pages}
      </span>
      <button
        className="wa-btn"
        disabled={page >= pages}
        onClick={() => go(page + 1)}
      >
        Next →
      </button>
    </div>
  );
}

export function Cover({
  item,
}: {
  item: { album: string; image?: string | null };
}) {
  const hue = Array.from(item.album || "Unknown album").reduce(
    (n, c) => (n * 31 + c.charCodeAt(0)) >>> 0,
    0,
  );
  return (
    <span
      aria-hidden="true"
      className={"sleeve sleeve" + (hue % 6)}
      style={{ "--h": hue % 360 } as CSSProperties}
    >
      {item.image && (
        <img
          key={item.image}
          alt=""
          loading="lazy"
          src={"/api/art/" + encodeURIComponent(item.image)}
          onError={(e) => (e.currentTarget.hidden = true)}
        />
      )}
    </span>
  );
}

export const fold = (s: string) =>
  s.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").trim();
export const title = (a: { album: string; release?: number | null }) =>
  a.album + (a.release ? " · " + a.release : "");
