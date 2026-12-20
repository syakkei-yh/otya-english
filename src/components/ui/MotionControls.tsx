"use client";

import {
  isValidElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type ReactNode,
} from "react";

// ============================================================================
// Physics core — faithfully ported from Liquid Glass (engine.ts / glass-layer /
// glass-lens / glass-action-button), with ZERO WebGL / glass shaders so the
// flat Direction 5 paper aesthetic stays 100% intact.
// ============================================================================

type Spring = { x: number; v: number };
type SpringSpec = { omega: number; zeta: number };

const SPRINGS = {
  press: { omega: 16, zeta: 0.6 },
  hoverX: { omega: 17, zeta: 0.42 },
  hoverY: { omega: 12, zeta: 0.34 },
  slide: { omega: 14, zeta: 0.75 },
  drag: { omega: 40, zeta: 0.999 },
} as const;

const PULL = {
  smallUntil: 72,
  smallReach: 4,
  smallReachPerPx: 0.15,
  reach: 3,
  reachPerPx: 0.04,
  reachMax: 10,
  resistance: 0.55,
  follow: 0.18,
  followPerPx: 5e-4,
  release: 0.5,
  releaseBounce: 0.42,
  stretch: 0.5,
  stretchPerSpeed: 7e-5,
  smallStretchMax: 0.18,
  stretchMax: 0.1,
} as const;

const HOVER_SCALE = 1.032;
const PRESS_SCALE = 1.064;
const HOVER_WOBBLE = 0.022;
const MAX_GROW_PX = 5.5;
const PULSE_DEFAULT = 0.16;
const PULSE_KICK = { x: 24, y: 20 };
const PULSE_BEND = { amount: 0.42, in: 30, out: 5, even: 4, back: 12 };

function clamp(v: number, lo = 0, hi = 1): number {
  return Math.max(lo, Math.min(hi, v));
}

function rubberBand(offset: number, limit: number, resistance = 0.55): number {
  if (!(limit > 0)) return 0;
  return (
    Math.sign(offset) *
    limit *
    (1 - 1 / ((Math.abs(offset) * resistance) / limit + 1))
  );
}

function stepSpring(
  s: Spring,
  target: number,
  { omega, zeta }: SpringSpec,
  dt: number
): boolean {
  const d = s.x - target;
  if (zeta > 0.9995) {
    const b = s.v + omega * d;
    const e = Math.exp(-omega * dt);
    s.x = target + (d + b * dt) * e;
    s.v = (s.v - omega * b * dt) * e;
  } else {
    const wd = omega * Math.sqrt(1 - zeta * zeta);
    const b = (s.v + zeta * omega * d) / wd;
    const e = Math.exp(-zeta * omega * dt);
    const cos = Math.cos(wd * dt);
    const sin = Math.sin(wd * dt);
    const x = (d * cos + b * sin) * e;
    s.x = target + x;
    s.v = e * wd * (b * cos - d * sin) - zeta * omega * x;
  }
  const scale = Math.max(1, Math.abs(target));
  const settled =
    Math.abs(s.x - target) < 5e-4 * scale && Math.abs(s.v) < 0.005 * scale;
  if (settled) {
    s.x = target;
    s.v = 0;
  }
  return !settled;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

// ============================================================================
// useLiquidMotion — tactile hover wobble, press swell, elastic pointer pull,
// and celebratory pulse swell on any flat button host. Zero idle rAF cost.
// ============================================================================

function useLiquidMotion(
  ref: React.RefObject<HTMLElement | null>,
  opts: {
    pull?: boolean;
    swell?: boolean;
    disabled?: boolean;
    pulse?: number;
    pulseHold?: number;
  }
) {
  const optsRef = useRef(opts);
  useLayoutEffect(() => {
    optsRef.current = opts;
  });
  const triggerPulseRef = useRef<(() => void) | null>(null);
  const lastPulseRef = useRef(opts.pulse ?? 0);

  useEffect(() => {
    const next = opts.pulse ?? 0;
    if (next !== lastPulseRef.current) {
      lastPulseRef.current = next;
      triggerPulseRef.current?.();
    }
  }, [opts.pulse]);

  useEffect(() => {
    const host = ref.current;
    if (!host) return;

    let hovered = false;
    let pressed = false;
    let rafId = 0;
    let lastTime = 0;
    let settle = 0;
    let bend = 0;
    let bendFrom = 0;
    let lastTranslate = "";
    let lastScale = "";
    let lastBend = "";

    const scaleSpring: Spring = { x: 1, v: 0 };
    const hoverX: Spring = { x: 0, v: 0 };
    const hoverY: Spring = { x: 0, v: 0 };
    const pullX: Spring = { x: 0, v: 0 };
    const pullY: Spring = { x: 0, v: 0 };

    let held: {
      pointerId: number;
      startX: number;
      startY: number;
      nowX: number;
      nowY: number;
      restCx: number;
      restCy: number;
      size: number;
    } | null = null;

    const restCenter = () => {
      const r = host.getBoundingClientRect();
      return {
        x: r.left + r.width / 2 - pullX.x,
        y: r.top + r.height / 2 - pullY.x,
      };
    };

    const writeStyles = (
      tx: number,
      ty: number,
      sx: number,
      sy: number,
      bendStr: string
    ) => {
      const moved =
        Math.abs(tx) > 0.02 || Math.abs(ty) > 0.02
          ? `${tx.toFixed(2)}px ${ty.toFixed(2)}px`
          : "";
      const scaled =
        Math.abs(sx - 1) > 0.0004 || Math.abs(sy - 1) > 0.0004
          ? Math.abs(sx - sy) < 0.0004
            ? sx.toFixed(4)
            : `${sx.toFixed(4)} ${sy.toFixed(4)}`
          : "";
      if (moved !== lastTranslate) {
        host.style.translate = lastTranslate = moved;
      }
      if (scaled !== lastScale) {
        host.style.scale = lastScale = scaled;
      }
      if (bendStr !== lastBend) {
        lastBend = bendStr;
        if (bendStr) host.style.setProperty("--otya-bend", bendStr);
        else host.style.removeProperty("--otya-bend");
      }
    };

    const tick = (now: number) => {
      rafId = 0;
      const dt = lastTime ? Math.min(0.05, (now - lastTime) / 1000) : 1 / 60;
      lastTime = now;

      const { pull = true, swell = true, disabled = false } = optsRef.current;
      if (prefersReducedMotion() || disabled) {
        held = null;
        hovered = false;
        pressed = false;
        settle = 0;
        scaleSpring.x = 1;
        scaleSpring.v = 0;
        hoverX.x = hoverX.v = hoverY.x = hoverY.v = 0;
        pullX.x = pullX.v = pullY.x = pullY.v = 0;
        writeStyles(0, 0, 1, 1, "");
        return;
      }

      const w = Math.max(host.offsetWidth, 1);
      const h = Math.max(host.offsetHeight, 1);
      const size = Math.max(w, h);
      const small = size <= PULL.smallUntil;

      const greeting = settle > 0;
      settle = Math.max(0, settle - dt);

      const hov = swell && (hovered || greeting) ? 1 : 0;
      const down = swell && (pressed || held !== null || greeting);
      const maxS = 1 + (2 * MAX_GROW_PX) / size;
      const targetScale = down
        ? Math.min(PRESS_SCALE, maxS)
        : hov
        ? Math.min(HOVER_SCALE, maxS)
        : 1;

      const mScale = stepSpring(scaleSpring, targetScale, SPRINGS.press, dt);
      const mHx = stepSpring(hoverX, hov, SPRINGS.hoverX, dt);
      const mHy = stepSpring(hoverY, hov, SPRINGS.hoverY, dt);

      // Elastic pull while held
      let tx = 0;
      let ty = 0;
      let mPx = false;
      let mPy = false;
      let stretchX = 1;
      let stretchY = 1;

      if (!pull && held) {
        held = null;
      }

      if (
        held ||
        pullX.x !== 0 ||
        pullY.x !== 0 ||
        pullX.v !== 0 ||
        pullY.v !== 0
      ) {
        if (held) {
          const at = restCenter();
          const dx = small
            ? held.nowX - held.startX - (at.x - held.restCx)
            : held.nowX - clamp(held.nowX, at.x - w / 2, at.x + w / 2);
          const dy = small
            ? held.nowY - held.startY - (at.y - held.restCy)
            : held.nowY - clamp(held.nowY, at.y - h / 2, at.y + h / 2);
          const limit = small
            ? PULL.smallReach + PULL.smallReachPerPx * size
            : Math.min(PULL.reachMax, PULL.reach + PULL.reachPerPx * size);
          tx = rubberBand(dx, limit, PULL.resistance);
          ty = rubberBand(dy, limit, PULL.resistance);
        }
        const pullSpring: SpringSpec = held
          ? {
              omega: (2 * Math.PI) / (PULL.follow + PULL.followPerPx * held.size),
              zeta: 1,
            }
          : {
              omega: (2 * Math.PI) / PULL.release,
              zeta: 1 - PULL.releaseBounce,
            };
        mPx = stepSpring(pullX, tx, pullSpring, dt);
        mPy = stepSpring(pullY, ty, pullSpring, dt);

        const most = small ? PULL.smallStretchMax : PULL.stretchMax;
        const kx = Math.min(
          most,
          (PULL.stretch * Math.abs(pullX.x)) / w +
            PULL.stretchPerSpeed * Math.abs(pullX.v)
        );
        const ky = Math.min(
          most,
          (PULL.stretch * Math.abs(pullY.x)) / h +
            PULL.stretchPerSpeed * Math.abs(pullY.v)
        );
        stretchX = (1 + kx) / Math.sqrt(1 + ky);
        stretchY = (1 + ky) / Math.sqrt(1 + kx);
      }

      // Subtle out-of-phase hover/pulse wobble (wobbles organically then settles to 1.0)
      const wobbleCap = Math.min(HOVER_WOBBLE, (MAX_GROW_PX * 0.5) / size);
      const wx = 1 + wobbleCap * (hoverX.x - hoverY.x) * (h / size);
      const wy = 1 + wobbleCap * (hoverY.x - hoverX.x);

      // Content bend during success pulse
      bend = clamp(
        bend +
          ((greeting ? 1 : 0) - bend) *
            Math.min(1, dt * (greeting ? PULSE_BEND.in : PULSE_BEND.out))
      );
      if (!greeting && bend < 0.004) bend = 0;
      bendFrom = clamp(
        bendFrom +
          (hov - bendFrom) *
            Math.min(1, dt * (hov > bendFrom ? PULSE_BEND.even : PULSE_BEND.back))
      );
      const by = bend * PULSE_BEND.amount * 0.12;
      const bendStr = bend
        ? `${(1 + (by * (hoverX.x - bendFrom) * h) / size).toFixed(4)} ${(
            1 +
            by * (hoverY.x - bendFrom)
          ).toFixed(4)}`
        : "";

      writeStyles(
        pullX.x,
        pullY.x,
        scaleSpring.x * stretchX * wx,
        scaleSpring.x * stretchY * wy,
        bendStr
      );

      if (
        mScale ||
        mHx ||
        mHy ||
        mPx ||
        mPy ||
        held !== null ||
        greeting ||
        bend > 0
      ) {
        rafId = requestAnimationFrame(tick);
      } else {
        lastTime = 0;
      }
    };

    const wake = () => {
      if (!rafId) {
        lastTime = 0;
        rafId = requestAnimationFrame(tick);
      }
    };

    triggerPulseRef.current = () => {
      if (prefersReducedMotion() || optsRef.current.disabled) return;
      settle = optsRef.current.pulseHold ?? PULSE_DEFAULT;
      hoverX.v += PULSE_KICK.x * 0.5;
      hoverY.v += PULSE_KICK.y * 0.5;
      wake();
    };

    const onEnter = () => {
      if (optsRef.current.disabled) return;
      hovered = true;
      wake();
    };

    const onLeave = () => {
      hovered = false;
      pressed = false;
      wake();
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 || optsRef.current.disabled || prefersReducedMotion()) {
        return;
      }
      pressed = true;
      if (optsRef.current.pull !== false && optsRef.current.swell !== false) {
        const at = restCenter();
        held = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          nowX: e.clientX,
          nowY: e.clientY,
          restCx: at.x,
          restCy: at.y,
          size: Math.max(host.offsetWidth, host.offsetHeight, 1),
        };
        window.addEventListener("pointermove", onPointerMove);
        window.addEventListener("pointerup", onPointerEnd);
        window.addEventListener("pointercancel", onPointerEnd);
      }
      wake();
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!held || e.pointerId !== held.pointerId) return;
      held.nowX = e.clientX;
      held.nowY = e.clientY;
      wake();
    };

    const onPointerEnd = (e: PointerEvent) => {
      if (held && e.pointerId !== held.pointerId) return;
      held = null;
      pressed = false;
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerEnd);
      window.removeEventListener("pointercancel", onPointerEnd);
      wake();
    };

    const onBlur = () => {
      pressed = false;
      held = null;
      wake();
    };

    host.addEventListener("pointerenter", onEnter);
    host.addEventListener("pointerleave", onLeave);
    host.addEventListener("pointerdown", onPointerDown);
    host.addEventListener("blur", onBlur);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      host.removeEventListener("pointerenter", onEnter);
      host.removeEventListener("pointerleave", onLeave);
      host.removeEventListener("pointerdown", onPointerDown);
      host.removeEventListener("blur", onBlur);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerEnd);
      window.removeEventListener("pointercancel", onPointerEnd);
      host.style.translate = "";
      host.style.scale = "";
      host.style.removeProperty("--otya-bend");
    };
  }, [ref]);
}

// ============================================================================
// MotionSwap — exact GlassSwap blur-rise & letter-by-letter label transition
// ============================================================================

function sameLook(a: ReactNode, b: ReactNode): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, i) => sameLook(item, b[i]));
  }
  if (!isValidElement(a) || !isValidElement(b)) return false;
  if (a.type !== b.type || a.key !== b.key) return false;
  const pa = a.props as Record<string, unknown>;
  const pb = b.props as Record<string, unknown>;
  for (const key of new Set([...Object.keys(pa), ...Object.keys(pb)])) {
    const x = pa[key];
    const y = pb[key];
    if (key === "children") {
      if (!sameLook(x as ReactNode, y as ReactNode)) return false;
    } else if (
      key === "icon" ||
      ((x === null || typeof x !== "object") && typeof x !== "function") ||
      ((y === null || typeof y !== "object") && typeof y !== "function")
    ) {
      if (
        !Object.is(x, y) &&
        !(typeof x === "function" && typeof y === "function")
      ) {
        return false;
      }
    }
  }
  return true;
}

export function MotionSwap({ children }: { children?: ReactNode }) {
  const [shown, setShown] = useState({ look: children, turn: 0 });
  const many = Array.isArray(children);

  if (!many && !sameLook(shown.look, children)) {
    setShown({ look: children, turn: shown.turn + 1 });
  }
  if (many) {
    return (
      <>
        {children.map((child, i) => (
          <MotionSwap key={i}>{child}</MotionSwap>
        ))}
      </>
    );
  }
  if (
    shown.turn === 0 ||
    children === null ||
    children === undefined ||
    typeof children === "boolean"
  ) {
    return <>{children}</>;
  }
  if (typeof children === "string" || typeof children === "number") {
    const text = String(children);
    return (
      <>
        <span key={shown.turn} aria-hidden className="inline-flex">
          {Array.from(text, (char, i) => (
            <span
              key={i}
              className="otya-motion-letter"
              style={{ "--otya-c": i } as CSSProperties}
            >
              {char}
            </span>
          ))}
        </span>
        <span className="sr-only">{text}</span>
      </>
    );
  }
  return (
    <span key={shown.turn} className="otya-motion-in inline-flex">
      {children}
    </span>
  );
}

// ============================================================================
// MotionButton — Pure flat Direction 5 button + full Liquid Glass motion
// ============================================================================

export type MotionButtonProps = {
  children?: ReactNode;
  icon?: ReactNode;
  iconPosition?: "start" | "end";
  pull?: boolean;
  swell?: boolean;
  className?: string;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children" | "className">;

export function MotionButton({
  children,
  icon,
  iconPosition = "start",
  pull = true,
  swell = true,
  disabled = false,
  className = "",
  type = "button",
  ...rest
}: MotionButtonProps) {
  const btnRef = useRef<HTMLButtonElement>(null);
  useLiquidMotion(btnRef, { pull, swell, disabled });

  return (
    <button
      ref={btnRef}
      type={type}
      disabled={disabled}
      className={`inline-flex shrink-0 items-center justify-center whitespace-nowrap select-none cursor-pointer transition-colors disabled:opacity-45 disabled:cursor-not-allowed [&_svg]:shrink-0 ${className}`}
      {...rest}
    >
      {icon && iconPosition === "start" && <MotionSwap>{icon}</MotionSwap>}
      {children !== undefined && children !== null && children !== "" && (
        <MotionSwap>{children}</MotionSwap>
      )}
      {icon && iconPosition === "end" && <MotionSwap>{icon}</MotionSwap>}
    </button>
  );
}

// ============================================================================
// MotionTabs — Pure flat Direction 5 segmented tabs + Liquid Glass spring-sliding
// & draggable pill physics (exact SPRINGS.slide / SPRINGS.drag + travel swell)
// ============================================================================

export type MotionTabOption<T extends string> = {
  value: T;
  label: ReactNode;
  icon?: ReactNode;
  "aria-label"?: string;
};

export type MotionTabsProps<T extends string> = {
  options: readonly MotionTabOption<T>[];
  value: T | null;
  onValueChange: (value: T) => void;
  "aria-label": string;
  size?: "sm" | "md";
  highlightClassName?: string;
  activeTextClassName?: string;
  inactiveTextClassName?: string;
  itemClassName?: string;
  className?: string;
};

const TAB_TRAVEL_W = 0.055;
const TAB_TRAVEL_H = 0.11;

export function MotionTabs<T extends string>({
  options,
  value,
  onValueChange,
  size = "md",
  highlightClassName = "bg-[#f3eba8] rounded-[11px]",
  activeTextClassName = "text-[#323325]",
  inactiveTextClassName = "text-[#55563f] hover:text-[#323325]",
  itemClassName = "",
  className = "",
  ...aria
}: MotionTabsProps<T>) {
  const rootRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLSpanElement>(null);
  const optionRefs = useRef<Map<T, HTMLButtonElement>>(new Map());
  const onValueChangeRef = useRef(onValueChange);
  const optionsRef = useRef(options);
  const valueRef = useRef(value);
  useLayoutEffect(() => {
    onValueChangeRef.current = onValueChange;
    optionsRef.current = options;
    valueRef.current = value;
  });

  const stateRef = useRef({
    initialized: false,
    mx: { x: 0, v: 0 } as Spring,
    my: { x: 0, v: 0 } as Spring,
    mw: { x: 0, v: 0 } as Spring,
    mh: { x: 0, v: 0 } as Spring,
    swell: { x: 0, v: 0 } as Spring,
    target: null as { x: number; y: number; w: number; h: number } | null,
    dragging: false,
    dragX: null as number | null,
    pressed: false,
    rafId: 0,
    lastTime: 0,
  });

  const measureOption = useCallback((el: HTMLButtonElement | undefined) => {
    const root = rootRef.current;
    if (!root || !el) return null;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    if (w < 2 || h < 2) return null;
    return {
      x: el.offsetLeft + w / 2,
      y: el.offsetTop + h / 2,
      w,
      h,
    };
  }, []);

  const applyPill = useCallback((x: number, y: number, w: number, h: number, p: number) => {
    const pill = pillRef.current;
    if (!pill) return;
    const pc = clamp(p, -0.1, 1.15);
    const sw = w * (1 + TAB_TRAVEL_W * pc);
    const sh = h * (1 + TAB_TRAVEL_H * pc);
    pill.style.opacity = "1";
    pill.style.width = `${sw.toFixed(2)}px`;
    pill.style.height = `${sh.toFixed(2)}px`;
    pill.style.transform = `translate3d(${(x - sw / 2).toFixed(2)}px, ${(
      y -
      sh / 2
    ).toFixed(2)}px, 0)`;
  }, []);

  const startLoop = useCallback(() => {
    const st = stateRef.current;
    if (st.rafId) return;
    st.lastTime = 0;

    const tick = (now: number) => {
      st.rafId = 0;
      const dt = st.lastTime
        ? Math.min(0.05, (now - st.lastTime) / 1000)
        : 1 / 60;
      st.lastTime = now;

      const pill = pillRef.current;
      if (!st.target) {
        if (pill) pill.style.opacity = "0";
        return;
      }

      if (prefersReducedMotion()) {
        st.mx.x = st.target.x;
        st.my.x = st.target.y;
        st.mw.x = st.target.w;
        st.mh.x = st.target.h;
        st.mx.v = st.my.v = st.mw.v = st.mh.v = st.swell.x = st.swell.v = 0;
        applyPill(st.target.x, st.target.y, st.target.w, st.target.h, 0);
        return;
      }

      let goal = st.target;
      if (st.dragX !== null) {
        const boxes: Array<{ value: T; x: number; y: number; w: number; h: number }> = [];
        for (const opt of optionsRef.current) {
          const b = measureOption(optionRefs.current.get(opt.value));
          if (b) boxes.push({ value: opt.value, ...b });
        }
        if (boxes.length > 0) {
          const xs = boxes.map((b) => b.x);
          const clampedX = clamp(st.dragX, Math.min(...xs), Math.max(...xs));
          let best = boxes[0];
          let minD = Math.abs(best.x - clampedX);
          for (const b of boxes) {
            const d = Math.abs(b.x - clampedX);
            if (d < minD) {
              minD = d;
              best = b;
            }
          }
          goal = { x: clampedX, y: best.y, w: best.w, h: best.h };
        }
      }

      const spring = st.dragX !== null ? SPRINGS.drag : SPRINGS.slide;
      const a = stepSpring(st.mx, goal.x, spring, dt);
      const b = stepSpring(st.my, goal.y, spring, dt);
      const c = stepSpring(st.mw, goal.w, spring, dt);
      const d = stepSpring(st.mh, goal.h, spring, dt);

      const traveling =
        st.dragX === null &&
        Math.hypot(st.mx.x - goal.x, st.my.x - goal.y) > st.target.w * 0.06;
      const open = st.pressed || st.dragging || traveling;
      const e = stepSpring(st.swell, open ? 1 : 0, SPRINGS.press, dt);

      applyPill(st.mx.x, st.my.x, st.mw.x, st.mh.x, st.swell.x);

      if (a || b || c || d || e || st.dragging || st.pressed) {
        st.rafId = requestAnimationFrame(tick);
      } else {
        st.lastTime = 0;
      }
    };

    st.rafId = requestAnimationFrame(tick);
  }, [applyPill, measureOption]);

  // Sync pill to active value on mount, value change, and container resize
  useLayoutEffect(() => {
    const st = stateRef.current;
    const activeEl = value !== null ? optionRefs.current.get(value) : undefined;
    const box = measureOption(activeEl);

    if (!box) {
      st.target = null;
      if (pillRef.current) pillRef.current.style.opacity = "0";
      return;
    }

    st.target = box;
    if (!st.initialized || prefersReducedMotion()) {
      st.initialized = true;
      st.mx = { x: box.x, v: 0 };
      st.my = { x: box.y, v: 0 };
      st.mw = { x: box.w, v: 0 };
      st.mh = { x: box.h, v: 0 };
      st.swell = { x: 0, v: 0 };
      applyPill(box.x, box.y, box.w, box.h, 0);
    } else {
      startLoop();
    }
  }, [value, options, applyPill, measureOption, startLoop]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const st = stateRef.current;
    const ro = new ResizeObserver(() => {
      const v = valueRef.current;
      if (v === null) return;
      const box = measureOption(optionRefs.current.get(v));
      if (!box) return;
      st.target = box;
      if (!st.rafId) {
        st.mx = { x: box.x, v: 0 };
        st.my = { x: box.y, v: 0 };
        st.mw = { x: box.w, v: 0 };
        st.mh = { x: box.h, v: 0 };
        applyPill(box.x, box.y, box.w, box.h, 0);
      }
    });
    ro.observe(root);
    return () => {
      ro.disconnect();
      if (st.rafId) {
        cancelAnimationFrame(st.rafId);
        st.rafId = 0;
      }
    };
  }, [applyPill, measureOption]);

  // Press-and-drag across tabs (faithful to GlassLens drag-to-select)
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    let pointerId = -1;
    let downX = 0;
    let moved = false;

    const localX = (e: PointerEvent) =>
      e.clientX - root.getBoundingClientRect().left;

    const pickNearest = (x: number): T | null => {
      let bestVal: T | null = null;
      let minD = Infinity;
      for (const opt of optionsRef.current) {
        const b = measureOption(optionRefs.current.get(opt.value));
        if (!b) continue;
        const d = Math.abs(b.x - x);
        if (d < minD) {
          minD = d;
          bestVal = opt.value;
        }
      }
      return bestVal;
    };

    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 || prefersReducedMotion()) return;
      if (!stateRef.current.target) return;
      pointerId = e.pointerId;
      downX = localX(e);
      moved = false;
      stateRef.current.pressed = true;
      startLoop();
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    };

    const onMove = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      const x = localX(e);
      if (!moved && Math.abs(x - downX) < 6) return;
      moved = true;
      stateRef.current.dragging = true;
      stateRef.current.dragX = x;
      startLoop();
    };

    const onUp = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      const x = localX(e);
      const wasDragged = moved;
      pointerId = -1;
      moved = false;
      stateRef.current.pressed = false;
      stateRef.current.dragging = false;
      stateRef.current.dragX = null;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);

      if (wasDragged) {
        const picked = pickNearest(x);
        if (picked !== null && picked !== valueRef.current) {
          onValueChangeRef.current(picked);
        }
      }
      startLoop();
    };

    root.addEventListener("pointerdown", onDown);
    return () => {
      root.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [measureOption, startLoop]);

  const handleKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const delta = e.key === "ArrowRight" ? 1 : -1;
    const nextIdx = (idx + delta + options.length) % options.length;
    const nextOpt = options[nextIdx];
    onValueChange(nextOpt.value);
    optionRefs.current.get(nextOpt.value)?.focus();
  };

  const sizeClass =
    size === "sm"
      ? "px-3 py-1.5 text-[12px] gap-1.5"
      : "px-3.5 py-1.5 text-[13px] gap-1.5";

  return (
    <div
      ref={rootRef}
      role="tablist"
      aria-label={aria["aria-label"]}
      className={`relative inline-flex items-center p-1 select-none ${className}`}
    >
      {/* Spring-driven flat Direction 5 highlight indicator */}
      <span
        ref={pillRef}
        aria-hidden
        className={`pointer-events-none absolute top-0 left-0 z-0 opacity-0 will-change-transform ${highlightClassName}`}
      />
      {options.map((opt, idx) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            ref={(el) => {
              if (el) optionRefs.current.set(opt.value, el);
              else optionRefs.current.delete(opt.value);
            }}
            type="button"
            role="tab"
            aria-selected={active}
            aria-label={opt["aria-label"]}
            tabIndex={active || (value === null && idx === 0) ? 0 : -1}
            onKeyDown={(e) => handleKeyDown(e, idx)}
            onClick={() => onValueChange(opt.value)}
            className={`relative z-10 inline-flex items-center justify-center whitespace-nowrap font-bold transition-colors duration-200 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[#55563f]/40 [&_svg]:shrink-0 ${sizeClass} ${
              active ? activeTextClassName : inactiveTextClassName
            } ${itemClassName}`}
          >
            {opt.icon && <span className="inline-flex">{opt.icon}</span>}
            {opt.label !== undefined && opt.label !== null && opt.label !== "" && (
              <span>{opt.label}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

// ============================================================================
// MotionActionButton — Pure flat Direction 5 async action button with full
// Liquid Glass morphing motion (width spring, icon cap glide-in, letter-by-letter
// blur-rise, spinner, self-drawing checkmark, celebratory swell pulse)
// ============================================================================

export type MotionActionState = "idle" | "pending" | "success";

export type MotionActionButtonProps = {
  children: ReactNode;
  onAction: () => unknown;
  onActionError?: (error: unknown) => void;
  pendingLabel?: ReactNode;
  successLabel?: ReactNode;
  errorLabel?: ReactNode;
  resetAfter?: number;
  resetKey?: unknown;
  icon?: ReactNode;
  className?: string;
} & Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "children" | "className" | "onClick"
>;

const LETTER = { duration: 0.25, gap: 0.01 };
const RISE = 0.25;
const CHECK = 0.54;
const SUCCESS_WAIT = 0.55;

const svgBase = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

const ActionArrow = () => (
  <svg {...svgBase} strokeWidth="2" className="w-4 h-4">
    <path d="M4 12h14" />
    <path d="m11 5 7 7-7 7" />
  </svg>
);

const ActionSpinner = () => (
  <svg {...svgBase} strokeWidth="2.5" className="w-4 h-4 otya-motion-spin">
    <path d="M21 12a9 9 0 1 1-6.22-8.56" />
  </svg>
);

const ActionCheck = () => (
  <svg {...svgBase} strokeWidth="2.5" className="w-4 h-4">
    <path className="otya-motion-draw" d="M4.5 12.75l6 6 9-13.5" />
  </svg>
);

const morphEase =
  "duration-300 ease-[cubic-bezier(.2,.8,.2,1)] motion-reduce:transition-none";

export function MotionActionButton({
  children,
  onAction,
  onActionError,
  pendingLabel,
  successLabel,
  errorLabel,
  resetAfter = 0,
  resetKey,
  icon,
  disabled = false,
  className = "",
  type = "button",
  ...rest
}: MotionActionButtonProps) {
  const btnRef = useRef<HTMLButtonElement>(null);
  const sizerRef = useRef<HTMLSpanElement>(null);
  const aliveRef = useRef(true);
  const runIdRef = useRef(0);
  const lastKeyRef = useRef(resetKey);

  const [state, setState] = useState<MotionActionState>("idle");
  const [failed, setFailed] = useState(false);
  const [touched, setTouched] = useState(false);
  const [labelWidth, setLabelWidth] = useState<number>();
  const [landed, setLanded] = useState(0);

  const label =
    state === "pending"
      ? (pendingLabel ?? children)
      : state === "success"
      ? (successLabel ?? children)
      : failed
      ? (errorLabel ?? children)
      : children;

  const spelled = typeof label === "string";
  const entrance = !touched
    ? 0
    : spelled
    ? LETTER.duration + LETTER.gap * Math.max(0, Array.from(label).length - 1)
    : RISE;
  const swollen = Math.max(entrance, touched ? CHECK : 0) + SUCCESS_WAIT;

  useLiquidMotion(btnRef, {
    pull: state === "idle",
    swell: true,
    disabled,
    pulse: landed,
    pulseHold: swollen,
  });

  useEffect(() => {
    const el = sizerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setLabelWidth(el.offsetWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (state !== "success" || !resetAfter) return;
    const id = setTimeout(() => setState("idle"), resetAfter);
    return () => clearTimeout(id);
  }, [state, resetAfter]);

  useEffect(() => {
    if (Object.is(lastKeyRef.current, resetKey)) return;
    lastKeyRef.current = resetKey;
    runIdRef.current++;
    setState("idle");
    setFailed(false);
  }, [resetKey]);

  const run = () => {
    if (state !== "idle" || disabled) return;
    const id = ++runIdRef.current;
    const current = () => aliveRef.current && id === runIdRef.current;
    setTouched(true);
    setFailed(false);
    setState("pending");

    const work = new Promise<unknown>((resolve) => resolve(onAction()));
    work.then(
      () => {
        if (!current()) return;
        setState("success");
        setLanded((n) => n + 1);
      },
      (err) => {
        if (current()) {
          setState("idle");
          setFailed(true);
        }
        onActionError?.(err);
      }
    );
  };

  return (
    <button
      ref={btnRef}
      type={type}
      data-state={state}
      aria-busy={state === "pending"}
      aria-disabled={state !== "idle" || undefined}
      disabled={disabled}
      onClick={run}
      className={`relative inline-flex items-center justify-center whitespace-nowrap select-none cursor-pointer transition-colors disabled:opacity-45 disabled:cursor-not-allowed aria-disabled:cursor-default ${className}`}
      {...rest}
    >
      <span
        className="inline-flex items-center justify-center"
        style={{ scale: "var(--otya-bend, 1)" } as CSSProperties}
      >
        {/* Icon glides gently closer to the label when pending/success */}
        <span
          aria-hidden
          className={`inline-flex items-center justify-center transition-transform ${morphEase}`}
          style={{
            transform:
              state === "idle" ? "translateX(-2px)" : "translateX(0px)",
          }}
        >
          <span
            key={state}
            className={`inline-flex ${touched ? "otya-motion-in" : ""}`}
          >
            {state === "pending" ? (
              <ActionSpinner />
            ) : state === "success" ? (
              <ActionCheck />
            ) : (
              icon ?? <ActionArrow />
            )}
          </span>
        </span>

        {/* Hairline separator subtly closes as icon merges into active state */}
        <span
          aria-hidden
          className={`inline-block shrink-0 h-3.5 bg-current transition-all ${morphEase}`}
          style={{
            width: state === "idle" ? 1 : 0,
            opacity: state === "idle" ? 0.22 : 0,
            marginLeft: state === "idle" ? 8 : 6,
            marginRight: state === "idle" ? 10 : 2,
          }}
        />

        {/* Label smoothly springs width and reveals letter-by-letter */}
        <span
          aria-hidden
          className={`relative inline-flex items-center overflow-hidden py-1 -my-1 transition-[width] ${morphEase}`}
          style={{ width: labelWidth }}
        >
          <span
            ref={sizerRef}
            className="invisible absolute whitespace-nowrap pointer-events-none"
          >
            {label}
          </span>
          {spelled ? (
            <span key={state} className="inline-flex whitespace-nowrap">
              {Array.from(label, (char, i) => (
                <span
                  key={i}
                  className={touched ? "otya-motion-letter" : undefined}
                  style={{ "--otya-c": i } as CSSProperties}
                >
                  {char}
                </span>
              ))}
            </span>
          ) : (
            <span
              key={state}
              className={`inline-flex whitespace-nowrap ${
                touched ? "otya-motion-in" : ""
              }`}
            >
              {label}
            </span>
          )}
        </span>
      </span>

      <span className="sr-only">{children}</span>
      <span role="status" className="sr-only">
        {state === "pending"
          ? (pendingLabel ?? "")
          : state === "success"
          ? (successLabel ?? "")
          : failed
          ? (errorLabel ?? "")
          : ""}
      </span>
    </button>
  );
}
