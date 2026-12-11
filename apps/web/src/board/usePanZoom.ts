import { useCallback, useEffect, useRef } from 'react';
import type { Bounds } from './geometry';

export interface Camera {
  x: number;
  y: number;
  k: number;
}

export interface PanZoomApi {
  fit(animate?: boolean): void;
  zoomBy(f: number): void;
  /** Board units → client (viewport) pixels. */
  toClient(bx: number, by: number): { x: number; y: number };
}

/**
 * Pan (drag), pinch-zoom (two pointers), wheel/trackpad zoom and fit, written
 * straight to the camera <g>'s transform attribute so React never re-renders
 * during a gesture.
 */
export function usePanZoom(
  viewportRef: React.RefObject<HTMLDivElement | null>,
  camRef: React.RefObject<SVGGElement | null>,
  bounds: Bounds,
  insets: { top: number; bottom: number } = { top: 0, bottom: 0 },
): PanZoomApi {
  const cam = useRef<Camera>({ x: 0, y: 0, k: 40 });
  const fitK = useRef(40);
  const fitted = useRef(true);
  const anim = useRef<number | null>(null);
  const boundsRef = useRef(bounds);
  boundsRef.current = bounds;
  const insetsRef = useRef(insets);
  insetsRef.current = insets;

  const apply = useCallback(() => {
    const g = camRef.current;
    if (!g) return;
    const { x, y, k } = cam.current;
    g.setAttribute('transform', `translate(${x.toFixed(2)} ${y.toFixed(2)}) scale(${k.toFixed(4)})`);
  }, [camRef]);

  const fitCamera = useCallback((): Camera | null => {
    const vp = viewportRef.current;
    if (!vp) return null;
    const w = vp.clientWidth;
    const h = vp.clientHeight - insetsRef.current.top - insetsRef.current.bottom;
    if (w < 10 || h < 10) return null;
    const b = boundsRef.current;
    const bw = b.maxX - b.minX;
    const bh = b.maxY - b.minY;
    const pad = Math.min(w, h) < 500 ? 6 : 24;
    const k = Math.min((w - pad * 2) / bw, (h - pad * 2) / bh);
    fitK.current = k;
    return {
      k,
      x: w / 2 - ((b.minX + b.maxX) / 2) * k,
      y: insetsRef.current.top + h / 2 - ((b.minY + b.maxY) / 2) * k,
    };
  }, [viewportRef]);

  const clamp = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const c = cam.current;
    const minK = fitK.current * 0.7;
    const maxK = Math.max(fitK.current * 4, 120);
    c.k = Math.min(maxK, Math.max(minK, c.k));
    // keep some of the board on screen
    const b = boundsRef.current;
    const w = vp.clientWidth;
    const h = vp.clientHeight;
    const margin = 80;
    const left = b.minX * c.k + c.x;
    const right = b.maxX * c.k + c.x;
    const top = b.minY * c.k + c.y;
    const bottom = b.maxY * c.k + c.y;
    if (right < margin) c.x += margin - right;
    if (left > w - margin) c.x -= left - (w - margin);
    if (bottom < margin) c.y += margin - bottom;
    if (top > h - margin) c.y -= top - (h - margin);
  }, [viewportRef]);

  const tweenTo = useCallback(
    (target: Camera, ms = 260) => {
      if (anim.current) cancelAnimationFrame(anim.current);
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const from = { ...cam.current };
      if (reduce || ms <= 0) {
        cam.current = target;
        apply();
        return;
      }
      const t0 = performance.now();
      const step = (now: number) => {
        const t = Math.min(1, (now - t0) / ms);
        const e = 1 - Math.pow(1 - t, 3);
        cam.current = { x: from.x + (target.x - from.x) * e, y: from.y + (target.y - from.y) * e, k: from.k + (target.k - from.k) * e };
        apply();
        if (t < 1) anim.current = requestAnimationFrame(step);
        else anim.current = null;
      };
      anim.current = requestAnimationFrame(step);
    },
    [apply],
  );

  const fit = useCallback(
    (animate = false) => {
      const c = fitCamera();
      if (!c) return;
      fitted.current = true;
      if (animate) tweenTo(c);
      else {
        cam.current = c;
        apply();
      }
    },
    [apply, fitCamera, tweenTo],
  );

  const zoomAt = useCallback(
    (px: number, py: number, f: number) => {
      const c = cam.current;
      const k2 = Math.min(Math.max(fitK.current * 4, 120), Math.max(fitK.current * 0.7, c.k * f));
      c.x = px - ((px - c.x) * k2) / c.k;
      c.y = py - ((py - c.y) * k2) / c.k;
      c.k = k2;
      fitted.current = false;
      clamp();
      apply();
    },
    [apply, clamp],
  );

  const zoomBy = useCallback(
    (f: number) => {
      const vp = viewportRef.current;
      if (!vp) return;
      const c = cam.current;
      const px = vp.clientWidth / 2;
      const py = vp.clientHeight / 2;
      const k2 = Math.min(Math.max(fitK.current * 4, 120), Math.max(fitK.current * 0.7, c.k * f));
      fitted.current = false;
      tweenTo({ k: k2, x: px - ((px - c.x) * k2) / c.k, y: py - ((py - c.y) * k2) / c.k }, 200);
    },
    [tweenTo, viewportRef],
  );

  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    fit(false);
    const ro = new ResizeObserver(() => {
      if (fitted.current) fit(false);
      else {
        // keep zoom relative to the new fit scale
        const before = fitK.current;
        fitCamera();
        cam.current.k *= fitK.current / before;
        clamp();
        apply();
      }
    });
    ro.observe(vp);

    const pointers = new Map<number, { x: number; y: number }>();
    let rect = vp.getBoundingClientRect();
    let start: { x: number; y: number; cam: Camera } | null = null;
    let pinch: { d: number; mx: number; my: number; cam: Camera } | null = null;
    let moved = false;
    let suppressClick = false;

    const local = (e: PointerEvent) => ({ x: e.clientX - rect.left, y: e.clientY - rect.top });

    const beginPinch = () => {
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, cam: { ...cam.current } };
      start = null;
    };

    const onDown = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (anim.current) {
        cancelAnimationFrame(anim.current);
        anim.current = null;
      }
      rect = vp.getBoundingClientRect();
      pointers.set(e.pointerId, local(e));
      if (pointers.size === 1) {
        start = { ...local(e), cam: { ...cam.current } };
        moved = false;
      } else if (pointers.size === 2) {
        beginPinch();
        moved = true;
      }
      window.addEventListener('pointermove', onMove, { passive: true });
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    };
    const onMove = (e: PointerEvent) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, local(e));
      if (pinch && pointers.size >= 2) {
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
        const mx = (a.x + b.x) / 2;
        const my = (a.y + b.y) / 2;
        const k0 = pinch.cam.k;
        const k = Math.min(Math.max(fitK.current * 4, 120), Math.max(fitK.current * 0.7, (k0 * d) / pinch.d));
        // keep the board point under the initial midpoint under the current midpoint
        const bx = (pinch.mx - pinch.cam.x) / k0;
        const by = (pinch.my - pinch.cam.y) / k0;
        cam.current = { k, x: mx - bx * k, y: my - by * k };
        fitted.current = false;
        clamp();
        apply();
        return;
      }
      if (start) {
        const p = pointers.get(e.pointerId)!;
        const dx = p.x - start.x;
        const dy = p.y - start.y;
        if (!moved && Math.hypot(dx, dy) < (e.pointerType === 'touch' ? 10 : 5)) return;
        moved = true;
        cam.current = { k: start.cam.k, x: start.cam.x + dx, y: start.cam.y + dy };
        fitted.current = false;
        clamp();
        apply();
      }
    };
    const onUp = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      if (pointers.size === 1 && pinch) {
        pinch = null;
        const [p] = [...pointers.values()];
        start = { ...p, cam: { ...cam.current } };
      }
      if (pointers.size === 0) {
        if (moved) suppressClick = true;
        setTimeout(() => (suppressClick = false), 50);
        start = null;
        pinch = null;
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
      }
    };
    const onClickCapture = (e: MouseEvent) => {
      if (suppressClick) {
        e.stopPropagation();
        e.preventDefault();
        suppressClick = false;
      }
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      rect = vp.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      if (!e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY) * 0.6 && e.deltaMode === 0) {
        // two-finger trackpad scroll pans
        cam.current.x -= e.deltaX;
        cam.current.y -= e.deltaY;
        fitted.current = false;
        clamp();
        apply();
        return;
      }
      const unit = e.deltaMode === 1 ? 16 : 1;
      const f = Math.exp(-e.deltaY * unit * (e.ctrlKey ? 0.012 : 0.0018));
      zoomAt(px, py, f);
    };
    const stopGesture = (e: Event) => e.preventDefault();

    vp.addEventListener('pointerdown', onDown);
    vp.addEventListener('click', onClickCapture, true);
    vp.addEventListener('wheel', onWheel, { passive: false });
    vp.addEventListener('gesturestart', stopGesture);
    vp.addEventListener('gesturechange', stopGesture);
    return () => {
      ro.disconnect();
      vp.removeEventListener('pointerdown', onDown);
      vp.removeEventListener('click', onClickCapture, true);
      vp.removeEventListener('wheel', onWheel);
      vp.removeEventListener('gesturestart', stopGesture);
      vp.removeEventListener('gesturechange', stopGesture);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [apply, clamp, fit, fitCamera, viewportRef, zoomAt]);

  // refit when the board shape changes (new game / other layout)
  useEffect(() => {
    fit(false);
  }, [bounds.minX, bounds.maxX, bounds.minY, bounds.maxY, insets.top, insets.bottom, fit]);

  const toClient = useCallback(
    (bx: number, by: number) => {
      const vp = viewportRef.current;
      const r = vp?.getBoundingClientRect() ?? { left: 0, top: 0 };
      const c = cam.current;
      return { x: r.left + c.x + bx * c.k, y: r.top + c.y + by * c.k };
    },
    [viewportRef],
  );

  return { fit, zoomBy, toClient };
}
