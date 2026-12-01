// Bloom — Android script view: one column, real scrolling, tap a block to edit it in
// the sheet, explicit add/delete, attached cards collapsed under the block.

import * as store from "../store.js";
import { t, localizeDigits } from "../i18n.js";
import { errorToast } from "../overlay.js";
import { openSheet, closeSheet } from "./sheets.js";
import { openCardEditor } from "./editor.js";
import { createBlockAfter, removeBlock, appendToPath, openTeleprompter, exportScript } from "../script.js";
import { at } from "./strings.js";

const esc = (s) =>
  String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

let host = null;
let mounted = false;

export function initScriptView() {
  const screen = document.querySelector("#screen-script");
  if (!screen) return null;
  let el = document.querySelector("#android-script");
  if (!el) {
    el = document.createElement("div");
    el.className = "ascr";
    el.id = "android-script";
    el.innerHTML = `
      <header class="ascr-head">
        <button class="ah-icon" data-scr-act="back" aria-label="${t("view.canvas")}">
          <svg viewBox="0 0 24 24" class="ic" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>
        </button>
        <div class="ascr-titles">
          <h1 class="ascr-title" id="ascr-title" dir="auto"></h1>
          <p class="ascr-stats" id="ascr-stats"></p>
        </div>
      </header>
      <div class="ascr-body" id="ascr-body"></div>
      <footer class="ascr-bar">
        <button class="ascr-btn" data-scr-act="export">${esc(t("script.export"))}</button>
        <button class="ascr-btn is-accent" data-scr-act="tele">${esc(t("script.teleprompter"))}</button>
      </footer>`;
    screen.append(el);
    el.addEventListener("click", onClick);
    store.on(() => {
      if (!screen.hidden) schedule();
    });
  }
  host = el;
  mounted = true;
  return el;
}

let frame = 0;
const schedule = () => {
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    paintScript();
  });
};

export function paintScript() {
  if (!mounted || !host) return;
  const { blocks, warnings, offPath } = store.walkScript();
  const totals = store.scriptTotals();
  host.querySelector("#ascr-title").textContent = store.state.name || "";
  host.querySelector("#ascr-stats").textContent =
    t(totals.blocks === 1 ? "script.statsOne" : "script.stats", {
      blocks: totals.blocks,
      words: totals.words,
      time: localizeDigits(store.clock(totals.seconds)),
      wpm: store.state.wpm,
    }) + (warnings.length ? ` · ${warnings.join(" ")}` : "");

  let section = 0;
  const rows = blocks.map(({ card, attached }) => {
    const isHook = card.type === "hook";
    if (!isHook) section++;
    const label = isHook ? t("script.hook") : t("script.section", { n: section });
    const minis = attached.length
      ? `<details class="ascr-minis">
          <summary>${esc(at("android.attached", { n: attached.length }))}</summary>
          ${attached
            .map(
              (a) => `<button class="ascr-mini" data-mini="${a.id}">
                <span class="ascr-mini-type">${esc(t(`type.${a.type}`))}</span>
                <span class="ascr-mini-text" dir="auto">${esc(miniText(a))}</span>
              </button>`,
            )
            .join("")}
        </details>`
      : "";
    return `<article class="ascr-block${isHook ? " is-hook" : ""}" data-block="${card.id}">
      <div class="ascr-block-head">
        <span class="ascr-label">${esc(label)}</span>
        <span class="ascr-words">${esc(at("android.words", { n: store.words(card.text) }))}</span>
      </div>
      <p class="ascr-text" dir="auto">${esc(card.text)}</p>
      ${minis}
      <div class="ascr-block-acts">
        <button class="ascr-mini-act" data-add="${card.id}">${esc(at("android.addBlock"))}</button>
        <button class="ascr-mini-act is-danger" data-del="${card.id}">${esc(at("android.deleteBlock"))}</button>
      </div>
    </article>`;
  });

  const off = offPath.length
    ? `<div class="ascr-off">
        <div class="ascr-off-head">${esc(t("script.offPath", { n: offPath.length }))}</div>
        ${offPath
          .map(
            (c) => `<div class="ascr-off-row">
              <span class="ascr-off-text" dir="auto">${esc(String(c.text || "").slice(0, 60))}</span>
              <button class="ascr-mini-act" data-path="${c.id}">${esc(t("script.addToPath"))}</button>
            </div>`,
          )
          .join("")}
      </div>`
    : "";

  host.querySelector("#ascr-body").innerHTML =
    (rows.length ? rows.join("") : `<p class="ascr-empty">${esc(at("android.noBlocks"))}</p>`) + off;
}

function miniText(card) {
  if (card.type === "titles") return card.items?.find((i) => i.id === card.chosen)?.text || "";
  if (card.type === "idea") return card.title || "";
  if (card.type === "source") return card.title || card.url || "";
  return card.text || "";
}

function onClick(e) {
  const act = e.target.closest("[data-scr-act]")?.dataset.scrAct;
  if (act === "back") {
    document.querySelector('.tr [data-view="canvas"], [data-view="canvas"]')?.click();
    return;
  }
  if (act === "tele") {
    openTeleprompter();
    return;
  }
  if (act === "export") {
    const sheet = openSheet({
      title: t("script.export"),
      body: `<div class="sh-stack">
        <button class="sh-row" data-kind="md">${esc(t("script.exportMd"))}</button>
        <button class="sh-row" data-kind="txt">${esc(t("script.exportTxt"))}</button>
        <button class="sh-row" data-kind="copy">${esc(t("script.copy"))}</button>
      </div>`,
    });
    sheet.body.addEventListener("click", async (ev) => {
      const kind = ev.target.closest("[data-kind]")?.dataset.kind;
      if (!kind) return;
      closeSheet();
      try {
        await exportScript(kind);
      } catch (err) {
        errorToast(String(err.message || err));
      }
    });
    return;
  }

  const mini = e.target.closest("[data-mini]");
  if (mini) {
    openCardEditor(mini.dataset.mini);
    return;
  }
  const add = e.target.closest("[data-add]");
  if (add) {
    const card = store.cardById(add.dataset.add);
    if (card) createBlockAfter(card);
    return;
  }
  const del = e.target.closest("[data-del]");
  if (del) {
    const card = store.cardById(del.dataset.del);
    if (card) removeBlock(card);
    return;
  }
  const path = e.target.closest("[data-path]");
  if (path) {
    appendToPath(path.dataset.path);
    return;
  }
  const block = e.target.closest("[data-block]");
  if (block) openCardEditor(block.dataset.block);
}
