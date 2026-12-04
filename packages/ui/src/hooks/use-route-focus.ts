import { useEffect, useRef } from "react";

/**
 * Moves focus to the page's main heading (`#main h1`) when `routeKey` changes, so keyboard and
 * screen-reader users land on the new page (MASTER §8). The first render is left alone.
 */
export function useRouteFocus(routeKey: string): void {
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const frame = requestAnimationFrame(() => {
      const heading = document.querySelector<HTMLElement>("#main h1");
      if (!heading) return;
      if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
      heading.focus({ preventScroll: false });
    });
    return () => cancelAnimationFrame(frame);
  }, [routeKey]);
}
