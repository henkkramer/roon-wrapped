// Keep the selected view visible on narrow screens, including after fonts load.
// Scrolling only the strip avoids moving the page or an open evidence dialog.
export function revealSelection(strip: HTMLElement | null) {
  const active = strip?.querySelector<HTMLElement>('[aria-pressed="true"]');
  if (!strip || !active) return;
  const center = () => {
    if (strip.scrollWidth <= strip.clientWidth) return;
    strip.scrollLeft +=
      active.getBoundingClientRect().left -
      strip.getBoundingClientRect().left -
      (strip.clientWidth - active.offsetWidth) / 2;
  };
  center();
  const observer = new ResizeObserver(center);
  observer.observe(strip);
  observer.observe(active);
  return () => observer.disconnect();
}
