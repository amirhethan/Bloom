// Bloom — projects screen: list/board views, templates, trash, import/export.

import { invoke, listProjects, settings, saveSettings, state, STATUSES } from "./store.js";
import { TEMPLATES, templateById } from "./templates.js";
import { menu, toast, errorToast, openModal } from "./overlay.js";
import { t, num } from "./i18n.js";
import { IS_ANDROID } from "./android/gate.js";

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const escapeHtml = (s) =>
  String(s ?? "").replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]));

const ui = { view: "nodes", filter: "All", query: "", sort: "edited", projects: [] };

export async function renderProjects() {
  ui.projects = await listProjects(true).catch(() => []);
  const host = $("#project-list");
  if (!host) return;
  const visible = filterRows();
  // a pick only means something on the nodes view, and only while its node is on screen
  if (ui.view === "nodes") {
    const shown = new Set(visible.map((p) => p.id));
    for (const id of picked) if (!shown.has(id)) picked.delete(id);
  } else picked.clear();
  host.className = ui.view === "board" ? "board" : ui.view === "nodes" ? "project-nodes" : "project-list";
  const page = host.closest(".start-page");
  if (page) page.dataset.stage = ui.view;
  $$("[data-projects-view]").forEach((b) => b.classList.toggle("is-active", b.dataset.projectsView === ui.view));
  if (ui.view === "nodes") {
    teardownGraph();
    host.innerHTML = "";
    // the phone home renders its own list; a canvas here would run a loop nobody sees
    if (IS_ANDROID) return;
    if (!visible.length) {
      host.innerHTML = `<p class="empty-hint">${t("projects.nodesEmpty")}</p>`;
    } else {
      const catRows = invoke && ui.filter !== "Trash" ? await invoke("list_categories").catch(() => []) : [];
      mountGraph(host, visible, catRows);
    }
  } else if (ui.view === "board") {
    host.innerHTML = STATUSES.map((status) => {
      const rows = visible.filter((p) => p.status === status && !p.deletedAt);
      return `<div class="board-col" data-drop-status="${status}">
        <div class="board-col-head"><span>${t(`status.${status}`)}</span><span class="board-count">${num(rows.length)}</span></div>
        ${rows.map((p) => boardCard(p)).join("") || `<div class="board-empty">${t("projects.drop")}</div>`}
      </div>`;
    }).join("");
  } else {
    host.innerHTML =
      visible
        .map(
          (p) => `<button class="project-row${p.id === state.projectId ? " is-current" : ""}${p.deletedAt ? " is-trashed" : ""}" data-project="${p.id}">
            <span class="p-name" dir="auto">${escapeHtml(p.name)}${p.archived ? ` <span class="p-flag">${t("projects.archivedFlag")}</span>` : ""}</span>
            ${p.tags ? `<span class="p-tags">${p.tags.split(",").filter(Boolean).map((tag) => `<span class="tag-chip">${escapeHtml(tag.trim())}</span>`).join("")}</span>` : "<span></span>"}
            <span class="pill-status${p.status === "Spark" ? " is-spark" : ""}">${t(`status.${p.status}`)}</span>
            <span class="meta">${p.cardCount === 1 ? t("projects.cardOne", { n: p.cardCount }) : t("projects.cards", { n: p.cardCount })} · ${t("projects.metaJoin")}${t("projects.edited", { when: ago(p.updatedAt) })}</span>
            <span class="row-more" data-more="${p.id}" role="button" aria-label="${t("menu.more")}">⋯</span>
          </button>`,
        )
        .join("") || `<p class="empty-hint">${t(ui.filter === "All" ? "projects.empty" : "projects.emptyFilter")}</p>`;
  }
}

function boardCard(p) {
  return `<button class="board-card" draggable="true" data-project="${p.id}" data-board-id="${p.id}">
    <span class="board-top"><span class="dot" aria-hidden="true"></span><span class="board-name" dir="auto">${escapeHtml(p.name)}</span></span>
    <span class="board-meta">${t("projects.cards", { n: p.cardCount })}${t("projects.metaJoin")}${ago(p.updatedAt)}</span>
    <span class="row-more board-more" data-more="${p.id}" role="button" tabindex="-1" aria-label="${t("menu.more")}">⋯</span>
  </button>`;
}

/* ── node view: force-directed graph — a board is a dot, a category is a hub ── */

const STATUS_COLOR = { Spark: "#8F8C83", Outlined: "#7FB2E5", Scripted: "#E3B56B", Produced: "#A8D672", Published: "#C9A8E8" };
const CAT_COLORS = ["#7FB2E5", "#E3B56B", "#A8D672", "#E58F9A", "#C9A8E8", "#8F8C83"];
const CAT_R = (cat) => Math.min(26, 12 + (cat.members ? cat.members.length : 0) * 1.8);

// picks are board ids; ctrl+click or a ctrl+drag band fills this set, Delete answers it
const picked = new Set();

// the graph lives outside the DOM nodes the list/board views use, so all of its
// state (positions, physics, drag, band) is kept here and the canvas is redrawn per frame
const g = {
  host: null, cvs: null, ctx: null, dpr: 1, w: 0, h: 0, raf: 0,
  view: { x: 0, y: 0, k: 1 }, userView: false, fit: false, frames: 0, alpha: 0, settled: false,
  nodes: [], cats: [], links: [],
  hover: null, sel: null, drag: null, pan: null, band: null,
  font: "system-ui, sans-serif", card: "#1E1E1C", accent: "#A8D672",
};

let openHook = null; // set by initProjects, so a canvas click can open a board
let saveTimer = 0;
let lastView = null; // pan/zoom carried across remounts, so adding or filtering never re-frames the stage

const toWorld = (sx, sy) => ({ x: (sx - g.w / 2 - g.view.x) / g.view.k, y: (sy - g.h / 2 - g.view.y) / g.view.k });

function graphModel(rows, catRows) {
  const saved = (settings.projectsNodes = settings.projectsNodes || {});
  const nodes = rows.map((p, i) => {
    const at = saved[p.id];
    const ang = (i / Math.max(1, rows.length)) * Math.PI * 2;
    return {
      kind: "board", id: p.id, p, name: p.name, status: p.status, deleted: !!p.deletedAt,
      x: Array.isArray(at) ? at[0] : Math.cos(ang) * 280,
      y: Array.isArray(at) ? at[1] : Math.sin(ang) * 280,
      vx: 0, vy: 0, vis: 1, r: 5 + Math.min(8, Math.sqrt(p.cardCount || 0) * 2.2), cats: [],
    };
  });
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const cats = (catRows || []).map((c) => {
    const cat = { kind: "cat", id: c.id, name: c.name, color: c.color || CAT_COLORS[0], x: c.x || 0, y: c.y || 0, vx: 0, vy: 0, vis: 1, r: 14, members: [] };
    for (const pid of c.boards || []) {
      const n = byId.get(pid);
      if (n) { cat.members.push(n); n.cats.push(cat); }
    }
    cat.r = CAT_R(cat);
    return cat;
  });
  return { nodes, cats, links: cats.flatMap((c) => c.members.map((n) => [c, n, { vis: 1 }])) };
}

// live positions are the truth while the graph runs; keep them before the canvas dies
function stashPositions() {
  if (!g.nodes.length) return;
  const saved = (settings.projectsNodes = settings.projectsNodes || {});
  for (const n of g.nodes) saved[n.id] = [Math.round(n.x), Math.round(n.y)];
}

function savePositions() {
  if (!g.nodes.length) return;
  stashPositions();
  const saved = { ...settings.projectsNodes };
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveSettings({ projectsNodes: saved }).catch(() => {});
    if (invoke) for (const c of g.cats) invoke("update_category", { id: c.id, x: Math.round(c.x), y: Math.round(c.y) }).catch(() => {});
  }, 500);
}

function teardownGraph() {
  stashPositions();
  if (g.cvs && g.w > 40) lastView = { ...g.view };
  if (g.raf) cancelAnimationFrame(g.raf);
  g.cvs?.remove();
  Object.assign(g, { host: null, cvs: null, ctx: null, raf: 0, nodes: [], cats: [], links: [], hover: null, sel: null, drag: null, pan: null, band: null });
}

function sizeCanvas() {
  const host = g.host;
  if (!host || !g.cvs) return;
  const w = host.clientWidth || window.innerWidth;
  const h = host.clientHeight || window.innerHeight;
  if (w < 40 || h < 40) return; // a screen switch measures 0 for a frame; keep the last real size
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (w === g.w && h === g.h && dpr === g.dpr) return;
  g.w = w; g.h = h; g.dpr = dpr;
  g.cvs.width = Math.round(w * dpr);
  g.cvs.height = Math.round(h * dpr);
  g.cvs.style.width = `${w}px`;
  g.cvs.style.height = `${h}px`;
}

function mountGraph(host, rows, catRows) {
  teardownGraph();
  if (!rows.length) return;
  const cvs = document.createElement("canvas");
  cvs.className = "nodes-canvas";
  host.appendChild(cvs);
  const model = graphModel(rows, catRows);
  g.host = host; g.cvs = cvs; g.ctx = cvs.getContext("2d");
  g.nodes = model.nodes; g.cats = model.cats; g.links = model.links;
  g.view = { x: 0, y: 0, k: 1 };
  // resting on saved coordinates: frame it now and barely relax, so a view switch does not show k=1 for a moment
  const savedMap = settings.projectsNodes || {};
  const restored = g.nodes.every((n) => Array.isArray(savedMap[n.id]));
  if (lastView) g.view = { ...lastView };
  g.userView = !!lastView; g.warned = false; g.fit = !restored && !lastView; g.frames = 0; g.settled = false;
  g.alpha = restored ? 0.35 : 0.85;
  g.w = 0; g.h = 0; g.dpr = 0;
  g.font = getComputedStyle(document.body).fontFamily || "system-ui, sans-serif";
  const vars = getComputedStyle(document.documentElement);
  g.card = vars.getPropertyValue("--card").trim() || "#1E1E1C";
  g.accent = vars.getPropertyValue("--accent").trim() || "#A8D672";
  sizeCanvas();
  if (restored && !lastView) fitView();
  bindGraph(cvs);
  g.raf = requestAnimationFrame(draw);
}

function fitView() {
  const all = g.nodes.concat(g.cats);
  if (!all.length || !g.ctx) return;
  g.ctx.font = `12px ${g.font}`;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const n of all) {
    const half = Math.max(n.r, g.ctx.measureText(n.name).width / 2);
    x0 = Math.min(x0, n.x - half); x1 = Math.max(x1, n.x + half);
    y0 = Math.min(y0, n.y - n.r); y1 = Math.max(y1, n.y + n.r + 24 / g.view.k);
  }
  const w = Math.max(1, x1 - x0);
  const h = Math.max(1, y1 - y0);
  g.view.k = Math.min(1.6, Math.max(0.28, Math.min(g.w / w, g.h / h) * 0.86));
  g.view.x = -((x0 + x1) / 2) * g.view.k;
  g.view.y = -((y0 + y1) / 2) * g.view.k;
}

function step() {
  const all = g.nodes.concat(g.cats);
  for (let i = 0; i < all.length; i++) {
    const a = all[i];
    for (let j = i + 1; j < all.length; j++) {
      const b = all[j];
      let dx = b.x - a.x;
      let dy = b.y - a.y;
      const d2 = dx * dx + dy * dy + 0.01;
      if (d2 > 160000) continue;
      const d = Math.sqrt(d2);
      let f = 2600 / d2;
      if (a.kind === "cat" || b.kind === "cat") f *= 1.7; // a hub clears space around itself
      dx /= d; dy /= d;
      const wa = a.kind === "cat" ? 0.3 : 1; // hubs are heavy
      const wb = b.kind === "cat" ? 0.3 : 1;
      a.vx -= dx * f * wa; a.vy -= dy * f * wa;
      b.vx += dx * f * wb; b.vy += dy * f * wb;
    }
  }
  for (const [cat, n] of g.links) {
    const dx = n.x - cat.x, dy = n.y - cat.y;
    const d = Math.hypot(dx, dy) + 0.01;
    const f = (d - 105) * 0.06; // members orbit their hub
    cat.vx += (dx / d) * f * 0.3; cat.vy += (dy / d) * f * 0.3;
    n.vx -= (dx / d) * f; n.vy -= (dy / d) * f;
  }
  for (const n of all) {
    if (n === g.drag?.node) { n.vx = 0; n.vy = 0; continue; }
    n.vx -= n.x * 0.0035; n.vy -= n.y * 0.0035;
    n.vx *= 0.87; n.vy *= 0.87;
    n.x += n.vx * Math.max(g.alpha, 0.2);
    n.y += n.vy * Math.max(g.alpha, 0.2);
  }
  g.alpha *= 0.994;
  if (!g.settled && g.alpha < 0.02) { g.settled = true; savePositions(); }
}

// one throwing frame used to kill the raf loop and leave a frozen canvas with only a toast
function draw() {
  if (!g.ctx || !g.cvs) return;
  try {
    frame();
  } catch (err) {
    if (!g.warned) {
      g.warned = true;
      console.error("nodes graph", err);
    }
  }
  g.raf = requestAnimationFrame(draw);
}

function frame() {
  if (g.host && (g.host.clientWidth !== g.w || g.host.clientHeight !== g.h)) { sizeCanvas(); g.fit = true; g.frames = 0; }
  step();
  if (g.fit && g.frames++ > 60) { fitView(); g.fit = false; }
  const ctx = g.ctx;
  ctx.setTransform(g.dpr, 0, 0, g.dpr, 0, 0);
  ctx.clearRect(0, 0, g.w, g.h);
  ctx.translate(g.w / 2 + g.view.x, g.h / 2 + g.view.y);
  ctx.scale(g.view.k, g.view.k);

  const focus = g.drag?.node || g.hover;
  // hubs have no `cats` — comparing by kind is the only safe way (a hub focus used to throw here every frame)
  const linked = (a, b) => {
    if (a === b) return true;
    if (a.kind === "cat") return a.members.includes(b);
    if (b.kind === "cat") return b.members.includes(a) || a.cats.includes(b);
    return a.cats.some((c) => c.members.includes(b));
  };
  const related = (n) => !focus || linked(focus, n);
  // hover focus fades over ~8 frames instead of snapping between 1 and 0; one pass per frame,
  // because boards are drawn twice (dot + label) and easing in the draw call faded them at twice the rate
  for (const n of g.nodes.concat(g.cats)) {
    const target = related(n) ? 1 : 0.22;
    n.vis = n.vis === undefined ? target : n.vis + (target - n.vis) * 0.16;
  }
  const zoom = Math.min(g.view.k, 1.6);

  // category → member spokes
  for (const [cat, n, st] of g.links) {
    const on = focus && (focus === cat || focus === n);
    // spokes stop at the borders: a dimmed hub is translucent, so a line to its centre shows through the rim
    const dx = n.x - cat.x;
    const dy = n.y - cat.y;
    const d = Math.hypot(dx, dy) || 1;
    const ux = dx / d;
    const uy = dy / d;
    const r0 = cat.r + 2 / g.view.k;
    const r1 = n.r + (4 + Math.max(0, n.cats.length - 1) * 3 + 3) / g.view.k;
    if (d <= r0 + r1) continue;
    const linkTarget = focus ? (on ? 0.95 : 0.12) : 0.45;
    st.vis += (linkTarget - st.vis) * 0.16;
    ctx.globalAlpha = st.vis;
    ctx.strokeStyle = cat.color;
    ctx.lineWidth = (on ? 2 : 1.2) / g.view.k;
    ctx.beginPath();
    ctx.moveTo(cat.x + ux * r0, cat.y + uy * r0);
    ctx.lineTo(n.x - ux * r1, n.y - uy * r1);
    ctx.stroke();
  }

  // hubs: ring in the category colour, card fill, soft halo
  for (const c of g.cats) {
    const active = c === g.sel || c === focus;
    ctx.globalAlpha = c.vis;
    ctx.fillStyle = g.card;
    ctx.strokeStyle = c.color;
    ctx.lineWidth = 2 / g.view.k;
    ctx.shadowColor = c.color;
    ctx.shadowBlur = (active ? 28 : 14) * zoom;
    ctx.beginPath(); ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.shadowBlur = 0;
    if (c === g.sel) {
      ctx.strokeStyle = g.accent;
      ctx.lineWidth = 1.5 / g.view.k;
      ctx.beginPath(); ctx.arc(c.x, c.y, c.r + 7 / g.view.k, 0, Math.PI * 2); ctx.stroke();
    }
  }

  // boards
  for (const n of g.nodes) {
    const col = STATUS_COLOR[n.status] || STATUS_COLOR.Spark;
    const isPick = picked.has(n.id);
    const r = n.r * (n === focus ? 1.3 : 1);
    ctx.globalAlpha = n.vis * (n.deleted ? 0.5 : 1);
    ctx.fillStyle = col;
    ctx.shadowColor = col;
    ctx.shadowBlur = (isPick || n === g.sel ? 22 : n === focus ? 16 : 8) * zoom;
    ctx.beginPath(); ctx.arc(n.x, n.y, r, 0, Math.PI * 2); ctx.fill();
    ctx.shadowBlur = 0;
    // one thin rim per category the board sits in
    n.cats.forEach((c, i) => {
      ctx.strokeStyle = c.color;
      ctx.lineWidth = 1.6 / g.view.k;
      ctx.beginPath(); ctx.arc(n.x, n.y, r + (4 + i * 3) / g.view.k, 0, Math.PI * 2); ctx.stroke();
    });
    if (n.deleted) {
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.4 / g.view.k;
      ctx.beginPath(); ctx.moveTo(n.x - r, n.y + r); ctx.lineTo(n.x + r, n.y - r); ctx.stroke();
    }
    if (isPick) {
      ctx.strokeStyle = g.accent;
      ctx.lineWidth = 2 / g.view.k;
      ctx.beginPath(); ctx.arc(n.x, n.y, r + 7 / g.view.k, 0, Math.PI * 2); ctx.stroke();
    } else if (n.id === state.projectId) {
      ctx.strokeStyle = g.accent;
      ctx.lineWidth = 1.2 / g.view.k;
      ctx.beginPath(); ctx.arc(n.x, n.y, r + 5 / g.view.k, 0, Math.PI * 2); ctx.stroke();
    }
  }

  // labels under the dots
  ctx.textAlign = "center";
  for (const n of g.nodes.concat(g.cats)) {
    ctx.globalAlpha = n.vis;
    ctx.fillStyle = n.kind === "cat" ? n.color : "#CFCCC4";
    const size = (n.kind === "cat" ? 12.5 : 12) / Math.max(g.view.k, 0.75);
    ctx.font = `${n.kind === "cat" ? "600 " : ""}${size}px ${g.font}`;
    ctx.fillText(n.name, n.x, n.y + n.r + (n.kind === "cat" ? 18 : 16) / g.view.k);
  }
  ctx.globalAlpha = 1;

  // rubber band, drawn in screen space
  if (g.band?.moved) {
    ctx.setTransform(g.dpr, 0, 0, g.dpr, 0, 0);
    ctx.strokeStyle = g.accent;
    ctx.fillStyle = g.accent;
    ctx.globalAlpha = 0.1;
    const x = Math.min(g.band.x0, g.band.x1), y = Math.min(g.band.y0, g.band.y1);
    const w = Math.abs(g.band.x1 - g.band.x0), h = Math.abs(g.band.y1 - g.band.y0);
    ctx.fillRect(x, y, w, h);
    ctx.globalAlpha = 0.9;
    ctx.lineWidth = 1;
    ctx.strokeRect(x, y, w, h);
    ctx.globalAlpha = 1;
  }
}

const pushPick = (id) => (picked.has(id) ? picked.delete(id) : picked.add(id));

function joinHub(cat, node) {
  if (cat.members.includes(node)) return;
  cat.members.push(node);
  node.cats.push(cat);
  cat.r = CAT_R(cat);
  g.links.push([cat, node, { vis: 1 }]);
  g.alpha = Math.max(g.alpha, 0.5);
  if (invoke) invoke("join_category", { id: cat.id, projectId: node.id }).catch(() => {});
}

function leaveHub(cat, node) {
  cat.members = cat.members.filter((m) => m !== node);
  node.cats = node.cats.filter((c) => c !== cat);
  cat.r = CAT_R(cat);
  g.links = g.links.filter(([a, b]) => !(a === cat && b === node));
  g.alpha = Math.max(g.alpha, 0.4);
  if (invoke) invoke("leave_category", { id: cat.id, projectId: node.id }).catch(() => {});
}

async function deleteHub(cat) {
  const snapshot = { name: cat.name, color: cat.color, x: cat.x, y: cat.y, boards: cat.members.map((m) => m.id) };
  for (const m of [...cat.members]) leaveHub(cat, m);
  g.cats = g.cats.filter((c) => c !== cat);
  g.sel = null;
  if (invoke) await invoke("delete_category", { id: cat.id }).catch(() => {});
  toast({
    text: t("toast.categoryDeleted", { name: snapshot.name }),
    actionLabel: t("common.undo"),
    onAction: async () => {
      const row = await invoke("create_category", { name: snapshot.name, color: snapshot.color, x: snapshot.x, y: snapshot.y });
      for (const pid of snapshot.boards) await invoke("join_category", { id: row.id, projectId: pid });
      renderProjects();
    },
  });
}

function categoryForm({ title, name = "", color = CAT_COLORS[0], save }) {
  const body = document.createElement("div");
  body.innerHTML = `<label class="field"><span>${t("category.name")}</span><input class="input" id="cat-name" dir="auto" value="${escapeHtml(name)}" /></label>
    <div class="field"><span>${t("category.color")}</span><div class="cat-swatches" id="cat-swatches">${CAT_COLORS.map(
      (c) => `<button type="button" class="cat-swatch${c === color ? " is-on" : ""}" data-color="${c}" style="--sw:${c}" aria-label="${c}"></button>`,
    ).join("")}</div></div>`;
  const modal = openModal({ title, body, footer: `<button class="btn" data-cancel>${t("common.cancel")}</button><button class="btn btn-accent" data-save>${t("common.save")}</button>` });
  const card = $("#modal-root .modal-card");
  const input = card.querySelector("#cat-name");
  let chosen = color;
  card.querySelectorAll(".cat-swatch").forEach((b) =>
    b.addEventListener("click", () => {
      chosen = b.dataset.color;
      card.querySelectorAll(".cat-swatch").forEach((x) => x.classList.toggle("is-on", x === b));
    }),
  );
  const submit = async () => {
    const value = input.value.trim();
    if (!value) { input.focus(); return; }
    modal.close();
    await save(value, chosen);
  };
  card.querySelector("[data-cancel]").addEventListener("click", () => modal.close());
  card.querySelector("[data-save]").addEventListener("click", submit);
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); submit(); } });
  input.focus();
  input.select();
}

function newCategoryModal(at) {
  if (!invoke) return errorToast(t("toast.needsApp"));
  categoryForm({
    title: t("category.new"),
    save: async (name, color) => {
      const row = await invoke("create_category", { name, color, x: at?.x ?? 0, y: at?.y ?? 0 });
      const cat = { kind: "cat", id: row.id, name: row.name, color: row.color, x: row.x, y: row.y, vx: 0, vy: 0, vis: 1, r: CAT_R({ members: [] }), members: [] };
      g.cats.push(cat);
      g.sel = cat;
      g.alpha = Math.max(g.alpha, 0.8);
      g.settled = false;
      toast({ text: t("category.created", { name }) });
    },
  });
}

function editCategoryModal(cat) {
  categoryForm({
    title: t("category.rename"),
    name: cat.name,
    color: cat.color,
    save: async (name, color) => {
      cat.name = name;
      cat.color = color;
      if (invoke) await invoke("update_category", { id: cat.id, name, color }).catch(() => {});
    },
  });
}

function categoryMenu(cat, x, y) {
  menu(x, y, [
    { label: t("category.rename"), run: () => editCategoryModal(cat) },
    { label: t("category.delete"), run: () => deleteHub(cat) },
  ]);
}

function bindGraph(cvs) {
  const local = (e) => {
    const r = cvs.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const hitAt = (sx, sy) => {
    const w = toWorld(sx, sy);
    let best = null, bd = 1e9;
    for (const n of g.cats.concat(g.nodes)) { // hubs win ties
      const d = Math.hypot(n.x - w.x, n.y - w.y);
      if (d < n.r + 14 / g.view.k && d < bd) { best = n; bd = d; }
    }
    return best;
  };
  const hubNear = (w, except) => g.cats.find((c) => c !== except && Math.hypot(c.x - w.x, c.y - w.y) < c.r + 26 / g.view.k);

  cvs.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    const p = local(e);
    const hit = hitAt(p.x, p.y);
    cvs.setPointerCapture(e.pointerId);
    // ctrl+drag from the empty stage = rubber band; every board it crosses is picked
    if ((e.ctrlKey || e.metaKey) && !hit) {
      g.band = { x0: p.x, y0: p.y, x1: p.x, y1: p.y, moved: false };
      return;
    }
    if (hit) {
      g.drag = { node: hit, sx: p.x, sy: p.y, moved: false, ctrl: e.ctrlKey || e.metaKey };
      g.sel = hit;
      g.alpha = Math.max(g.alpha, 0.5);
      return;
    }
    g.pan = { sx: p.x, sy: p.y, vx: g.view.x, vy: g.view.y, moved: false };
  });

  cvs.addEventListener("pointermove", (e) => {
    const p = local(e);
    if (g.band) {
      g.band.x1 = p.x; g.band.y1 = p.y;
      if (Math.abs(p.x - g.band.x0) > 3 || Math.abs(p.y - g.band.y0) > 3) g.band.moved = true;
      if (g.band.moved) {
        const a = toWorld(Math.min(g.band.x0, p.x), Math.min(g.band.y0, p.y));
        const b = toWorld(Math.max(g.band.x0, p.x), Math.max(g.band.y0, p.y));
        for (const n of g.nodes) if (n.x > a.x && n.x < b.x && n.y > a.y && n.y < b.y) picked.add(n.id);
      }
      return;
    }
    if (g.drag) {
      const d = g.drag;
      if (!d.moved && Math.hypot(p.x - d.sx, p.y - d.sy) < 4) return;
      d.moved = true;
      const w = toWorld(p.x, p.y);
      d.node.x = w.x;
      d.node.y = w.y;
      d.node.vx = 0;
      d.node.vy = 0;
      g.alpha = Math.max(g.alpha, 0.4);
      return;
    }
    if (g.pan) {
      if (!g.pan.moved && Math.hypot(p.x - g.pan.sx, p.y - g.pan.sy) > 3) { g.pan.moved = true; g.userView = true; }
      g.view.x = g.pan.vx + (p.x - g.pan.sx);
      g.view.y = g.pan.vy + (p.y - g.pan.sy);
      return;
    }
    g.hover = hitAt(p.x, p.y);
    cvs.style.cursor = g.hover ? "pointer" : "grab";
  });

  cvs.addEventListener("pointerup", async (e) => {
    const p = local(e);
    if (g.band) {
      const moved = g.band.moved;
      g.band = null;
      if (moved) return;
    }
    if (g.drag) {
      const d = g.drag;
      g.drag = null;
      if (!d.moved) {
        if (d.node.kind === "board") {
          if (d.ctrl) pushPick(d.node.id);
          else { picked.clear(); openProject(d.node.id, openHook); }
        }
        return;
      }
      if (d.node.kind === "board") {
        const hub = hubNear(toWorld(p.x, p.y));
        if (hub) await joinHub(hub, d.node);
      } else {
        // a hub dropped on a board joins it too — same link from either end
        const target = g.nodes.find((n) => Math.hypot(n.x - d.node.x, n.y - d.node.y) < n.r + 18 / g.view.k);
        if (target) await joinHub(d.node, target);
      }
      savePositions();
      return;
    }
    if (g.pan) {
      const moved = g.pan.moved;
      g.pan = null;
      if (!moved) { picked.clear(); g.sel = null; }
    }
  });

  cvs.addEventListener("dblclick", (e) => {
    const p = local(e);
    const hit = hitAt(p.x, p.y);
    if (hit?.kind === "cat") return editCategoryModal(hit);
    if (!hit) return newCategoryModal(toWorld(p.x, p.y));
  });

  cvs.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    const p = local(e);
    const hit = hitAt(p.x, p.y);
    if (!hit) return;
    g.sel = hit;
    if (hit.kind === "cat") return categoryMenu(hit, e.clientX, e.clientY);
    boardMenu(hit.p, e.clientX, e.clientY, hit);
  });

  cvs.addEventListener("wheel", (e) => {
    e.preventDefault();
    const p = local(e);
    const nk = Math.max(0.28, Math.min(4, g.view.k * Math.exp(-e.deltaY * 0.0015)));
    const mx = p.x - g.w / 2;
    const my = p.y - g.h / 2;
    g.view.x = mx - (mx - g.view.x) * (nk / g.view.k);
    g.view.y = my - (my - g.view.y) * (nk / g.view.k);
    g.view.k = nk;
    g.userView = true;
  }, { passive: false });
}


const filterRows = () => {
  let rows = ui.projects.slice();
  if (ui.filter === "Trash") rows = rows.filter((p) => p.deletedAt);
  else if (ui.filter === "Archived") rows = rows.filter((p) => p.archived && !p.deletedAt);
  else rows = rows.filter((p) => !p.deletedAt && (ui.filter === "All" || p.status === ui.filter));
  if (ui.query.trim()) {
    const q = ui.query.toLowerCase();
    rows = rows.filter((p) => (p.name + " " + (p.tags || "")).toLowerCase().includes(q));
  }
  rows.sort((a, b) => (ui.sort === "name" ? a.name.localeCompare(b.name) : b.updatedAt - a.updatedAt));
  return rows;
};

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

/* ───────────── actions ───────────── */

export async function openProject(id, onOpen) {
  if (!invoke) return;
  const board = await invoke("load_board", { projectId: id });
  if (!board) return errorToast(t("projects.loadFailed"));
  onOpen(board);
}

export async function deleteProject(id, onUndo) {
  if (!invoke) return;
  await invoke("delete_project", { id });
  toast({ text: t("toast.boardTrashed"), actionLabel: t("common.undo"), onAction: async () => {
    await invoke("restore_project", { id });
    renderProjects();
    onUndo?.();
  } });
  renderProjects();
}

/* ── nodes multi-selection: ctrl+click picks, Delete trashes or purges ── */

export function pickAllNodes() {
  if (ui.view !== "nodes") return false;
  for (const n of g.nodes) picked.add(n.id);
  return picked.size > 0;
}

// also drops a selected hub, so Esc backs out of everything the graph is holding
export function clearPicked() {
  const had = picked.size > 0 || !!g.sel;
  picked.clear();
  g.sel = null;
  return had;
}

// live boards go to Trash with one undo for the batch; boards already in Trash are gone for good
export async function trashPicked() {
  if (!invoke) return false;
  if (!picked.size) {
    if (g.sel?.kind === "cat") {
      await deleteHub(g.sel);
      return true;
    }
    // a selected board leaves every category it sits in; the board itself is never touched
    if (g.sel?.kind === "board" && g.sel.cats.length) {
      for (const cat of [...g.sel.cats]) leaveHub(cat, g.sel);
      savePositions();
      return true;
    }
    return false;
  }
  const rows = ui.projects.filter((p) => picked.has(p.id));
  const live = rows.filter((p) => !p.deletedAt);
  const dead = rows.filter((p) => p.deletedAt);
  picked.clear();
  for (const p of live) await invoke("delete_project", { id: p.id });
  for (const p of dead) await invoke("purge_project", { id: p.id });
  if (live.length) {
    toast({
      text: live.length === 1 ? t("toast.boardTrashed") : t("toast.boardsTrashed", { n: live.length }),
      actionLabel: t("common.undo"),
      onAction: async () => {
        for (const p of live) await invoke("restore_project", { id: p.id });
        renderProjects();
      },
    });
  } else {
    toast({ text: t("toast.boardsPurged", { n: dead.length }) });
  }
  renderProjects();
  return true;
}

export async function renameProject(p) {
  const body = document.createElement("div");
  body.innerHTML = `<label class="field"><span>${t("projects.name")}</span><input class="input" id="rename-input" dir="auto" value="${escapeHtml(p.name)}" /></label>
    <label class="field"><span>${t("projects.tags")}</span><input class="input" id="tags-input" dir="auto" value="${escapeHtml(p.tags || "")}" /></label>`;
  const modal = openModal({
    title: t("projects.rename"),
    body,
    footer: `<button class="btn" data-cancel>${t("common.cancel")}</button><button class="btn btn-accent" data-save>${t("common.save")}</button>`,
  });
  const card = $("#modal-root .modal-card");
  card.querySelector("[data-cancel]").addEventListener("click", () => modal.close());
  card.querySelector("[data-save]").addEventListener("click", async () => {
    const name = card.querySelector("#rename-input").value.trim() || t("app.untitled");
    const tags = card.querySelector("#tags-input").value.trim();
    await invoke("rename_project", { id: p.id, name });
    await invoke("set_project_tags", { id: p.id, tags });
    modal.close();
    renderProjects();
  });
}

export async function duplicateProject(p) {
  try {
    await invoke("duplicate_project", { id: p.id, name: `${p.name} ${t("projects.copySuffix")}` });
    toast({ text: t("toast.boardDuplicated") });
    renderProjects();
  } catch (err) {
    errorToast(String(err));
  }
}

export async function newBoard(templateId = "blank", onOpen) {
  const template = templateById(templateId);
  if (!invoke) return errorToast(t("toast.needsApp"));
  const board = template.build();
  const created = await invoke("create_project", { name: board.name, seed: board });
  await renderProjects();
  onOpen({ ...board, projectId: created.id, name: created.name, status: created.status });
  return created;
}

// one idea, one keystroke: name only, Spark status, no template, no navigation
export async function quickSpark(name) {
  const title = String(name || "").trim();
  if (!title) return null;
  if (!invoke) return errorToast(t("toast.needsApp"));
  const created = await invoke("create_project", { name: title, status: "Spark" });
  if (g.cvs && g.w > 40) {
    const at = toWorld(g.w / 2, g.h / 2);
    await saveSettings({ projectsNodes: { ...(settings.projectsNodes || {}), [created.id]: [Math.round(at.x), Math.round(at.y)] } });
  }
  await renderProjects();
  toast({ text: t("toast.captured", { name: title }) });
  return created;
}

export async function pickTemplate() {
  const body = document.createElement("div");
  body.className = "template-grid";
  body.innerHTML = TEMPLATES.map(
    (tpl) => `<button class="template-card" data-template="${tpl.id}">
      <span class="template-name">${escapeHtml(t(`tpl.${tpl.id}`))}</span>
      <span class="template-desc">${escapeHtml(t(`tpl.${tpl.id}Desc`))}</span>
    </button>`,
  ).join("");
  const modal = openModal({ title: t("projects.newTitle"), body, wide: true });
  body.addEventListener("click", (e) => {
    const card = e.target.closest("[data-template]");
    if (!card) return;
    modal.close();
    document.dispatchEvent(new CustomEvent("bloom:new-board", { detail: card.dataset.template }));
  });
}

export async function exportBloom(p) {
  try {
    const picked = await invoke("plugin:dialog|save", {
      options: { defaultPath: `${p.name.replace(/[^\w\- ]+/g, "").trim() || "board"}.bloom`, filters: [{ name: "Bloom bundle", extensions: ["bloom"] }] },
    });
    if (!picked) return;
    await invoke("export_bloom", { projectId: p.id, path: picked });
    toast({ text: t("toast.exported", { name: `${p.name}.bloom` }) });
  } catch (err) {
    errorToast(String(err.message || err));
  }
}

export async function importBloom(onOpen) {
  try {
    const picked = await invoke("plugin:dialog|open", {
      options: { multiple: false, filters: [{ name: "Bloom bundle", extensions: ["bloom"] }] },
    });
    const path = Array.isArray(picked) ? picked[0] : picked;
    if (!path) return;
    const created = await invoke("import_bloom", { path });
    await renderProjects();
    toast({ text: t("toast.imported", { name: created.name }) });
    onOpen?.(created.id);
  } catch (err) {
    errorToast(String(err.message || err));
  }
}

/* ───────────── wiring ───────────── */

function boardMenu(p, x, y, node) {
  menu(x, y, [
    { label: t("menu.open"), run: () => openProject(p.id, openHook) },
    { label: t("menu.rename"), run: () => renameProject(p) },
    { label: t("menu.duplicate"), run: () => duplicateProject(p) },
    { label: t("menu.exportBloom"), run: () => exportBloom(p) },
    {
      label: t(p.deletedAt ? "menu.restoreTrash" : "menu.archive"),
      run: async () => {
        if (p.deletedAt) await invoke("restore_project", { id: p.id });
        else await invoke("archive_project", { id: p.id, archived: !p.archived });
        renderProjects();
      },
    },
    ...(node?.cats.length
      ? [
          { separator: true },
          {
            label: t("category.leave"),
            run: () => {
              for (const cat of [...node.cats]) leaveHub(cat, node);
              savePositions();
            },
          },
        ]
      : []),
    { separator: true },
    { label: t(p.deletedAt ? "menu.deleteForever" : "menu.trash"), run: () => (p.deletedAt ? invoke("purge_project", { id: p.id }).then(renderProjects) : deleteProject(p.id)) },
  ]);
}

export function initProjects({ onOpen, onNew }) {
  openHook = onOpen;
  const host = $("#project-list");

  host.addEventListener("click", (e) => {
    const more = e.target.closest("[data-more]");
    if (!more) return;
    e.stopPropagation();
    const p = ui.projects.find((x) => x.id === more.dataset.more);
    if (!p) return;
    const rect = more.getBoundingClientRect();
    boardMenu(p, rect.left, rect.bottom + 6);
  });

  host.addEventListener("dragstart", (e) => {
    const card = e.target.closest("[data-board-id]");
    if (card) e.dataTransfer.setData("text/plain", card.dataset.boardId);
  });
  host.addEventListener("dragover", (e) => {
    const col = e.target.closest("[data-drop-status]");
    if (!col) return;
    e.preventDefault();
    if (!col.classList.contains("is-over")) {
      $$(".board-col.is-over").forEach((c) => c.classList.remove("is-over"));
      col.classList.add("is-over");
    }
  });
  host.addEventListener("dragleave", (e) => {
    const col = e.target.closest("[data-drop-status]");
    if (col && !col.contains(e.relatedTarget)) col.classList.remove("is-over");
  });
  host.addEventListener("drop", async (e) => {
    const col = e.target.closest("[data-drop-status]");
    if (!col) return;
    e.preventDefault();
    $$(".board-col.is-over").forEach((c) => c.classList.remove("is-over"));
    const id = e.dataTransfer.getData("text/plain");
    if (!id) return;
    await invoke("set_project_status", { id, status: col.dataset.dropStatus });
    renderProjects();
  });

  $$("[data-projects-view]").forEach((btn) =>
    btn.addEventListener("click", () => {
      ui.view = btn.dataset.projectsView;
      $$("[data-projects-view]").forEach((b) => b.classList.toggle("is-active", b === btn));
      renderProjects();
    }),
  );

  // the canvas is the stage: resize it in place instead of remounting the graph
  window.addEventListener("resize", () => {
    if (ui.view !== "nodes" || !g.cvs) return;
    sizeCanvas();
    if (!g.userView) fitView();
  });

  $("#project-search")?.addEventListener("input", (e) => {
    ui.query = e.target.value;
    renderProjects();
  });
  $("#project-sort")?.addEventListener("change", (e) => {
    ui.sort = e.target.value;
    renderProjects();
  });

  $$(".filter").forEach((btn) =>
    btn.addEventListener("click", () => {
      ui.filter = btn.dataset.filter || btn.textContent.trim();
      $$(".filter").forEach((f) => f.classList.toggle("is-active", f === btn));
      renderProjects();
    }),
  );

  $("#new-board")?.addEventListener("click", () => pickTemplate());

  // capture bar: type, Enter, keep typing
  const capture = $("#capture-input");
  capture?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      const value = capture.value;
      capture.value = "";
      quickSpark(value);
    } else if (e.key === "Escape") {
      capture.blur();
    }
  });
  document.addEventListener("bloom:new-board", (e) => onNew(e.detail));
  document.addEventListener("bloom:projects-changed", () => renderProjects());
  $("#import-bloom")?.addEventListener("click", () => importBloom(onOpen));
}

export const projectState = ui;
