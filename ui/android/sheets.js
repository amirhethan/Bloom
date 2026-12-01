// Bloom — Android sheets.
// A bottom sheet is the existing modal (scrim, Escape, focus, close button) restyled by
// android.css; this module adds the grip, drag-to-dismiss and the full-height state the
// card editor needs. Nothing here runs unless ui/android/boot.js is loaded.

import { openModal, modalOpen, closeModal } from "../overlay.js";

let current = null;

export function openSheet({ title, body, footer = "", full = false, onClose } = {}) {
  closeSheet();
  const wrap = document.createElement("div");
  wrap.className = "sheet";
  wrap.innerHTML = '<div class="sheet-grip" aria-hidden="true"></div><div class="sheet-inner"></div>';
  const inner = wrap.querySelector(".sheet-inner");
  if (typeof body === "string") inner.innerHTML = body;
  else if (body) inner.append(body);

  const modal = openModal({
    title,
    body: wrap,
    footer,
    onClose: () => {
      current = null;
      onClose?.();
    },
  });
  const card = document.querySelector("#modal-root .modal-card");
  card?.classList.add("is-sheet");
  card?.classList.toggle("is-full", Boolean(full));
  if (card) dragToDismiss(card, wrap.querySelector(".sheet-grip"), () => modal.close());

  current = {
    card,
    body: inner,
    close: () => modal.close(),
    setFull(next) {
      card?.classList.toggle("is-full", Boolean(next));
      // the visual viewport changed size; the editor sheet re-measures itself on this
      card?.dispatchEvent(new CustomEvent("sheet:resize", { bubbles: true }));
    },
  };
  return current;
}

export const sheetOpen = () => Boolean(current) && modalOpen();

export function closeSheet() {
  if (!current) return;
  const { close } = current;
  current = null;
  close();
}

export function closeAllSheets() {
  closeSheet();
  closeModal();
}

// ponytail: 20 px grip + a 22% drag, no snap physics. Add spring/velocity only if the
// dismissal starts feeling cheap on a device.
function dragToDismiss(card, grip, close) {
  if (!grip) return;
  let active = false;
  let from = 0;
  let dy = 0;
  grip.addEventListener("pointerdown", (e) => {
    active = true;
    from = e.clientY;
    dy = 0;
    grip.setPointerCapture?.(e.pointerId);
    card.style.transition = "none";
  });
  grip.addEventListener("pointermove", (e) => {
    if (!active) return;
    dy = Math.max(0, e.clientY - from);
    card.style.transform = `translateY(${dy}px)`;
  });
  const end = () => {
    if (!active) return;
    active = false;
    card.style.transition = "";
    card.style.transform = "";
    if (dy > card.offsetHeight * 0.22) close();
  };
  grip.addEventListener("pointerup", end);
  grip.addEventListener("pointercancel", end);
}
