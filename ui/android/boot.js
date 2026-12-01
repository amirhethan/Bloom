// Bloom — Android entry. Imported dynamically from app.js only when the platform gate is
// true, so nothing below runs on the desktop and the PC app keeps its own chrome.
//
// Phase 1 owns: the scoped stylesheet, viewport insets, Back, sheets/dialog sizing and the
// removal of desktop-only entries. Gestures, home and the card editor land in later phases.

import { initBack, syncBack } from "./back.js";
import { closeAllSheets, sheetOpen } from "./sheets.js";
import { closeMenu, menu, menuOpen, modalOpen } from "../overlay.js";
import { closePalette, paletteOpen } from "../palette.js";
import { historyOpen, toggleHistory } from "../history.js";
import { aiOpen, toggleAi } from "../ai.js";
import { t } from "../i18n.js";
import { shell } from "../app.js";
import * as engine from "../engine.js";
import * as store from "../store.js";
import { initHome, paintHome } from "./home.js";
import { initChrome, paintChrome, openAdd } from "./chrome.js";
import { initGestures } from "./gestures.js";
import { initScriptView, paintScript } from "./scriptview.js";
import { openCardEditor } from "./editor.js";
import { modes, setConnect, setMulti } from "./modes.js";
import { at } from "./strings.js";
import { toast } from "../overlay.js";

const $ = (s) => document.querySelector(s);
const open = (sel) => {
  const el = $(sel);
  return Boolean(el) && !el.hidden;
};
const screenIs = (name) => open(`#screen-${name}`);

// Screen Wake Lock is optional: a WebView without it just dims as usual.
let wake = null;
async function syncWake() {
  const want = Boolean(document.querySelector(".prompter")) && document.visibilityState === "visible";
  try {
    if (want && !wake && navigator.wakeLock?.request) {
      wake = await navigator.wakeLock.request("screen");
      wake.addEventListener?.("release", () => {
        wake = null;
      });
    } else if (!want) {
      releaseWake();
    }
  } catch {
    wake = null;
  }
}

function releaseWake() {
  try {
    wake?.release?.();
  } catch {
    /* the lock is already gone */
  }
  wake = null;
}


const WATCHED = ["#modal-root", "#menu", "#cmdbar", "#history-drawer", "#ai-drawer", "#hints"];

/* ───────────── Back ───────────── */

async function consumeBack() {
  if (modalOpen()) {
    closeAllSheets();
    return true;
  }
  if (menuOpen()) {
    closeMenu();
    return true;
  }
  const prompter = $('.prompter [data-tp="close"]');
  if (prompter) {
    prompter.click();
    return true;
  }
  if (paletteOpen()) {
    closePalette();
    return true;
  }
  if (historyOpen()) {
    toggleHistory(false);
    return true;
  }
  if (aiOpen()) {
    toggleAi(false);
    return true;
  }
  if (open("#hints")) {
    $("#hints .hint-skip")?.click();
    return true;
  }
  // an active mode comes before the selection, the selection before the screen
  if (modes.connect.active) {
    setConnect(null);
    return true;
  }
  if (modes.multi.active) {
    setMulti(false);
    return true;
  }
  if (engine.getTool() !== "select") {
    engine.setTool("select");
    document.body.classList.remove("is-android-pen");
    return true;
  }
  if (store.selectionCount()) {
    store.clearSelection();
    engine.syncCards();
    return true;
  }
  if (screenIs("script")) {
    shell.goto("canvas");
    return true;
  }
  if (screenIs("canvas")) {
    await shell.store.saveNow?.();
    shell.goto("start");
    return true;
  }
  return false;
}

// Back must be held only while it has something to do: at the Projects root the listener
// has to be gone, or a registered handler swallows the press and the app never closes.
function backCaptures() {
  return (
    modalOpen() ||
    menuOpen() ||
    paletteOpen() ||
    historyOpen() ||
    aiOpen() ||
    Boolean($(".prompter")) ||
    open("#hints") ||
    modes.connect.active ||
    modes.multi.active ||
    engine.getTool() !== "select" ||
    store.selectionCount() > 0 ||
    !screenIs("start")
  );
}

/* ───────────── More menu ───────────── */

function androidMoreMenu(anchor) {
  const rect = anchor.getBoundingClientRect();
  return menu(rect.left, rect.bottom + 8, [
    { label: t("menu.projects"), run: () => shell.goto("start") },
    { label: t("menu.history"), run: () => toggleHistory(true) },
    { separator: true },
    { label: t("menu.import"), run: () => $("#import-bloom").click() },
    { label: t("menu.export"), run: () => shell.exportCurrentBloom() },
    { label: t("menu.exportScript"), run: () => shell.exportScript("md") },
    { separator: true },
    { label: t("menu.settings"), run: () => shell.openSettings() },
    { label: t("menu.language"), run: () => shell.switchLocale() },
    { label: t("menu.about"), run: () => shell.about() },
  ]);
}

/* ───────────── boot ───────────── */

// The desktop tour points at toolbars, the minimap and keyboard shortcuts; none of that
// exists on a phone, and the open dialog swallows every canvas touch. One tap-level line.
function replaceDesktopTour() {
  const host = $("#hints");
  if (!host || host.hidden) return;
  host.hidden = true;
  host.innerHTML = "";
  store.saveSettings?.({ hintsSeen: true });
  toast({ text: at("android.touchHint") });
}

export function initAndroid() {
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = new URL("./android.css", import.meta.url).href;
  document.head.append(link);

  const meta = document.querySelector('meta[name="viewport"]');
  if (meta && !/viewport-fit/.test(meta.content)) meta.setAttribute("content", `${meta.content}, viewport-fit=cover`);

  window.__bloomAndroidMenu = androidMoreMenu;
  initBack({ onBack: consumeBack, shouldCapture: backCaptures });

  initHome();
  initChrome();
  initScriptView();
  initGestures({
    openAdd: (world) => openAdd(world),
    editCard: (id) => openCardEditor(id),
    onSelection: () => syncBack(),
  });
  replaceDesktopTour();

  // modes change Back's duty as well as the bars
  const modeHook = modes.onChange;
  modes.onChange = () => {
    modeHook();
    syncBack();
  };

  // Every "is something open" signal lives in a hidden attribute, so one observer keeps
  // Back registration in step with the UI instead of a hook at each open/close site.
  const observer = new MutationObserver(() => {
    syncBack();
    if (!screenIs("start")) paintChrome();
    if (screenIs("script")) paintScript();
  });
  for (const sel of WATCHED) {
    const el = $(sel);
    if (el) observer.observe(el, { attributes: true, attributeFilter: ["hidden"] });
  }
  for (const id of ["start", "canvas", "script"]) {
    const el = $(`#screen-${id}`);
    if (el) observer.observe(el, { attributes: true, attributeFilter: ["hidden"] });
  }
  observer.observe(document.body, { childList: true }); // the teleprompter is added and removed
  syncBack();
  store.on(() => syncBack());
  document.addEventListener("bloom:locale", () => {
    paintHome();
    paintChrome();
    paintScript();
  });

  // the teleprompter is a reading task: hold the screen awake while it is on screen
  new MutationObserver(syncWake).observe(document.body, { childList: true });

  // Android may kill the process without firing beforeunload.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") shell.store.saveNow?.();
    syncWake();
  });
  window.addEventListener("pagehide", () => {
    shell.store.saveNow?.();
    releaseWake();
  });

  window.__bloomAndroid = { consumeBack, backCaptures, syncBack, sheetOpen, paintHome, paintChrome, paintScript };
}
