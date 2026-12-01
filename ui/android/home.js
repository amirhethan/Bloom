// Bloom — Android home: the projects list, the sticky capture bar and the per-board sheet.
// Its own DOM, mounted inside #screen-start; the desktop .start-page is hidden by android.css.

import * as store from "../store.js";
import { t, num } from "../i18n.js";
import { toast, errorToast } from "../overlay.js";
import { openSheet, closeSheet } from "./sheets.js";
import { deleteProject, renameProject, duplicateProject, newBoard, quickSpark, pickTemplate, exportBloom, importBloom } from "../projects.js";
import { at } from "./strings.js";
import { shell } from "../app.js";

const $ = (s, root = document) => root.querySelector(s);
const escapeHtml = (s) =>
  String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

const ui = { filter: "All", query: "", view: "list", sort: "edited", rows: [] };
let mounted = false;
let home = null;

const FILTERS = () => ["All", ...store.STATUSES, "Archived", "Trash"];
const chipLabel = (f) =>
  f === "All" ? t("projects.all") : f === "Archived" ? t("projects.archived") : f === "Trash" ? t("projects.trash") : t(`status.${f}`);

const ago = (ms) => {
  if (!ms) return t("projects.justNow");
  const mins = Math.max(0, Math.round((Date.now() - ms) / 60000));
  if (mins < 1) return t("projects.justNow");
  if (mins < 60) return t("projects.minAgo", { n: mins });
  const hours = Math.round(mins / 60);
  if (hours < 24) return t("projects.hoursAgo", { n: hours });
  const days = Math.round(hours / 24);
  return t(days === 1 ? "projects.dayAgo" : "projects.daysAgo", { n: days });
};

/* ───────────── mount ───────────── */

export function initHome() {
  if (mounted) {
    paintHome();
    return home;
  }
  const screen = $("#screen-start");
  if (!screen) return null;
  const el = document.createElement("div");
  el.className = "ah";
  el.id = "android-home";
  el.innerHTML = `
    <header class="ah-head">
      <span class="ah-brand">Bloom</span>
      <button class="ah-icon" data-home-act="search" aria-label="${t("tool.search")}">
        <svg viewBox="0 0 24 24" class="ic" aria-hidden="true"><circle cx="11" cy="11" r="6"/><path d="M16 16l4 4"/></svg>
      </button>
      <button class="ah-icon" data-home-act="menu" aria-label="${t("tool.more")}">
        <svg viewBox="0 0 24 24" class="ic" aria-hidden="true"><circle cx="6" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="18" cy="12" r="1"/></svg>
      </button>
    </header>
    <div class="ah-search" hidden>
      <input class="ah-input" id="ah-query" dir="auto" type="search" placeholder="${at("android.searchBoard")}"
             aria-label="${at("android.searchBoard")}" />
    </div>
    <div class="ah-chips" id="ah-chips" role="tablist"></div>
    <div class="ah-list" id="ah-list"></div>
    <form class="ah-capture" id="ah-capture">
      <input class="ah-input" id="ah-capture-input" dir="auto" placeholder="${at("android.captureHint")}"
             aria-label="${at("android.captureHint")}" enterkeyhint="done" autocomplete="off" />
      <button class="ah-send" type="submit" aria-label="${at("android.add")}">
        <svg viewBox="0 0 24 24" class="ic" aria-hidden="true"><path d="M4 12h14M13 6l6 6-6 6"/></svg>
      </button>
    </form>`;
  screen.append(el);
  home = { el };

  el.addEventListener("click", onClick);
  wireLongPress(el);
  $("#ah-capture", el).addEventListener("submit", onCapture);
  $("#ah-query", el).addEventListener("input", (e) => {
    ui.query = e.target.value;
    paintList();
  });

  document.addEventListener("bloom:projects-changed", paintHome);
  document.addEventListener("bloom:locale", paintHome);
  mounted = true;
  paintHome();
  return home;
}

/* ───────────── render ───────────── */

export async function paintHome() {
  if (!home) return;
  ui.rows = await store.listProjects(true).catch(() => []);
  paintChips();
  paintList();
}

function paintChips() {
  const host = $("#ah-chips");
  host.innerHTML = FILTERS()
    .map(
      (f) =>
        `<button class="ah-chip${f === ui.filter ? " is-active" : ""}" data-filter="${f}" role="tab" aria-selected="${
          f === ui.filter ? "true" : "false"
        }">${escapeHtml(chipLabel(f))}</button>`,
    )
    .join("");
}

function visibleRows() {
  let rows = ui.rows.slice();
  if (ui.filter === "Trash") rows = rows.filter((p) => p.deletedAt);
  else if (ui.filter === "Archived") rows = rows.filter((p) => p.archived && !p.deletedAt);
  else rows = rows.filter((p) => !p.deletedAt && (ui.filter === "All" || p.status === ui.filter));
  if (ui.query.trim()) {
    const q = ui.query.toLowerCase();
    rows = rows.filter((p) => `${p.name} ${p.tags || ""}`.toLowerCase().includes(q));
  }
  rows.sort((a, b) => (ui.sort === "name" ? a.name.localeCompare(b.name) : b.updatedAt - a.updatedAt));
  return rows;
}

function paintList() {
  const host = $("#ah-list");
  const rows = visibleRows();
  host.classList.toggle("is-board", ui.view === "board");
  if (!rows.length) {
    host.innerHTML = `<p class="ah-empty">${escapeHtml(at(ui.filter === "All" && !ui.query ? "android.empty" : "android.emptyFilter"))}</p>`;
    return;
  }
  host.innerHTML = ui.view === "board" ? boardMarkup(rows) : rows.map(rowMarkup).join("");
}

function rowMarkup(p) {
  return `<button class="ah-row${p.id === store.state.projectId ? " is-current" : ""}${p.deletedAt ? " is-trashed" : ""}"
      data-board="${p.id}" ${p.deletedAt ? 'data-trashed="1"' : ""}>
    <span class="ah-row-name" dir="auto">${escapeHtml(p.name)}${
      p.archived ? ` <span class="ah-flag">${t("projects.archivedFlag")}</span>` : ""
    }</span>
    <span class="ah-pill${p.status === "Spark" ? " is-spark" : ""}">${escapeHtml(t(`status.${p.status}`))}</span>
    <span class="ah-row-meta">${escapeHtml(
      `${p.cardCount === 1 ? t("projects.cardOne", { n: p.cardCount }) : t("projects.cards", { n: p.cardCount })} · ${ago(p.updatedAt)}`,
    )}</span>
    <span class="ah-row-more" data-board-more="${p.id}" role="button" aria-label="${t("menu.more")}">⋯</span>
  </button>`;
}

// swipeable columns; status changes go through the board sheet, never drag-and-drop
function boardMarkup(rows) {
  return store.STATUSES.map((status) => {
    const col = rows.filter((p) => p.status === status);
    return `<section class="ah-col">
      <h3 class="ah-col-head"><span>${escapeHtml(t(`status.${status}`))}</span><span class="ah-count">${num(col.length)}</span></h3>
      ${col
        .map(
          (p) => `<button class="ah-bcard" data-board="${p.id}">
            <span class="ah-bcard-name" dir="auto">${escapeHtml(p.name)}</span>
            <span class="ah-bcard-meta">${escapeHtml(
              `${p.cardCount === 1 ? t("projects.cardOne", { n: p.cardCount }) : t("projects.cards", { n: p.cardCount })} · ${ago(p.updatedAt)}`,
            )}</span>
          </button>`,
        )
        .join("") || `<p class="ah-col-empty">${t("projects.drop")}</p>`}
    </section>`;
  }).join("");
}

/* ───────────── events ───────────── */

function onClick(e) {
  const filter = e.target.closest("[data-filter]");
  if (filter) {
    ui.filter = filter.dataset.filter;
    paintChips();
    paintList();
    return;
  }
  const act = e.target.closest("[data-home-act]")?.dataset.homeAct;
  if (act === "search") {
    const bar = $(".ah-search", home.el);
    bar.hidden = !bar.hidden;
    if (!bar.hidden) $("#ah-query", home.el).focus();
    else {
      ui.query = "";
      $("#ah-query", home.el).value = "";
      paintList();
    }
    return;
  }
  if (act === "menu") return homeMenu();

  const more = e.target.closest("[data-board-more]");
  if (more) {
    e.preventDefault();
    e.stopPropagation();
    const p = ui.rows.find((r) => r.id === more.dataset.boardMore);
    if (p) boardSheet(p);
    return;
  }
  const row = e.target.closest("[data-board]");
  if (!row || row.dataset.suppress === "1") return;
  const p = ui.rows.find((r) => r.id === row.dataset.board);
  if (p) boardSheet(p);
}

// long-press anywhere on a row is the same sheet
function wireLongPress(root) {
  let timer = 0;
  let target = null;
  const clear = () => {
    clearTimeout(timer);
    target = null;
  };
  root.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse") return;
    const row = e.target.closest("[data-board]");
    if (!row) return;
    target = row;
    timer = setTimeout(() => {
      const p = ui.rows.find((r) => r.id === row.dataset.board);
      row.dataset.suppress = "1";
      setTimeout(() => delete row.dataset.suppress, 400);
      navigator.vibrate?.(10);
      if (p) boardSheet(p);
      target = null;
    }, 450);
  });
  root.addEventListener("pointerup", clear);
  root.addEventListener("pointercancel", clear);
  root.addEventListener("pointermove", (e) => {
    if (!target) return;
    if (!root._lpStart) root._lpStart = { x: e.clientX, y: e.clientY };
    if (Math.abs(e.clientX - root._lpStart.x) + Math.abs(e.clientY - root._lpStart.y) > 8) clear();
  });
  root.addEventListener(
    "pointerdown",
    (e) => {
      root._lpStart = { x: e.clientX, y: e.clientY };
    },
    { capture: true },
  );
}

async function onCapture(e) {
  e.preventDefault();
  const input = $("#ah-capture-input", home.el);
  const text = input.value.trim();
  if (!text) return;
  try {
    await quickSpark(text);
    input.value = "";
    input.focus(); // the field stays hot: idea in, keep typing
  } catch (err) {
    errorToast(String(err.message || err));
  }
  paintHome();
}

/* ───────────── sheets ───────────── */

function sheetRow(act, label, extra = "") {
  return `<button class="sh-row" data-sheet-act="${act}">${escapeHtml(label)}${extra}</button>`;
}

function boardSheet(p) {
  const trashed = Boolean(p.deletedAt);
  const body = `<div class="sh-stack">
    <button class="sh-primary" data-sheet-act="open">${escapeHtml(t("menu.open"))}</button>
    ${
      trashed
        ? sheetRow("restore", t("menu.restoreTrash")) + sheetRow("purge", t("menu.deleteForever"))
        : `<div class="sh-label">${escapeHtml(at("android.moveTo"))}</div>
           <div class="sh-move">${store.STATUSES.map(
             (s) =>
               `<button class="sh-chip${s === p.status ? " is-active" : ""}" data-sheet-act="status:${s}">${escapeHtml(t(`status.${s}`))}</button>`,
           ).join("")}</div>
           ${sheetRow("rename", t("projects.rename"))}
           ${sheetRow("duplicate", t("menu.duplicate"))}
           ${sheetRow("export", t("menu.exportBloom"))}
           ${sheetRow("archive", p.archived ? t("menu.restoreTrash") : t("menu.archive"))}
           ${sheetRow("trash", t("menu.trash"))}`
    }
  </div>`;
  const sheet = openSheet({ title: p.name, body });
  sheet.body.addEventListener("click", async (e) => {
    const act = e.target.closest("[data-sheet-act]")?.dataset.sheetAct;
    if (!act) return;
    closeSheet();
    try {
      if (act === "open" && !p.deletedAt) await shell.openBoard(p.id);
      else if (act.startsWith("status:")) {
        await store.invoke("set_project_status", { id: p.id, status: act.slice(7) });
        toast({ text: t("toast.settingsSaved") });
      } else if (act === "rename") await renameProject(p);
      else if (act === "duplicate") await duplicateProject(p);
      else if (act === "export") await exportBloom(p);
      else if (act === "archive") {
        await store.invoke("archive_project", { id: p.id, archived: !p.archived });
      } else if (act === "trash") await deleteProject(p.id);
      else if (act === "restore") await store.invoke("restore_project", { id: p.id });
      else if (act === "purge") {
        await store.invoke("purge_project", { id: p.id });
        toast({ text: t("toast.boardsPurged", { n: 1 }) });
      }
    } catch (err) {
      errorToast(String(err.message || err));
    }
    paintHome();
  });
}

function homeMenu() {
  const viewRow = `<div class="sh-label">${escapeHtml(at("android.listView"))} / ${escapeHtml(at("android.boardView"))}</div>
    <div class="sh-move">
      <button class="sh-chip${ui.view === "list" ? " is-active" : ""}" data-home-menu="view:list">${escapeHtml(at("android.listView"))}</button>
      <button class="sh-chip${ui.view === "board" ? " is-active" : ""}" data-home-menu="view:board">${escapeHtml(at("android.boardView"))}</button>
    </div>`;
  const body = `<div class="sh-stack">
    ${viewRow}
    <div class="sh-label">${escapeHtml(t("projects.sort"))}</div>
    <div class="sh-move">
      <button class="sh-chip${ui.sort === "edited" ? " is-active" : ""}" data-home-menu="sort:edited">${escapeHtml(t("projects.sortEdited"))}</button>
      <button class="sh-chip${ui.sort === "name" ? " is-active" : ""}" data-home-menu="sort:name">${escapeHtml(t("projects.sortName"))}</button>
    </div>
    ${sheetRow("new", t("projects.new"))}
    ${sheetRow("import", t("menu.import"))}
    ${sheetRow("settings", t("menu.settings"))}
    ${sheetRow("language", t("menu.language"))}
  </div>`;
  const sheet = openSheet({ title: t("app.projects"), body });
  sheet.body.addEventListener("click", async (e) => {
    const act = e.target.closest("[data-home-menu]")?.dataset.homeMenu;
    if (!act) return;
    if (act.startsWith("view:")) {
      ui.view = act.slice(5);
      paintList();
      sheet.body.querySelectorAll("[data-home-menu^='view:']").forEach((b) => b.classList.toggle("is-active", b.dataset.homeMenu === act));
      return;
    }
    if (act.startsWith("sort:")) {
      ui.sort = act.slice(5);
      paintList();
      sheet.body.querySelectorAll("[data-home-menu^='sort:']").forEach((b) => b.classList.toggle("is-active", b.dataset.homeMenu === act));
      return;
    }
    closeSheet();
    if (act === "new") await pickTemplate();
    else if (act === "import") await importBloom((id) => shell.openBoard(id));
    else if (act === "settings") shell.openSettings();
    else if (act === "language") shell.switchLocale();
    paintHome();
  });
}

// the new-board template modal hands the choice back through this event
document.addEventListener("bloom:new-board", async (e) => {
  const id = e.detail;
  if (!id) return;
  try {
    const created = await newBoard(id, () => {});
    if (created) await shell.openBoard(created.id);
  } catch (err) {
    errorToast(String(err.message || err));
  }
  paintHome();
});
