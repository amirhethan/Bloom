// Bloom — Android touch gestures for the canvas. The desktop engine keeps every mouse path;
// this module owns touch whenever the active tool is not one the engine already draws with.
//
// One finger on empty space or a loose card pans. Two fingers pinch and pan incrementally
// from a snapshot, so the view cannot drift. A tap opens the card editor sheet.

import * as store from "../store.js";
import { IS_ANDROID, androidOwnsTouch } from "./gate.js";
import * as engine from "../engine.js";
import { modes, setConnect } from "./modes.js";

const LONG_PRESS = 400;
const SLOP = 8;
const DOUBLE_TAP = 320;

let vp = null;
let hooks = {};
const S = {
  pts: new Map(),
  mode: null, // pending | pan | card | pinch | done
  start: null,
  card: null,
  moved: false,
  timer: 0,
  cards: [],
  pan: null,
  pinch: null,
  lastTapAt: 0,
  lastTap: null,
};

export function initGestures(callbacks = {}) {
  hooks = callbacks;
  if (!IS_ANDROID) return;
  vp = document.querySelector("#viewport");
  if (!vp) return;
  vp.style.touchAction = "none";
  vp.addEventListener("contextmenu", (e) => e.preventDefault());
  vp.addEventListener("pointerdown", onDown, { capture: true });
  vp.addEventListener("pointermove", onMove, { capture: true });
  vp.addEventListener("pointerup", onUp, { capture: true });
  vp.addEventListener("pointercancel", onCancel, { capture: true });
}

const owns = (e) => e.pointerType === "touch" && androidOwnsTouch(engine.getTool());

/* ───────────── down ───────────── */

function onDown(e) {
  if (!owns(e)) return;
  if (e.target.closest("[data-android-resize]")) return; // the chrome's resize handle
  e.preventDefault();
  e.stopPropagation();
  S.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (S.pts.size === 2) return startPinch();
  if (S.pts.size > 2) return;

  const cardEl = e.target.closest("[data-card]");
  S.card = cardEl ? store.cardById(cardEl.dataset.card) : null;
  S.moved = false;
  S.mode = "pending";
  S.start = { x: e.clientX, y: e.clientY, world: engine.toWorld(e.clientX, e.clientY) };
  S.pan = { vx: store.state.viewport.x, vy: store.state.viewport.y };
  clearTimeout(S.timer);
  if (modes.connect.active || modes.multi.active) return; // tap decides, no long-press
  S.timer = setTimeout(longPress, LONG_PRESS);
}

function longPress() {
  if (S.mode !== "pending" || S.moved || S.pts.size !== 1) return;
  navigator.vibrate?.(12);
  if (S.card) {
    if (!store.sel.cards.has(S.card.id)) engine.selectOnly(S.card.id);
    S.mode = "card";
    S.cards = captureCards();
    hooks.onSelection?.();
  } else {
    S.mode = "done";
    openAdd(S.start.world);
  }
}

function captureCards() {
  const ids = store.sel.cards.size ? [...store.sel.cards] : S.card ? [S.card.id] : [];
  return ids
    .map((id) => store.cardById(id))
    .filter(Boolean)
    .map((c) => ({ card: c, x: c.x, y: c.y }));
}

/* ───────────── move ───────────── */

function onMove(e) {
  if (!S.pts.has(e.pointerId)) return;
  if (!owns(e)) return;
  e.preventDefault();
  e.stopPropagation();
  S.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (S.mode === "pinch") return pinchMove();

  const dx = e.clientX - S.start.x;
  const dy = e.clientY - S.start.y;
  if (!S.moved) {
    if (Math.hypot(dx, dy) <= SLOP) return;
    S.moved = true;
    clearTimeout(S.timer);
    if (modes.connect.active || modes.multi.active) {
      S.mode = "done";
      return;
    }
    if (S.card && store.sel.cards.has(S.card.id)) {
      S.mode = "card";
      S.cards = captureCards();
    } else {
      S.mode = "pan";
      vp.classList.add("is-panning");
    }
  }
  if (S.mode === "card") {
    const zoom = store.state.viewport.zoom || 1;
    const snap = (v) => (store.settings.snap ? Math.round(v / store.SNAP_GRID) * store.SNAP_GRID : v);
    const wx = dx / zoom;
    const wy = dy / zoom;
    for (const it of S.cards) {
      it.card.x = Math.round(snap(it.x + wx));
      it.card.y = Math.round(snap(it.y + wy));
    }
    engine.syncCards();
  } else if (S.mode === "pan") {
    store.state.viewport.x = S.pan.vx + dx;
    store.state.viewport.y = S.pan.vy + dy;
    engine.applyTransform();
  }
}

/* ───────────── up / cancel ───────────── */

function onUp(e) {
  if (!S.pts.has(e.pointerId)) return;
  if (!owns(e)) return;
  clearTimeout(S.timer);
  S.pts.delete(e.pointerId);

  if (S.mode === "pinch") {
    if (S.pts.size >= 1) return; // stay in pinch until every finger is up
    store.markViewportDirty();
    S.pinch = null;
    S.mode = null;
    return;
  }
  if (S.mode === "card" && S.moved) store.commit("move");
  else if (S.mode === "card") hooks.onSelection?.();
  else if (S.mode === "pan") {
    vp.classList.remove("is-panning");
    store.markViewportDirty();
  } else if (S.mode === "pending" && !S.moved) tap(e);
  reset();
}

function onCancel() {
  clearTimeout(S.timer);
  if (S.mode === "card" && S.moved) restoreCards();
  if (S.mode === "pan") {
    store.state.viewport.x = S.pan.vx;
    store.state.viewport.y = S.pan.vy;
    engine.applyTransform();
  }
  vp?.classList.remove("is-panning");
  S.pts.clear();
  reset();
}

function reset() {
  S.mode = null;
  S.card = null;
  S.moved = false;
  S.cards = [];
  S.pinch = null;
}

function restoreCards() {
  for (const it of S.cards) {
    it.card.x = it.x;
    it.card.y = it.y;
  }
  engine.syncCards();
}

/* ───────────── pinch ───────────── */

function startPinch() {
  clearTimeout(S.timer);
  // a second finger cancels the in-flight drag: put everything back, no commit
  if (S.mode === "card" && S.moved) restoreCards();
  if (S.mode === "pan") {
    store.state.viewport.x = S.pan.vx;
    store.state.viewport.y = S.pan.vy;
    engine.applyTransform();
    vp.classList.remove("is-panning");
  }
  S.moved = false;
  S.mode = "pinch";
  const [a, b] = [...S.pts.values()];
  const rect = vp.getBoundingClientRect();
  S.pinch = {
    d: Math.hypot(a.x - b.x, a.y - b.y) || 1,
    mx: (a.x + b.x) / 2,
    my: (a.y + b.y) / 2,
    rect,
    vx: store.state.viewport.x,
    vy: store.state.viewport.y,
    zoom: store.state.viewport.zoom,
  };
}

// absolute, from the snapshot: zoom around the start midpoint, translate by its travel
function pinchMove() {
  const p = S.pinch;
  if (!p) return;
  const [a, b] = [...S.pts.values()];
  if (!a || !b) return;
  const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  const px = p.mx - p.rect.left;
  const py = p.my - p.rect.top;
  const wx = (px - p.vx) / p.zoom;
  const wy = (py - p.vy) / p.zoom;
  const zoom = Math.min(2.5, Math.max(0.2, p.zoom * (d / p.d)));
  store.state.viewport.zoom = zoom;
  store.state.viewport.x = px - wx * zoom + (mx - p.mx);
  store.state.viewport.y = py - wy * zoom + (my - p.my);
  engine.applyTransform();
}

/* ───────────── taps ───────────── */

function tap(e) {
  const world = engine.toWorld(e.clientX, e.clientY);
  const card = S.card;

  if (modes.connect.active) {
    if (card && modes.connect.from && card.id !== modes.connect.from) makeVine(modes.connect.from, card.id);
    else if (!card) setConnect(null);
    return;
  }
  if (modes.multi.active) {
    if (!card) return;
    if (store.sel.cards.has(card.id)) store.sel.cards.delete(card.id);
    else store.sel.cards.add(card.id);
    engine.syncCards();
    hooks.onSelection?.();
    return;
  }
  if (card) {
    if (store.sel.cards.has(card.id)) {
      hooks.editCard?.(card.id);
      return;
    }
    engine.selectOnly(card.id);
    hooks.onSelection?.();
    return;
  }

  const now = Date.now();
  if (S.lastTap && now - S.lastTapAt < DOUBLE_TAP && Math.hypot(world.x - S.lastTap.x, world.y - S.lastTap.y) < 24) {
    S.lastTap = null;
    S.lastTapAt = 0;
    openAdd(world);
    return;
  }
  S.lastTap = world;
  S.lastTapAt = now;
  store.clearSelection();
  engine.syncCards();
  hooks.onSelection?.();
}

function openAdd(world) {
  hooks.openAdd?.(world);
}

/* ───────────── connect ───────────── */

const centre = (c) => ({ x: c.x + (c.w || 0) / 2, y: c.y + (c.h || 120) / 2 });

// pins chosen from the two cards' relative centres, not from the dragged corner
function sideOf(from, to) {
  const a = centre(from);
  const b = centre(to);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? "right" : "left";
  return dy >= 0 ? "bottom" : "top";
}

const OPPOSITE = { right: "left", left: "right", top: "bottom", bottom: "top" };

function makeVine(fromId, toId) {
  const from = store.cardById(fromId);
  const to = store.cardById(toId);
  if (!from || !to) return;
  const side = sideOf(from, to);
  store.state.vines.push({
    id: store.uid("v"),
    from: fromId,
    fromPin: side,
    to: toId,
    toPin: OPPOSITE[side],
    kind: "vine",
  });
  store.commit("connect");
  setConnect(null);
  hooks.onSelection?.();
}
