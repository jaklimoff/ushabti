"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ViewerImage } from "@/lib/viewer-images";
import styles from "./ImageViewer.module.css";

/** How far a press may wander before it is a pan and not a click. */
const PAN_PX = 4;

const FOCUSABLE = "a[href], button:not([disabled]), [tabindex]:not([tabindex='-1'])";

/* Tab and Shift + Tab go round the viewer's own controls and never leave it. */
function trap(e: KeyboardEvent, root: HTMLElement) {
  const all = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)];
  if (all.length === 0) return;
  const first = all[0];
  const last = all[all.length - 1];
  const now = document.activeElement;
  if (e.shiftKey && (now === first || now === root)) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && (now === last || !root.contains(now))) {
    e.preventDefault();
    first.focus();
  }
}

/**
 * A task's images over the whole page, one at a time. It is a lazy chunk of
 * its own, so the board's first load carries none of it. It writes no
 * history: Back still closes the panel, and the viewer with it. The page
 * under it is the task panel, so every key is answered here first and none
 * reaches the panel: Escape closes this and never the panel.
 */
export default function ImageViewer({
  images,
  start,
  onClose,
}: {
  images: readonly ViewerImage[];
  start: number;
  onClose: () => void;
}) {
  const [at, setAt] = useState(start);
  const [zoomed, setZoomed] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  /* The point of the image a zoom was asked at, as a share of its width and
     height, so 100% opens on what was clicked. */
  const aim = useRef<{ x: number; y: number } | null>(null);
  const pan = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(
    null,
  );
  /* A press that ended a pan is not a click on the image or the scrim. */
  const panned = useRef(false);

  const image = images[Math.min(at, images.length - 1)];
  const many = images.length > 1;

  const step = (by: number) => {
    if (!many) return;
    setAt((was) => (was + by + images.length) % images.length);
    setZoomed(false);
  };

  const latest = useRef({ step, onClose, setZoomed });
  latest.current = { step, onClose, setZoomed };

  useEffect(() => {
    root.current?.focus();
    function onKey(e: KeyboardEvent) {
      const { step, onClose, setZoomed } = latest.current;
      /* The panel and the board listen on the window too. Caught on the way
         down, no key reaches them while the viewer is open; a link and a
         button still answer Enter, which is no listener's. */
      e.stopPropagation();
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        step(-1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        step(1);
      } else if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        aim.current = null;
        setZoomed(true);
      } else if (e.key === "-") {
        e.preventDefault();
        setZoomed(false);
      } else if (e.key === "Tab") {
        if (root.current) trap(e, root.current);
      }
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  /* 100% opens on the point that was clicked, or on the middle. */
  useLayoutEffect(() => {
    const box = stage.current;
    if (!box) return;
    if (!zoomed) {
      box.scrollLeft = 0;
      box.scrollTop = 0;
      return;
    }
    const { x, y } = aim.current ?? { x: 0.5, y: 0.5 };
    aim.current = null;
    box.scrollLeft = x * box.scrollWidth - box.clientWidth / 2;
    box.scrollTop = y * box.scrollHeight - box.clientHeight / 2;
  }, [zoomed, at]);

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    panned.current = false;
    if (e.button !== 0 || !zoomed) return;
    const box = e.currentTarget;
    pan.current = {
      x: e.clientX,
      y: e.clientY,
      left: box.scrollLeft,
      top: box.scrollTop,
      moved: false,
    };
  }
  function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const p = pan.current;
    if (!p) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    if (!p.moved && Math.hypot(dx, dy) < PAN_PX) return;
    if (!p.moved) e.currentTarget.setPointerCapture(e.pointerId);
    p.moved = true;
    e.currentTarget.scrollLeft = p.left - dx;
    e.currentTarget.scrollTop = p.top - dy;
  }
  function onPointerUp() {
    panned.current = pan.current?.moved ?? false;
    pan.current = null;
  }

  function onImageClick(e: React.MouseEvent<HTMLImageElement>) {
    e.stopPropagation();
    if (panned.current) return;
    const r = e.currentTarget.getBoundingClientRect();
    aim.current = zoomed
      ? null
      : { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
    setZoomed((z) => !z);
  }

  /* A click on the dark around the image closes, as a click outside a menu does. */
  function onScrimClick(e: React.MouseEvent) {
    if (panned.current) return;
    if (e.target === e.currentTarget) onClose();
  }

  return createPortal(
    <div
      ref={root}
      className={styles.viewer}
      role="dialog"
      aria-modal="true"
      aria-label={image.name}
      tabIndex={-1}
      data-testid="image-viewer"
      /* The board's press outside a drawer closes it; this is not outside. */
      data-drawer-panel
    >
      <div className={styles.head} onClick={onScrimClick}>
        {many && (
          <span className={styles.count} data-testid="image-viewer-count">
            {at + 1} of {images.length}
          </span>
        )}
        <span className={styles.name} title={image.name}>
          {image.name}
        </span>
        <a
          className={styles.original}
          href={image.url}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="image-viewer-original"
        >
          Open original
        </a>
        <button
          className={styles.close}
          aria-label="Close"
          title="Close (Esc)"
          data-testid="image-viewer-close"
          onClick={onClose}
        >
          ✕
        </button>
      </div>
      <div
        ref={stage}
        className={`${styles.stage} ${zoomed ? styles.zoomed : ""}`}
        data-testid="image-viewer-stage"
        data-zoomed={zoomed ? "true" : "false"}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onClick={onScrimClick}
      >
        {/* The route redirects to a signed URL Next's loader cannot fetch. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          key={image.id}
          className={styles.image}
          src={image.url}
          alt={image.name}
          draggable={false}
          data-testid="image-viewer-image"
          onClick={onImageClick}
        />
      </div>
      {many && (
        <>
          <button
            className={`${styles.arrow} ${styles.prev}`}
            aria-label="Previous image"
            title="Previous (←)"
            data-testid="image-viewer-prev"
            onClick={() => step(-1)}
          >
            ‹
          </button>
          <button
            className={`${styles.arrow} ${styles.next}`}
            aria-label="Next image"
            title="Next (→)"
            data-testid="image-viewer-next"
            onClick={() => step(1)}
          >
            ›
          </button>
        </>
      )}
    </div>,
    document.body,
  );
}
