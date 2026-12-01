// Bloom — Android card editor. Typing happens in a full-height sheet, never on the
// zoomed canvas: same card properties, plain-text inputs, one coalesced commit.

import * as store from "../store.js";
import { t } from "../i18n.js";
import { openSheet, closeSheet } from "./sheets.js";
import { syncCards } from "../engine.js";
import { setCardImage } from "../media.js";
import { renderScript } from "../script.js";
import { at } from "./strings.js";

const esc = (s) =>
  String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

export const editorOpen = () => Boolean(document.querySelector("#android-editor-open"));

let cleanupKeyboard = null;

/* Keep the focused field and the Done row above the on-screen keyboard. */
function watchKeyboard(cardEl, inputsBox) {
  const vv = window.visualViewport;
  if (!vv) return () => {};
  const apply = () => {
    const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
    cardEl.style.setProperty("--kb", `${Math.round(kb)}px`);
    cardEl.classList.toggle("is-keyboard", kb > 80);
    inputsBox.style.paddingBottom = kb > 80 ? "calc(var(--kb) + 8px)" : "";
  };
  apply();
  vv.addEventListener("resize", apply);
  vv.addEventListener("scroll", apply);
  return () => {
    vv.removeEventListener("resize", apply);
    vv.removeEventListener("scroll", apply);
    cardEl.style.removeProperty("--kb");
    cardEl.classList.remove("is-keyboard");
  };
}

export function openCardEditor(cardOrId) {
  const card = typeof cardOrId === "string" ? store.cardById(cardOrId) : cardOrId;
  if (!card) return null;
  cleanupKeyboard?.();
  const label = t(`type.${card.type}`);
  const sheet = openSheet({ title: label, body: fieldsMarkup(card), full: true });
  sheet.card?.setAttribute("id", "android-editor-open");
  const inputs = sheet.body;
  const touched = () => {
    if (card.placeholder) delete card.placeholder;
  };
  const changed = () => {
    touched();
    store.commit("edit", { coalesce: true });
    syncCards();
    if (card.type === "script") renderScript();
  };

  inputs.addEventListener("input", (e) => {
    const el = e.target;
    const key = el.dataset.field;
    if (!key) return;
    if (el.dataset.item) {
      const item = card.items?.find((i) => i.id === el.dataset.item);
      if (!item) return;
      item.text = el.value;
    } else card[key] = el.value;
    if (key === "text" && el.dataset.count) {
      const box = inputs.querySelector(`[data-count-for="${el.dataset.count}"]`);
      if (box) box.textContent = at("android.words", { n: store.words(el.value) });
    }
    changed();
  });

  // plain text only: strip formatting on paste
  inputs.addEventListener("paste", (e) => {
    const el = e.target;
    if (!el.dataset.field) return;
    e.preventDefault();
    const text = e.clipboardData?.getData("text/plain") ?? "";
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? start;
    el.value = el.value.slice(0, start) + text + el.value.slice(end);
    el.selectionStart = el.selectionEnd = start + text.length;
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });

  inputs.addEventListener("click", async (e) => {
    const act = e.target.closest("[data-ed-act]")?.dataset.edAct;
    if (!act) return;
    if (act === "style") {
      card.style = e.target.closest("[data-ed-act]").dataset.value;
      changed();
      inputs.querySelectorAll("[data-ed-act='style']").forEach((b) =>
        b.classList.toggle("is-active", b.dataset.value === card.style),
      );
    } else if (act === "status") {
      card.status = e.target.closest("[data-ed-act]").dataset.value;
      changed();
      inputs.querySelectorAll("[data-ed-act='status']").forEach((b) =>
        b.classList.toggle("is-active", b.dataset.value === card.status),
      );
    } else if (act === "star") {
      card.chosen = e.target.closest("[data-ed-act]").dataset.value;
      changed();
      inputs.querySelectorAll("[data-ed-act='star']").forEach((b) =>
        b.classList.toggle("is-chosen", b.dataset.value === card.chosen),
      );
    } else if (act === "addTitle") {
      card.items = card.items || [];
      const id = store.uid("t");
      card.items.push({ id, text: "" });
      changed();
      const list = inputs.querySelector(".ed-items");
      list?.insertAdjacentHTML(
        "beforeend",
        `<div class="ed-item">
          <button class="ed-star" data-ed-act="star" data-value="${esc(id)}" aria-label="${esc(at("android.fChosen"))}">★</button>
          <input class="ed-input" dir="auto" data-field="items" data-item="${esc(id)}" type="text" value="" />
        </div>`,
      );
      list?.lastElementChild?.querySelector("input")?.focus();
    } else if (act === "done") {
      closeSheet();
    } else if (act === "image") {
      const picker = inputs.querySelector("input[type=file]");
      picker?.click();
    }
  });

  inputs.addEventListener("change", async (e) => {
    const file = e.target.type === "file" ? e.target.files?.[0] : null;
    if (!file) return;
    await setCardImage(card, file, file.name || "image.png");
    syncCards();
    closeSheet();
  });

  cleanupKeyboard = watchKeyboard(sheet.card, inputs);
  return sheet;
}

/* ───────────── fields ───────────── */

function field(label, control) {
  return `<label class="ed-field"><span class="ed-label">${esc(label)}</span>${control}</label>`;
}

function input(fieldName, value, { multiline = false, item, rows = 4, placeholder = "" } = {}) {
  const attrs = `class="ed-input" dir="auto" data-field="${fieldName}"${
    item ? ` data-item="${item}"` : ""
  } placeholder="${esc(placeholder)}"`;
  return multiline
    ? `<textarea ${attrs} rows="${rows}">${esc(value)}</textarea>`
    : `<input ${attrs} type="text" value="${esc(value)}" />`;
}

function fieldsMarkup(card) {
  const parts = [];
  const type = card.type;
  if (type === "idea") {
    parts.push(field(at("android.fTitle"), input("title", card.title)));
    parts.push(field(at("android.fBody"), input("body", card.body, { multiline: true, rows: 6 })));
  } else if (type === "hook") {
    parts.push(field(at("android.fText"), input("text", card.text, { multiline: true, rows: 6 })));
    parts.push(
      `<div class="ed-field"><span class="ed-label">${at("android.fStyle")}</span><div class="ed-chips">${store.HOOK_STYLES.map(
        (s) =>
          `<button class="ed-chip${s === card.style ? " is-active" : ""}" data-ed-act="style" data-value="${esc(s)}">${esc(
            t(`hookStyle.${s}`),
          )}</button>`,
      ).join("")}</div></div>`,
    );
  } else if (type === "script") {
    parts.push(field(at("android.fSection"), input("section", card.section)));
    parts.push(
      field(
        at("android.fText"),
        `<textarea class="ed-input" dir="auto" data-field="text" data-count="1" rows="10">${esc(card.text)}</textarea>
         <span class="ed-count" data-count-for="1">${at("android.words", { n: store.words(card.text) })}</span>`,
      ),
    );
  } else if (type === "shot") {
    parts.push(field(at("android.fText"), input("text", card.text, { multiline: true, rows: 5 })));
    parts.push(
      `<div class="ed-field"><span class="ed-label">${at("android.fStatus")}</span><div class="ed-chips">${["needed", "shot", "have"]
        .map(
          (s) =>
            `<button class="ed-chip${s === card.status ? " is-active" : ""}" data-ed-act="status" data-value="${s}">${esc(
              t(`shot.${s}`),
            )}</button>`,
        )
        .join("")}</div></div>`,
    );
    parts.push(field(at("android.fTag"), input("tag", card.tag)));
  } else if (type === "titles") {
    parts.push(
      `<div class="ed-field"><span class="ed-label">${at("android.fItems")}</span><div class="ed-items">${(card.items || [])
        .map(
          (i) => `<div class="ed-item">
            <button class="ed-star${card.chosen === i.id ? " is-chosen" : ""}" data-ed-act="star" data-value="${esc(i.id)}"
              aria-label="${esc(at("android.fChosen"))}">★</button>
            <input class="ed-input" dir="auto" data-field="items" data-item="${esc(i.id)}" type="text" value="${esc(i.text)}" />
          </div>`,
        )
        .join("")}</div>
        <button class="ed-add" data-ed-act="addTitle">${esc(at("android.fAdd"))}</button></div>`,
    );
  } else if (type === "thumbnail") {
    parts.push(field(at("android.fOverlay"), input("overlay", card.overlay)));
    parts.push(imageField(card));
  } else if (type === "image") {
    parts.push(field(at("android.fCaption"), input("caption", card.caption)));
    parts.push(imageField(card));
  } else if (type === "source") {
    parts.push(field("URL", input("url", card.url, { placeholder: "https://" })));
    parts.push(field(at("android.fTitle"), input("title", card.title)));
    parts.push(field(at("android.fQuote"), input("quote", card.quote, { multiline: true, rows: 3 })));
    parts.push(field(at("android.fNotes"), input("notes", card.notes, { multiline: true, rows: 3 })));
  } else if (type === "sticky") {
    parts.push(field(at("android.fText"), input("text", card.text, { multiline: true, rows: 6 })));
  } else {
    parts.push(field(at("android.fText"), input("text", card.text, { multiline: true, rows: 6 })));
  }
  parts.push(`<button class="ed-done" data-ed-act="done">${esc(t("common.done") || "Done")}</button>`);
  return `<div class="ed-stack">${parts.join("")}</div>`;
}

function imageField(card) {
  return `<div class="ed-field"><span class="ed-label">${at("android.replace")}</span>
    <div class="ed-image-row">
      <button class="ed-chip" data-ed-act="image">${esc(at("android.replace"))}</button>
      <span class="ed-image-note">${card.image ? esc(String(card.image.src || "").split("/").pop()) : "—"}</span>
      <input type="file" accept="image/*" hidden />
    </div></div>`;
}
