import { ArrowCounterClockwise, MagnifyingGlass } from "@phosphor-icons/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { resetUiZoom, subscribeUiZoom } from "./uiZoom.js";

export const UI_ZOOM_TOAST_MS = 1100;
const UI_ZOOM_TOAST_FADE_MS = 180;

export default function UiZoomToast() {
  const [toast, setToast] = useState(null);
  const holdTimerRef = useRef(null);
  const fadeTimerRef = useRef(null);
  const hoveredRef = useRef(false);
  const activeRef = useRef(false);

  const clearDismissTimers = useCallback(() => {
    clearTimeout(holdTimerRef.current);
    clearTimeout(fadeTimerRef.current);
    holdTimerRef.current = null;
    fadeTimerRef.current = null;
  }, []);

  const scheduleDismiss = useCallback(() => {
    clearDismissTimers();
    if (!activeRef.current || hoveredRef.current) return;

    holdTimerRef.current = setTimeout(() => {
      holdTimerRef.current = null;
      if (hoveredRef.current) return;
      setToast((current) => (current ? { ...current, closing: true } : current));
      fadeTimerRef.current = setTimeout(() => {
        fadeTimerRef.current = null;
        activeRef.current = false;
        setToast(null);
      }, UI_ZOOM_TOAST_FADE_MS);
    }, UI_ZOOM_TOAST_MS - UI_ZOOM_TOAST_FADE_MS);
  }, [clearDismissTimers]);

  useEffect(() => {
    const unsubscribe = subscribeUiZoom((detail) => {
      activeRef.current = true;
      setToast({ ...detail, closing: false });
      scheduleDismiss();
    });
    return () => {
      unsubscribe();
      clearDismissTimers();
    };
  }, [clearDismissTimers, scheduleDismiss]);

  const pauseDismiss = () => {
    hoveredRef.current = true;
    clearDismissTimers();
    setToast((current) =>
      current && current.closing ? { ...current, closing: false } : current,
    );
  };

  const resumeDismiss = () => {
    hoveredRef.current = false;
    scheduleDismiss();
  };

  const capLabel = toast?.atMax ? "Maximum" : toast?.atMin ? "Minimum" : "";
  const announcement = toast
    ? `Zoom ${toast.percent} percent${capLabel ? `, ${capLabel.toLowerCase()}` : ""}`
    : "";

  return (
    <>
      <div
        data-testid="ui-zoom-announcer"
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {announcement}
      </div>
      {toast && (
        <div
          data-testid="ui-zoom-toast"
          data-closing={toast.closing ? "true" : undefined}
          onPointerEnter={pauseDismiss}
          onPointerLeave={resumeDismiss}
          className="lex-zoom-toast lex-no-print fixed bottom-6 left-1/2 z-[70] flex items-center gap-1.5 rounded-full border border-hairline bg-white py-1 pl-4 pr-1.5 text-ink shadow-[0_12px_32px_-12px_rgba(17,17,17,0.28),0_2px_8px_rgba(17,17,17,0.06)]"
        >
          <span className="flex items-center gap-1.5" aria-hidden="true">
            <MagnifyingGlass
              size={14}
              weight="bold"
              className="shrink-0 text-muted"
            />
            <span className="font-mono text-[13px] font-medium leading-none tabular-nums">
              {toast.percent}%
            </span>
          </span>
          {capLabel && (
            <span
              className="ml-0.5 rounded-full bg-hairline px-2 py-1 font-sans text-[10px] font-medium leading-none text-ink"
              aria-hidden="true"
            >
              {capLabel}
            </span>
          )}
          <span className="mx-0.5 h-4 w-px bg-hairline" aria-hidden="true" />
          <button
            type="button"
            onClick={() => resetUiZoom()}
            aria-label="Reset zoom to 100%"
            className="inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 font-sans text-[11px] font-medium text-muted transition-colors hover:bg-canvas hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-current active:scale-[0.98]"
          >
            <ArrowCounterClockwise size={12} weight="bold" aria-hidden="true" />
            Reset
          </button>
        </div>
      )}
    </>
  );
}
