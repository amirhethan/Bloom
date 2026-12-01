// Bloom — Android canvas chrome: top bar (back, name, status, save, undo/redo, overflow),
// bottom bar (Canvas|Script, search, pen, Add) and the bottom action bar that replaces the
// floating desktop context bar, plus the resize handle and the connect/multi-select modes.

import * as store from "../store.js";
import { t } from "../i18n.js";
import { toast, errorToast } from "../overlay.js";
import * as engine from "../engine.js";
import { openSheet, closeSheet } from "./sheets.js";
import { openCardEditor } from "./editor.js";
import { toggleHistory } from "../history.js";
import { ADD_ITEMS } from "../palette.js";
import { setConnect, setMulti, modes } from "./modes.js";
import { TOUCH_ENGINE_TOOLS } from "./gate.js";
import { at } from "./strings.js";
import { shell } from "../app.js";

const esc = (s) =>
  String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }));

const ICON = {
  back: '<path d="M15 6l-6 6 6 6"/>',
  undo: '<path d="M9 7H5v4"/><path d="M5 11a7 7 0 1 1 2 5"/>',
  redo: '<path d="M15 7h4v4"/><path d="M19 11a7 7 0 1 0-2 5"/>',
  more: '<circle cx="6" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="18" cy="12" r="1"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="M16 16l4 4"/>',
  pen: '<path d="M4 20l4-1 10-10-3-3L5 16l-1 4Z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
};

const svg = (name) => `<svg viewBox="0 0 24 24" class="ic" aria-hidden="true">${ICON[name]}</svg>`;

let root = null;
let el = {};
let frame = 0;
let resize = null;

export function initChrome() {
  const screen = document.querySelector("#screen-canvas");
  if (!screen) return null;
  if (document.querySelector("#android-chrome")) return el;

  const wrap = document.createElement("div");
  wrap.id = "android-chrome";
  wrap.innerHTML = `
    <header class="ach-top">
      <button class="ach-icon" data-ach="back" aria-label="${esc(t("menu.projects"))}">${svg("back")}</button>
      <div class="ach-mid">
        <button class="ach-name" data-ach="rename" dir="auto"></button>
        <button class="ach-pill" data-ach="status"></button>
        <span class="ach-save" data-state="saved" aria-hidden="true"><svg viewBox="0 0 24 24" class="ic"><path d="M5 12.5l4 4L19 7"/></svg></span>
      </div>
      <button class="ach-icon" data-ach="undo" aria-label="${esc(t("common.undo"))}">${svg("undo")}</button>
      <button class="ach-icon" data-ach="redo" aria-label="${esc(at("android.redo"))}">${svg("redo")}</button>
      <button class="ach-icon" data-ach="menu" aria-label="${esc(t("menu.more"))}">${svg("more")}</button>
    </header>

    <footer class="ach-bottom">
      <div class="ach-seg">
        <button class="ach-seg-btn is-active" data-ach="view:canvas">${esc(t("view.canvas"))}</button>
        <button class="ach-seg-btn" data-ach="view:script">${esc(t("view.script"))}</button>
      </div>
      <button class="ach-icon" data-ach="search" aria-label="${esc(t("tool.search"))}">${svg("search")}</button>
      <button class="ach-icon" data-ach="pen" aria-label="${esc(t("tool.pen"))}">${svg("pen")}</button>
      <button class="ach-add" data-ach="add">${svg("plus")}<span>${esc(at("android.add"))}</span></button>
    </footer>

    <div class="ach-sel" hidden></div>
    <div class="ach-connect" hidden>
      <span class="ach-connect-text">${esc(at("android.connect"))}</span>
      <button class="ach-connect-cancel" data-ach="connect-cancel">${esc(t("common.cancel"))}</button>
    </div>
    <div class="ach-multi" hidden></div>
    <div class="ach-resize" data-android-resize hidden></div>
    <p class="ach-empty" hidden></p>`;

  screen.append(wrap);
  root = wrap;
  el = {
    wrap,
    top: wrap.querySelector(".ach-top"),
    name: wrap.querySelector(".ach-name"),
    pill: wrap.querySelector(".ach-pill"),
    save: wrap.querySelector(".ach-save"),
    bottom: wrap.querySelector(".ach-bottom"),
    sel: wrap.querySelector(".ach-sel"),
    connect: wrap.querySelector(".ach-connect"),
    multi: wrap.querySelector(".ach-multi"),
    resize: wrap.querySelector(".ach-resize"),
    empty: wrap.querySelector(".ach-empty"),
  };

  wrap.addEventListener("click", onClick);
  store.onSaveState((status) => {
    el.save.dataset.state = status;
  });
  store.on(() => schedule());
  document.addEventListener("pointerup", schedule, true);
  document.addEventListener("bloom:locale", () => {
    paintChrome();
    repaintLabels();
  });
  modes.onChange = () => {
    paintModes();
    schedule();
  };
  initResize();
  paintChrome();
  schedule();
  return el;
}

export function paintChrome() {
  if (!el.name) return;
  const name = store.state.name || "";
  if (el.name.textContent !== name) el.name.textContent = name;
  const status = store.state.status || "Spark";
  el.pill.textContent = t(`status.${status}`);
  el.pill.dataset.status = status;
  el.bottom.querySelectorAll("[data-ach^='view:']").forEach((b) => b.classList.toggle("is-active", b.dataset.ach === "view:canvas"));
  const blank = store.state.cards.length + store.state.frames.length === 0;
  el.empty.hidden = !blank;
  if (blank && !el.empty.textContent) el.empty.textContent = at("android.tapToStart");
}

function repaintLabels() {
  el.sel?.querySelectorAll("[data-label]").forEach((b) => {
    b.textContent = b.dataset.label;
  });
}

const schedule = () => {
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    paintModes();
    placeResize();
  });
};

/* ───────────── selection / modes ───────────── */

function selectionIds() {
  return [...store.sel.cards];
}

function paintModes() {
  if (!root) return;
  const ids = selectionIds();
  const connect = modes.connect.active;
  const multi = modes.multi.active;

  el.connect.hidden = !connect;
  el.multi.hidden = !(multi && !connect);
  el.sel.hidden = connect || multi || !ids.length;

  if (multi && !connect) {
    el.multi.innerHTML = `<span class="ach-count">${esc(at("android.selectedCount", { n: ids.length }))}</span>
      <button class="ach-act" data-ach="group">${esc(t("ctx.group"))}</button>
      <button class="ach-act" data-ach="align-sheet">${esc(at("android.align"))}</button>
      <button class="ach-act is-danger" data-ach="delete">${esc(t("ctx.delete"))}</button>
      <button class="ach-act is-primary" data-ach="multi-done">${esc(t("common.done"))}</button>`;
  } else if (!connect && ids.length) {
    const one = ids.length === 1;
    el.sel.innerHTML = `
      <button class="ach-act" data-ach="edit">${esc(at("android.edit"))}</button>
      <button class="ach-act" data-ach="connect"${one ? "" : " disabled"}>${esc(at("android.connectAction"))}</button>
      <button class="ach-act" data-ach="duplicate">${esc(t("ctx.duplicate"))}</button>
      <button class="ach-act is-danger" data-ach="delete">${esc(t("ctx.delete"))}</button>
      <button class="ach-act" data-ach="more-sel">${esc(at("android.more"))}</button>`;
  }
}

/* ───────────── resize handle ───────────── */

function placeResize() {
  if (!el.resize) return;
  const ids = selectionIds();
  const card = ids.length === 1 && !modes.connect.active && !modes.multi.active ? store.cardById(ids[0]) : null;
  if (!card) {
    el.resize.hidden = true;
    return;
  }
  const vp = document.querySelector("#viewport");
  const r = vp.getBoundingClientRect();
  const v = store.state.viewport;
  const x = r.left + v.x + (card.x + card.w) * v.zoom;
  const y = r.top + v.y + (card.y + (card.h || 120)) * v.zoom;
  el.resize.hidden = x < r.left - 40 || x > r.right + 40 || y < r.top - 40 || y > r.bottom + 40;
  el.resize.style.transform = `translate(${Math.round(x - 24)}px, ${Math.round(y - 24)}px)`;
}

function initResize() {
  el.resize.addEventListener("pointerdown", (e) => {
    const ids = selectionIds();
    const card = ids.length === 1 ? store.cardById(ids[0]) : null;
    if (!card) return;
    e.preventDefault();
    e.stopPropagation();
    el.resize.setPointerCapture(e.pointerId);
    const zoom = store.state.viewport.zoom || 1;
    resize = { card, x: e.clientX, y: e.clientY, w: card.w, h: card.h || 0, zoom, ratio: card.h && card.w ? card.h / card.w : 0 };
  });
  el.resize.addEventListener("pointermove", (e) => {
    if (!resize) return;
    const dx = (e.clientX - resize.x) / resize.zoom;
    const w = Math.max(140, Math.round(resize.w + dx));
    resize.card.w = w;
    if (resize.card.type === "image" && resize.ratio) resize.card.h = Math.round(w * resize.ratio);
    engine.syncCards();
    placeResize();
  });
  const end = () => {
    if (!resize) return;
    store.commit("resize", { coalesce: true });
    resize = null;
  };
  el.resize.addEventListener("pointerup", end);
  el.resize.addEventListener("pointercancel", end);
}

/* ───────────── actions ───────────── */

function onClick(e) {
  const act = e.target.closest("[data-ach]")?.dataset.ach;
  if (!act) return;
  if (act === "back") return toProjects();
  if (act === "undo") {
    const label = store.undo();
    if (!label) toast({ text: t("toast.nothingToUndo") });
    return schedule();
  }
  if (act === "redo") {
    store.redo();
    return schedule();
  }
  if (act === "rename") return boardNameSheet();
  if (act === "status") return statusSheet();
  if (act === "menu") return overflowSheet();
  if (act === "view:canvas") return shell.goto("canvas");
  if (act === "view:script") return shell.goto("script");
  if (act === "search") return shell.openSearch();
  if (act === "pen") {
    // the pen bar also carries the eraser and the shapes; tapping Pen again returns to select
    const drawing = TOUCH_ENGINE_TOOLS.has(engine.getTool());
    shell.setTool(drawing ? "select" : "pen");
    document.body.classList.toggle("is-android-pen", !drawing);
    paintPen();
    return;
  }
  if (act === "add") return addSheet(lastWorldCentre(), null);
  if (act === "edit") {
    const ids = selectionIds();
    if (ids.length) openCardEditor(ids[0]);
    return;
  }
  if (act === "connect") {
    setConnect(selectionIds()[0] || null);
    return;
  }
  if (act === "connect-cancel") {
    setConnect(null);
    return;
  }
  if (act === "duplicate") {
    engine.duplicateSelection();
    return schedule();
  }
  if (act === "delete") {
    engine.deleteSelection();
    return schedule();
  }
  if (act === "group") {
    engine.groupIntoFrame();
    setMulti(false);
    return schedule();
  }
  if (act === "align-sheet") return alignSheet();
  if (act === "multi") {
    setMulti(true);
    return;
  }
  if (act === "multi-done") {
    setMulti(false);
    return;
  }
  if (act === "more-sel") return selectionMoreSheet();
}

function toProjects() {
  if (modes.connect.active) return setConnect(null);
  if (modes.multi.active) return setMulti(false);
  if (store.selectionCount()) {
    store.clearSelection();
    engine.syncCards();
    return schedule();
  }
  store.saveNow?.();
  shell.goto("start");
}

function lastWorldCentre() {
  const vp = document.querySelector("#viewport").getBoundingClientRect();
  return engine.toWorld(vp.left + vp.width / 2, vp.top + vp.height / 2);
}

function cardMenuEntries() {
  return store.STATUSES.map((s) => ({ label: t(`status.${s}`), value: s }));
}

export function openAdd(world) {
  addSheet(world, null);
}

function addSheet(world, parent) {
  const point = world || lastWorldCentre();
  const items = ADD_ITEMS.map(
    (item) =>
      `<button class="ach-grid-item" data-add="${item.type}">
        <span class="ach-grid-name">${esc(t(`type.${item.type}`))}</span>
      </button>`,
  ).join("");
  const body = `<div class="ach-grid">${items}</div>`;
  const sheet = openSheet({ title: at("android.addCard"), body });
  sheet.body.addEventListener("click", async (e) => {
    const type = e.target.closest("[data-add]")?.dataset.add;
    if (!type) return;
    closeSheet();
    try {
      if (type === "frame") engine.insertFrame(point);
      else if (type === "image") await import("../media.js").then((m) => m.pickImage(point));
      else engine.insertCard(type, point);
    } catch (err) {
      errorToast(String(err.message || err));
    }
    schedule();
  });
}

function boardNameSheet() {
  const body = `<div class="sh-stack">
    <input class="ed-input" id="ach-rename" dir="auto" type="text" value="${esc(store.state.name || "")}" aria-label="${esc(
      at("android.fBoardName"),
    )}" />
    <button class="sh-primary" data-rename-save>${esc(t("common.save"))}</button>
  </div>`;
  const sheet = openSheet({ title: at("android.fBoardName"), body });
  const input = sheet.body.querySelector("#ach-rename");
  input.focus();
  input.select();
  const save = async () => {
    const name = input.value.trim();
    closeSheet();
    if (!name || name === store.state.name) return;
    try {
      await store.renameProject(name);
      paintChrome();
    } catch (err) {
      errorToast(String(err.message || err));
    }
  };
  sheet.body.addEventListener("click", (e) => {
    if (e.target.closest("[data-rename-save]")) save();
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") save();
  });
}

function statusSheet() {
  const sheet = openSheet({ title: at("android.fStatus"), body: `<div class="sh-stack">${cardMenuEntries()
    .map(
      (s) =>
        `<button class="sh-row${s.value === store.state.status ? " is-active" : ""}" data-set-status="${s.value}">${esc(s.label)}</button>`,
    )
    .join("")}</div>` });
  sheet.body.addEventListener("click", async (e) => {
    const next = e.target.closest("[data-set-status]")?.dataset.setStatus;
    if (!next) return;
    closeSheet();
    try {
      await store.setStatus(next);
      paintChrome();
    } catch (err) {
      errorToast(String(err.message || err));
    }
  });
}

function overflowSheet() {
  const body = `<div class="sh-stack">
    <button class="sh-row" data-ach-menu="fit">${esc(at("android.fit"))}</button>
    <button class="sh-row" data-ach-menu="history">${esc(t("menu.history"))}</button>
    <button class="sh-row" data-ach-menu="export">${esc(t("menu.exportBloom"))}</button>
    <button class="sh-row" data-ach-menu="settings">${esc(t("menu.settings"))}</button>
    <button class="sh-row" data-ach-menu="language">${esc(t("menu.language"))}</button>
  </div>`;
  const sheet = openSheet({ title: t("menu.more"), body });
  sheet.body.addEventListener("click", async (e) => {
    const act = e.target.closest("[data-ach-menu]")?.dataset.achMenu;
    if (!act) return;
    closeSheet();
    if (act === "fit") engine.fitAll();
    else if (act === "history") toggleHistory();
    else if (act === "export") await shell.exportCurrentBloom();
    else if (act === "settings") shell.openSettings();
    else if (act === "language") shell.switchLocale();
  });
}

function alignSheet() {
  const kinds = [
    ["left", t("ctx.alignLeft")],
    ["center", t("ctx.alignCenter")],
    ["top", t("ctx.alignTop")],
    ["middle", t("ctx.alignMiddle")],
  ];
  const body = `<div class="sh-stack"><div class="sh-move">${kinds
    .map(([k, label]) => `<button class="sh-chip" data-align="${k}">${esc(label)}</button>`)
    .join("")}</div></div>`;
  const sheet = openSheet({ title: at("android.align"), body });
  sheet.body.addEventListener("click", (e) => {
    const kind = e.target.closest("[data-align]")?.dataset.align;
    if (!kind) return;
    engine.align(kind);
    closeSheet();
    schedule();
  });
}

function selectionMoreSheet() {
  const ids = selectionIds();
  const frames = [...store.sel.frames];
  const body = `<div class="sh-stack">
    <button class="sh-row" data-sel-more="front">${esc(at("android.front"))}</button>
    <button class="sh-row" data-sel-more="back">${esc(at("android.back"))}</button>
    <button class="sh-row" data-sel-more="multi">${esc(at("android.selectMultiple"))}</button>
    ${ids.length === 1 ? `<button class="sh-row" data-sel-more="image">${esc(t("ctx.setImage"))}</button>` : ""}
    ${ids.length === 1 ? `<button class="sh-row" data-sel-more="script">${esc(t("ctx.makeScript"))}</button>` : ""}
    ${frames.length ? `<button class="sh-row" data-sel-more="frame-name">${esc(t("ctx.editLabel"))}</button>` : ""}
  </div>`;
  const sheet = openSheet({ title: t("menu.more"), body });
  sheet.body.addEventListener("click", async (e) => {
    const act = e.target.closest("[data-sel-more]")?.dataset.selMore;
    if (!act) return;
    closeSheet();
    if (act === "front") engine.zOrder("front");
    else if (act === "back") engine.zOrder("back");
    else if (act === "multi") setMulti(true);
    else if (act === "image") {
      const card = store.cardById(ids[0]);
      const media = await import("../media.js");
      if (card) media.pickImage({ x: card.x, y: card.y });
    } else if (act === "script") {
      const script = await import("../script.js");
      script.appendToPath(ids[0]);
    } else if (act === "frame-name") {
      const frame = store.frameById(frames[0]);
      if (frame) frameLabelSheet(frame);
    }
    schedule();
  });
}

function frameLabelSheet(frame) {
  const body = `<div class="sh-stack">
    <input class="ed-input" id="ach-frame-label" dir="auto" type="text" value="${esc(frame.label || "")}" />
    <button class="sh-primary" data-frame-save>${esc(t("common.save"))}</button>
  </div>`;
  const sheet = openSheet({ title: t("ctx.editLabel"), body });
  const input = sheet.body.querySelector("#ach-frame-label");
  input.focus();
  input.select();
  sheet.body.addEventListener("click", (e) => {
    if (!e.target.closest("[data-frame-save]")) return;
    frame.label = input.value;
    closeSheet();
    store.commit("frame-label", { coalesce: true });
    engine.syncFrames();
  });
}

/* ───────────── pen bar ───────────── */

function paintPen() {
  const bar = document.querySelector("#penbar");
  if (!bar) return;
  bar.classList.toggle("is-android", document.body.classList.contains("is-android-pen"));
}
