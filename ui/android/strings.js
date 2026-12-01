// Bloom — Android strings. Kept beside the Android code instead of ui/i18n.js so the
// desktop locale table stays one owner's file; every key exists in EN and FA, and
// anything already translated is read through t().

import { t, getLocale, num } from "../i18n.js";

const EN = {
  "android.add": "Add",
  "android.selectedCount": "{n} selected",
  "android.front": "Bring to front",
  "android.back": "Send to back",
  "android.noBlocks": "No script blocks yet",
  "android.touchHint": "Tap a card to edit · drag to pan · pinch to zoom · double-tap to add",
  "android.more": "More",
  "android.connectAction": "Connect",
  "android.addBlock": "Add block after",
  "android.addCard": "Add card",
  "android.attached": "{n} attached",
  "android.captureHint": "Drop an idea, keep it",
  "android.connect": "Tap another card",
  "android.deleteBlock": "Delete block",
  "android.edit": "Edit",
  "android.fit": "Fit board",
  "android.moveTo": "Move to",
  "android.redo": "Redo",
  "android.selectMultiple": "Select multiple",
  "android.align": "Align",
  "android.replace": "Replace image",
  "android.searchBoard": "Search boards",
  "android.boardView": "Board",
  "android.listView": "List",
  "android.empty": "Nothing here yet",
  "android.emptyFilter": "No boards in this filter",
  "android.tapToStart": "Double-tap the canvas to add a card · drag to move",
  "android.fTitle": "Title",
  "android.fBody": "Body",
  "android.fText": "Text",
  "android.fSection": "Section",
  "android.fStatus": "Status",
  "android.fTag": "Tag",
  "android.fCaption": "Caption",
  "android.fOverlay": "Overlay",
  "android.fQuote": "Quote",
  "android.fNotes": "Notes",
  "android.fStyle": "Hook style",
  "android.fItems": "Titles",
  "android.fChosen": "Chosen title",
  "android.fAdd": "Add title",
  "android.fBoardName": "Board name",
  "android.words": "{n} words",
};

const FA = {
  "android.add": "افزودن",
  "android.selectedCount": "{n} انتخاب‌شده",
  "android.front": "آوردن به جلو",
  "android.back": "فرستادن به عقب",
  "android.noBlocks": "هنوز بلوک متنی نیست",
  "android.touchHint": "برای ویرایش کارت را بزن · برای جابه‌جایی بکش · برای بزرگ‌نمایی دو انگشت · برای افزودن دوبار بزن",
  "android.more": "بیشتر",
  "android.connectAction": "اتصال",
  "android.addBlock": "افزودن بلوکِ بعدی",
  "android.addCard": "افزودن کارت",
  "android.attached": "{n} پیوست",
  "android.captureHint": "ایده‌ات را بنویس، نگهش دار",
  "android.connect": "کارت دیگری را بزن",
  "android.deleteBlock": "حذف بلوک",
  "android.edit": "ویرایش",
  "android.fit": "جا دادن تخته",
  "android.moveTo": "انتقال به",
  "android.redo": "ازنو",
  "android.selectMultiple": "انتخاب چندتایی",
  "android.align": "چیدن",
  "android.replace": "تغییر تصویر",
  "android.searchBoard": "جست‌وجوی تخته‌ها",
  "android.boardView": "تخته",
  "android.listView": "فهرست",
  "android.empty": "هنوز چیزی نیست",
  "android.emptyFilter": "در این فیلتر تخته‌ای نیست",
  "android.tapToStart": "برای افزودن کارت دو بار روی بوم بزن · برای جابه‌جایی بکش",
  "android.fTitle": "عنوان",
  "android.fBody": "متن",
  "android.fText": "متن",
  "android.fSection": "بخش",
  "android.fStatus": "وضعیت",
  "android.fTag": "برچسب",
  "android.fCaption": "زیرنویس",
  "android.fOverlay": "روی تصویر",
  "android.fQuote": "نقل‌قول",
  "android.fNotes": "یادداشت",
  "android.fStyle": "سبک قلاب",
  "android.fItems": "عنوان‌ها",
  "android.fChosen": "عنوان برگزیده",
  "android.fAdd": "افزودن عنوان",
  "android.fBoardName": "نام تخته",
  "android.words": "{n} واژه",
};

export function at(key, vars) {
  const dict = getLocale() === "fa" ? FA : EN;
  let text = dict[key] ?? EN[key] ?? t(key);
  if (vars) {
    text = String(text).replace(/\{(\w+)\}/g, (m, k) =>
      vars[k] === undefined ? m : typeof vars[k] === "number" ? num(vars[k]) : String(vars[k]),
    );
  }
  return text;
}
