import { useEffect, useState } from "react";

export const LEFT_PANEL_COLLAPSE_QUERY = "(max-width: 1199.98px)";
export const RIGHT_PANEL_COLLAPSE_QUERY = "(max-width: 999.98px)";

function useMediaQuery(query) {
  const [matches, setMatches] = useState(() => {
    if (
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function"
    ) {
      return false;
    }
    return window.matchMedia(query).matches;
  });

  useEffect(() => {
    if (
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function"
    ) {
      return undefined;
    }
    const mediaQuery = window.matchMedia(query);
    const update = () => setMatches(mediaQuery.matches);
    update();
    if (typeof mediaQuery.addEventListener === "function") {
      mediaQuery.addEventListener("change", update);
      return () => mediaQuery.removeEventListener("change", update);
    }
    mediaQuery.addListener(update);
    return () => mediaQuery.removeListener(update);
  }, [query]);

  return matches;
}

// Match the viewport CSS width. Native webview zoom then moves the panels
// through the same breakpoints as a window resize.
export function usePanelAutoCollapse() {
  return {
    leftAutoCollapsed: useMediaQuery(LEFT_PANEL_COLLAPSE_QUERY),
    rightAutoCollapsed: useMediaQuery(RIGHT_PANEL_COLLAPSE_QUERY),
  };
}
