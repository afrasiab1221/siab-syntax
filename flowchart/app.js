/*
  Siab Syntax — Flowchart Maker
  Vanilla JS, no dependencies. Diagram = { nodes, edges } drawn on an SVG canvas.
  node: { id, type, x, y, text }            (x, y = centre of the shape)
  edge: { id, from, fp, to, tp, label }     (fp / tp = port side: t, r, b, l)
*/
(() => {
"use strict";

const NS = "http://www.w3.org/2000/svg";
const STORE = "siab-flowchart-v1";
const GRID = 10, LH = 18, SKEW = 20, STUB = 24, ARROW = 10;
const FONT = "14px Arial, Helvetica, sans-serif";
const TYPES = ["terminator", "process", "decision", "io", "subroutine"];
const DEFAULT_TEXT = {
  terminator: "START", process: "Process", decision: "Condition?",
  io: "INPUT x", subroutine: "CALL procedure"
};
const DIR = { t: { x: 0, y: -1 }, b: { x: 0, y: 1 }, l: { x: -1, y: 0 }, r: { x: 1, y: 0 } };
const OPP = { t: "b", b: "t", l: "r", r: "l" };

const $ = id => document.getElementById(id);
const svg = $("stage"), wrap = $("canvasWrap");

const state = { nodes: [], edges: [], sel: null, snap: true };
const view = { x: 0, y: 0, k: 1 };
let seq = 1;
let history = [], hi = -1;
let mode = null, editing = null;
let lastTap = { t: 0, kind: null, id: null, x: 0, y: 0 };

/* ---------- helpers ---------- */
const uid = p => p + (seq++);
const snapV = v => state.snap ? Math.round(v / GRID) * GRID : v;
const up10 = v => Math.ceil(v / 10) * 10;
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const getNode = id => state.nodes.find(n => n.id === id);
const getEdge = id => state.edges.find(e => e.id === id);
const isSel = (kind, id) => state.sel && state.sel.kind === kind && state.sel.id === id;

function el(tag, attrs, parent) {
  const e = document.createElementNS(NS, tag);
  if (attrs) for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (parent) parent.append(e);
  return e;
}

function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove("show"), 1900);
}

/* ---------- geometry ---------- */
const mctx = document.createElement("canvas").getContext("2d");
if (mctx) mctx.font = FONT;
function textBox(text) {
  const lines = String(text || "").split("\n");
  let w = 0;
  for (const l of lines) w = Math.max(w, mctx ? mctx.measureText(l).width : l.length * 7);
  return { lines, w, h: lines.length * LH };
}

function size(n) {
  const t = textBox(n.text);
  switch (n.type) {
    case "terminator": return { w: up10(Math.max(130, t.w + 56)), h: up10(Math.max(50, t.h + 26)) };
    case "decision":   return { w: up10(Math.max(180, t.w * 1.75 + 30)), h: up10(Math.max(100, t.h * 2 + 34)) };
    case "io":         return { w: up10(Math.max(160, t.w + 36 + SKEW * 2)), h: up10(Math.max(56, t.h + 30)) };
    case "subroutine": return { w: up10(Math.max(160, t.w + 60)), h: up10(Math.max(56, t.h + 30)) };
    default:           return { w: up10(Math.max(140, t.w + 36)), h: up10(Math.max(56, t.h + 30)) };
  }
}

function port(n, side) {
  const s = size(n);
  let hx = s.w / 2; const hy = s.h / 2;
  if (n.type === "io") hx -= SKEW / 2;
  if (side === "t") return { x: n.x, y: n.y - hy };
  if (side === "b") return { x: n.x, y: n.y + hy };
  if (side === "l") return { x: n.x - hx, y: n.y };
  return { x: n.x + hx, y: n.y };
}

function nearestSide(n, p) {
  let best = "t", bd = Infinity;
  for (const s of ["t", "r", "b", "l"]) {
    const d = dist(port(n, s), p);
    if (d < bd) { bd = d; best = s; }
  }
  return best;
}

function simplify(pts) {
  const out = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.x - p.x) < 0.01 && Math.abs(last.y - p.y) < 0.01) continue;
    out.push(p);
  }
  for (let i = out.length - 2; i > 0; i--) {
    const a = out[i - 1], b = out[i], c = out[i + 1];
    if ((Math.abs(a.x - b.x) < 0.01 && Math.abs(b.x - c.x) < 0.01) ||
        (Math.abs(a.y - b.y) < 0.01 && Math.abs(b.y - c.y) < 0.01)) out.splice(i, 1);
  }
  return out;
}

function route(e) {
  const a = getNode(e.from), b = getNode(e.to);
  if (!a || !b) return null;
  const s = port(a, e.fp), t = port(b, e.tp), ds = DIR[e.fp], dt = DIR[e.tp];
  const s1 = { x: s.x + ds.x * STUB, y: s.y + ds.y * STUB };
  const t1 = { x: t.x + dt.x * STUB, y: t.y + dt.y * STUB };
  const sh = ds.x !== 0, th = dt.x !== 0;
  let mid;
  if (sh && th) {
    const x = e.fp === e.tp
      ? (e.fp === "l" ? Math.min(s1.x, t1.x) : Math.max(s1.x, t1.x))
      : (s1.x + t1.x) / 2;
    mid = [{ x, y: s1.y }, { x, y: t1.y }];
  } else if (!sh && !th) {
    const y = e.fp === e.tp
      ? (e.fp === "t" ? Math.min(s1.y, t1.y) : Math.max(s1.y, t1.y))
      : (s1.y + t1.y) / 2;
    mid = [{ x: s1.x, y }, { x: t1.x, y }];
  } else if (sh) {
    mid = [{ x: t1.x, y: s1.y }];
  } else {
    mid = [{ x: s1.x, y: t1.y }];
  }
  const pts = simplify([s, s1, ...mid, t1, t]);
  return pts.length >= 2 ? pts : null;
}

function pathD(pts, r = 8) {
  let d = `M${pts[0].x} ${pts[0].y}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const p0 = pts[i - 1], p1 = pts[i], p2 = pts[i + 1];
    const l1 = dist(p0, p1), l2 = dist(p1, p2), rr = Math.min(r, l1 / 2, l2 / 2);
    const a = { x: p1.x + (p0.x - p1.x) / l1 * rr, y: p1.y + (p0.y - p1.y) / l1 * rr };
    const b = { x: p1.x + (p2.x - p1.x) / l2 * rr, y: p1.y + (p2.y - p1.y) / l2 * rr };
    d += ` L${a.x} ${a.y} Q${p1.x} ${p1.y} ${b.x} ${b.y}`;
  }
  const last = pts[pts.length - 1];
  return d + ` L${last.x} ${last.y}`;
}

function labelPos(e) {
  const a = getNode(e.from);
  const s = port(a, e.fp), d = DIR[e.fp];
  return { x: s.x + d.x * 20 + (d.x !== 0 ? 0 : 14), y: s.y + d.y * 20 + (d.x !== 0 ? -12 : 0) };
}

/* ---------- drawing ---------- */
function drawShape(g, type, w, h) {
  const x = -w / 2, y = -h / 2;
  if (type === "terminator") el("rect", { class: "n-shape", x, y, width: w, height: h, rx: h / 2 }, g);
  else if (type === "decision") el("polygon", { class: "n-shape", points: `0,${y} ${w / 2},0 0,${h / 2} ${x},0` }, g);
  else if (type === "io") el("polygon", { class: "n-shape", points: `${x + SKEW},${y} ${w / 2},${y} ${w / 2 - SKEW},${h / 2} ${x},${h / 2}` }, g);
  else {
    el("rect", { class: "n-shape", x, y, width: w, height: h }, g);
    if (type === "subroutine") {
      el("line", { class: "n-deco", x1: x + 14, y1: y, x2: x + 14, y2: h / 2 }, g);
      el("line", { class: "n-deco", x1: w / 2 - 14, y1: y, x2: w / 2 - 14, y2: h / 2 }, g);
    }
  }
}

function buildNode(n, live) {
  const s = size(n);
  const g = el("g", { class: "node" + (live && isSel("node", n.id) ? " selected" : ""), transform: `translate(${n.x} ${n.y})` });
  if (live) g.dataset.node = n.id;
  drawShape(g, n.type, s.w, s.h);
  const t = el("text", { class: "n-text" }, g);
  const lines = String(n.text || "").split("\n");
  lines.forEach((line, i) => {
    const ts = el("tspan", { x: 0, y: (i - (lines.length - 1) / 2) * LH }, t);
    ts.textContent = line || " ";
  });
  if (live) {
    for (const side of ["t", "r", "b", "l"]) {
      const p = port(n, side);
      const hit = el("circle", { class: "port-hit", cx: p.x - n.x, cy: p.y - n.y, r: 13 }, g);
      hit.dataset.port = side;
      el("circle", { class: "port", cx: p.x - n.x, cy: p.y - n.y, r: 5 }, g);
    }
  }
  return g;
}

function buildEdge(e, live) {
  const pts = route(e);
  if (!pts) return null;
  const g = el("g", { class: "edge" + (live && isSel("edge", e.id) ? " selected" : "") });
  if (live) g.dataset.edge = e.id;
  const n = pts.length, tip = pts[n - 1], prev = pts[n - 2], len = dist(prev, tip) || 1;
  const d = { x: (tip.x - prev.x) / len, y: (tip.y - prev.y) / len };
  const lp = pts.slice();
  lp[n - 1] = { x: tip.x - d.x * (ARROW - 1), y: tip.y - d.y * (ARROW - 1) };
  const path = pathD(lp);
  if (live) el("path", { class: "e-hit", d: path }, g);
  el("path", { class: "e-line", d: path }, g);
  const base = { x: tip.x - d.x * ARROW, y: tip.y - d.y * ARROW }, perp = { x: -d.y, y: d.x };
  el("polygon", {
    class: "e-arrow",
    points: `${tip.x},${tip.y} ${base.x + perp.x * 5},${base.y + perp.y * 5} ${base.x - perp.x * 5},${base.y - perp.y * 5}`
  }, g);
  if (e.label) {
    const p = labelPos(e);
    const t = el("text", { class: "e-label", x: p.x, y: p.y }, g);
    t.textContent = e.label;
  }
  return g;
}

/* ---------- canvas layers ---------- */
const defs = el("defs", null, svg);
const pattern = el("pattern", { id: "dots", width: GRID * 2, height: GRID * 2, patternUnits: "userSpaceOnUse" }, defs);
el("circle", { cx: 1, cy: 1, r: 1, style: "fill:var(--cv-dot)" }, pattern);
el("rect", { width: "100%", height: "100%", fill: "url(#dots)" }, svg);
const vp = el("g", null, svg);
const gEdges = el("g", null, vp), gNodes = el("g", null, vp), gGhost = el("g", null, vp);

function applyView() {
  vp.setAttribute("transform", `translate(${view.x} ${view.y}) scale(${view.k})`);
  pattern.setAttribute("patternTransform", `translate(${view.x} ${view.y}) scale(${view.k})`);
  $("zoomReadout").textContent = Math.round(view.k * 100) + "%";
}

function render() {
  applyView();
  gEdges.replaceChildren();
  gNodes.replaceChildren();
  for (const e of state.edges) { const g = buildEdge(e, true); if (g) gEdges.append(g); }
  for (const n of state.nodes) gNodes.append(buildNode(n, true));
  $("emptyHint").classList.toggle("show", state.nodes.length === 0);
  $("undoBtn").disabled = hi <= 0;
  $("redoBtn").disabled = hi >= history.length - 1;
  $("deleteBtn").disabled = !state.sel;
  $("snapBtn").classList.toggle("active", state.snap);
}

/* ---------- state, history, storage ---------- */
function serialize() {
  return JSON.stringify({
    nodes: state.nodes.map(({ id, type, x, y, text }) => ({ id, type, x, y, text })),
    edges: state.edges.map(({ id, from, fp, to, tp, label }) => ({ id, from, fp, to, tp, label }))
  });
}

function load(json) {
  const d = typeof json === "string" ? JSON.parse(json) : json;
  const sides = ["t", "r", "b", "l"];
  const nodes = (Array.isArray(d.nodes) ? d.nodes : [])
    .filter(n => n && TYPES.includes(n.type) && Number.isFinite(n.x) && Number.isFinite(n.y))
    .map(n => ({ id: String(n.id), type: n.type, x: n.x, y: n.y, text: String(n.text == null ? "" : n.text) }));
  const ids = new Set(nodes.map(n => n.id));
  const edges = (Array.isArray(d.edges) ? d.edges : [])
    .filter(e => e && ids.has(String(e.from)) && ids.has(String(e.to)) && sides.includes(e.fp) && sides.includes(e.tp))
    .map(e => ({ id: String(e.id), from: String(e.from), fp: e.fp, to: String(e.to), tp: e.tp, label: String(e.label || "") }));
  state.nodes = nodes;
  state.edges = edges;
  let max = 0;
  for (const o of [...nodes, ...edges]) { const m = /(\d+)$/.exec(o.id); if (m) max = Math.max(max, +m[1]); }
  seq = max + 1;
  if (state.sel && !(state.sel.kind === "node" ? getNode(state.sel.id) : getEdge(state.sel.id))) state.sel = null;
}

function commit() {
  const s = serialize();
  if (history[hi] === s) return;
  history = history.slice(0, hi + 1);
  history.push(s);
  if (history.length > 100) history.shift();
  hi = history.length - 1;
  try { localStorage.setItem(STORE, s); } catch (_) { /* storage may be blocked */ }
  render();
}

function undo() { if (hi > 0) { hi--; load(history[hi]); persist(); render(); } }
function redo() { if (hi < history.length - 1) { hi++; load(history[hi]); persist(); render(); } }
function persist() { try { localStorage.setItem(STORE, history[hi]); } catch (_) { /* ignore */ } }

function select(kind, id) { state.sel = kind ? { kind, id } : null; }

/* ---------- editing operations ---------- */
function addNode(type) {
  endEdit(true);
  const n = { id: uid("n"), type, x: 0, y: 0, text: DEFAULT_TEXT[type] };
  const s = size(n);
  const sel = state.sel && state.sel.kind === "node" ? getNode(state.sel.id) : null;
  let link = null;
  if (sel) {
    const ss = size(sel);
    let side = "b";
    if (sel.type === "decision" && state.edges.some(e => e.from === sel.id && e.fp === "b")) side = "r";
    if (!state.edges.some(e => e.from === sel.id && e.fp === side)) {
      if (side === "b") { n.x = sel.x; n.y = sel.y + ss.h / 2 + 50 + s.h / 2; }
      else { n.x = sel.x + ss.w / 2 + 80 + s.w / 2; n.y = sel.y; }
      link = { from: sel.id, fp: side, to: n.id, tp: OPP[side] };
    }
  }
  if (!link) {
    const r = svg.getBoundingClientRect();
    n.x = snapV((r.width / 2 - view.x) / view.k);
    n.y = snapV((r.height / 2 - view.y) / view.k);
    // avoid stacking exactly on an existing shape
    while (state.nodes.some(o => Math.abs(o.x - n.x) < 20 && Math.abs(o.y - n.y) < 20)) n.y += 60;
  }
  n.x = snapV(n.x); n.y = snapV(n.y);
  state.nodes.push(n);
  if (link) addEdge(link.from, link.fp, link.to, link.tp, true);
  select("node", n.id);
  commit();
  openEditor("node", n.id);
}

function nextBranchLabel(fromId) {
  const used = state.edges.filter(e => e.from === fromId).map(e => e.label);
  if (!used.includes("Yes")) return "Yes";
  if (!used.includes("No")) return "No";
  return "";
}

function addEdge(from, fp, to, tp, silent) {
  if (from === to) return false;
  if (state.edges.some(e => e.from === from && e.fp === fp && e.to === to && e.tp === tp)) return false;
  const src = getNode(from);
  const label = src && src.type === "decision" ? nextBranchLabel(from) : "";
  state.edges.push({ id: uid("e"), from, fp, to, tp, label });
  if (!silent) commit();
  return true;
}

function deleteSelected() {
  if (!state.sel) return;
  endEdit(true);
  if (state.sel.kind === "node") {
    const id = state.sel.id;
    state.nodes = state.nodes.filter(n => n.id !== id);
    state.edges = state.edges.filter(e => e.from !== id && e.to !== id);
  } else {
    state.edges = state.edges.filter(e => e.id !== state.sel.id);
  }
  state.sel = null;
  commit();
}

function duplicateSelected() {
  if (!state.sel || state.sel.kind !== "node") return;
  const n = getNode(state.sel.id);
  const c = { id: uid("n"), type: n.type, x: n.x + 40, y: n.y + 40, text: n.text };
  state.nodes.push(c);
  select("node", c.id);
  commit();
}

/* ---------- inline text editor ---------- */
function openEditor(kind, id) {
  endEdit(true);
  let cx, cy, bw, bh, text, single = false;
  if (kind === "node") {
    const n = getNode(id); if (!n) return;
    const s = size(n);
    text = n.text; cx = n.x; cy = n.y;
    if (n.type === "decision") { bw = s.w * 0.62; bh = s.h * 0.5; }
    else { bw = s.w - 30; bh = s.h - 16; }
  } else {
    const e = getEdge(id); if (!e) return;
    const p = labelPos(e);
    text = e.label; cx = p.x; cy = p.y; bw = 90; bh = 28; single = true;
  }
  const ta = document.createElement("textarea");
  ta.className = "inline-edit";
  ta.value = text;
  ta.spellcheck = false;
  ta.rows = 1;
  const k = view.k;
  const place = () => {
    ta.style.height = "auto";
    const h = Math.max(bh * k, ta.scrollHeight);
    ta.style.height = h + "px";
    ta.style.top = (cy * k + view.y - h / 2) + "px";
  };
  ta.style.width = Math.max(bw, 90) * k + "px";
  ta.style.left = (cx * k + view.x - Math.max(bw, 90) * k / 2) + "px";
  ta.style.fontSize = 14 * k + "px";
  ta.style.lineHeight = LH * k + "px";
  wrap.append(ta);
  editing = { kind, id, ta, single };
  place();
  ta.focus();
  ta.select();
  ta.addEventListener("input", place);
  ta.addEventListener("keydown", ev => {
    ev.stopPropagation();
    if (ev.key === "Enter" && !ev.shiftKey) { ev.preventDefault(); endEdit(true); }
    else if (ev.key === "Escape") { ev.preventDefault(); endEdit(false); }
  });
  ta.addEventListener("blur", () => endEdit(true));
}

function endEdit(save) {
  if (!editing) return;
  const { kind, id, ta, single } = editing;
  editing = null;
  const value = single ? ta.value.replace(/\n/g, " ").trim() : ta.value.replace(/\s+$/g, "");
  if (ta.isConnected) ta.remove();
  if (!save) return;
  if (kind === "node") {
    const n = getNode(id);
    if (n && value !== "") n.text = value;
  } else {
    const e = getEdge(id);
    if (e) e.label = value;
  }
  commit();
}

/* ---------- pointer interaction ---------- */
function toWorld(ev) {
  const r = svg.getBoundingClientRect();
  return { x: (ev.clientX - r.left - view.x) / view.k, y: (ev.clientY - r.top - view.y) / view.k };
}

function isDouble(kind, id, ev) {
  const now = performance.now();
  const hit = lastTap.kind === kind && lastTap.id === id && now - lastTap.t < 400 &&
              Math.hypot(ev.clientX - lastTap.x, ev.clientY - lastTap.y) < 12;
  lastTap = { t: hit ? 0 : now, kind, id, x: ev.clientX, y: ev.clientY };
  return hit;
}

function capture(ev) { try { svg.setPointerCapture(ev.pointerId); } catch (_) { /* unsupported */ } }

svg.addEventListener("pointerdown", ev => {
  if (ev.pointerType === "mouse" && ev.button === 2) return;
  endEdit(true);
  const tgt = ev.target instanceof Element ? ev.target : null;
  const portEl = tgt && tgt.closest("[data-port]");
  const nodeEl = tgt && tgt.closest("[data-node]");
  const edgeEl = tgt && tgt.closest("[data-edge]");
  const w = toWorld(ev);
  capture(ev);

  if (portEl && nodeEl) {
    const id = nodeEl.dataset.node;
    select("node", id);
    mode = { type: "connect", from: id, side: portEl.dataset.port, cur: w };
    svg.classList.add("connecting");
    render();
    return;
  }
  if (nodeEl) {
    const id = nodeEl.dataset.node, n = getNode(id);
    const dbl = isDouble("node", id, ev);
    select("node", id);
    render();
    if (dbl) { mode = null; openEditor("node", id); return; }
    mode = { type: "drag", id, ox: w.x - n.x, oy: w.y - n.y, sx: ev.clientX, sy: ev.clientY, moved: false };
    return;
  }
  if (edgeEl) {
    const id = edgeEl.dataset.edge;
    const dbl = isDouble("edge", id, ev);
    select("edge", id);
    render();
    mode = null;
    if (dbl) openEditor("edge", id);
    return;
  }
  const had = !!state.sel;
  select(null);
  mode = { type: "pan", sx: ev.clientX, sy: ev.clientY, vx: view.x, vy: view.y };
  svg.classList.add("panning");
  if (had) render();
});

svg.addEventListener("pointermove", ev => {
  if (!mode) return;
  if (mode.type === "drag") {
    if (!mode.moved && Math.hypot(ev.clientX - mode.sx, ev.clientY - mode.sy) < 4) return;
    mode.moved = true;
    const n = getNode(mode.id), w = toWorld(ev);
    n.x = snapV(w.x - mode.ox);
    n.y = snapV(w.y - mode.oy);
    render();
  } else if (mode.type === "pan") {
    view.x = mode.vx + (ev.clientX - mode.sx);
    view.y = mode.vy + (ev.clientY - mode.sy);
    applyView();
  } else if (mode.type === "connect") {
    mode.cur = toWorld(ev);
    const a = getNode(mode.from), p = port(a, mode.side);
    gGhost.replaceChildren();
    el("path", { class: "ghost-edge", d: `M${p.x} ${p.y} L${mode.cur.x} ${mode.cur.y}` }, gGhost);
    gNodes.querySelectorAll(".drop-target").forEach(x => x.classList.remove("drop-target"));
    const under = document.elementFromPoint(ev.clientX, ev.clientY);
    const ne = under && under.closest ? under.closest("[data-node]") : null;
    if (ne && ne.dataset.node !== mode.from) ne.classList.add("drop-target");
  }
});

function endPointer(ev, cancelled) {
  if (!mode) return;
  const m = mode;
  mode = null;
  svg.classList.remove("panning", "connecting");
  if (m.type === "drag" && m.moved) commit();
  if (m.type === "connect") {
    gGhost.replaceChildren();
    if (!cancelled) {
      const under = document.elementFromPoint(ev.clientX, ev.clientY);
      const ne = under && under.closest ? under.closest("[data-node]") : null;
      if (ne && ne.dataset.node !== m.from) {
        const target = getNode(ne.dataset.node);
        addEdge(m.from, m.side, target.id, nearestSide(target, toWorld(ev)));
        return;
      }
    }
    render();
  }
}
svg.addEventListener("pointerup", ev => endPointer(ev, false));
svg.addEventListener("pointercancel", ev => endPointer(ev, true));

function zoomAt(cx, cy, f) {
  const k2 = Math.min(2.5, Math.max(0.25, view.k * f));
  const r = svg.getBoundingClientRect(), px = cx - r.left, py = cy - r.top;
  view.x = px - (px - view.x) * (k2 / view.k);
  view.y = py - (py - view.y) * (k2 / view.k);
  view.k = k2;
  endEdit(true);
  applyView();
}
svg.addEventListener("wheel", ev => {
  ev.preventDefault();
  zoomAt(ev.clientX, ev.clientY, Math.exp(-ev.deltaY * (ev.ctrlKey ? 0.01 : 0.0015)));
}, { passive: false });

function bounds() {
  if (!state.nodes.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const grow = (x, y) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
  for (const n of state.nodes) { const s = size(n); grow(n.x - s.w / 2, n.y - s.h / 2); grow(n.x + s.w / 2, n.y + s.h / 2); }
  for (const e of state.edges) { const p = route(e); if (p) p.forEach(q => grow(q.x, q.y)); }
  return { x0, y0, x1, y1 };
}

function fit() {
  const b = bounds(), r = svg.getBoundingClientRect();
  if (!b) { view.x = r.width / 2; view.y = r.height / 2; view.k = 1; applyView(); return; }
  const bw = b.x1 - b.x0, bh = b.y1 - b.y0;
  view.k = Math.min(1.25, Math.max(0.25, Math.min((r.width - 80) / bw, (r.height - 80) / bh)));
  view.x = r.width / 2 - ((b.x0 + b.x1) / 2) * view.k;
  view.y = r.height / 2 - ((b.y0 + b.y1) / 2) * view.k;
  applyView();
}

/* ---------- keyboard ---------- */
document.addEventListener("keydown", ev => {
  const tag = ev.target && ev.target.tagName;
  if (tag === "TEXTAREA" || tag === "INPUT" || tag === "SELECT") return;
  if (tag === "BUTTON" && (ev.key === "Enter" || ev.key === " ")) return;
  const mod = ev.ctrlKey || ev.metaKey, key = ev.key.toLowerCase();
  if (mod && key === "z") { ev.preventDefault(); ev.shiftKey ? redo() : undo(); }
  else if (mod && key === "y") { ev.preventDefault(); redo(); }
  else if (mod && key === "d") { ev.preventDefault(); duplicateSelected(); }
  else if (ev.key === "Delete" || ev.key === "Backspace") { if (state.sel) { ev.preventDefault(); deleteSelected(); } }
  else if (ev.key === "Enter" || ev.key === "F2") { if (state.sel) { ev.preventDefault(); openEditor(state.sel.kind, state.sel.id); } }
  else if (ev.key === "Escape") { if (state.sel) { select(null); render(); } }
  else if (state.sel && state.sel.kind === "node" && ev.key.startsWith("Arrow")) {
    ev.preventDefault();
    const n = getNode(state.sel.id), d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[ev.key];
    n.x += d[0] * GRID; n.y += d[1] * GRID;
    commit();
  }
});

/* ---------- export / import ---------- */
function buildExportSVG() {
  const b = bounds();
  if (!b) return null;
  const pad = 30, x = b.x0 - pad, y = b.y0 - pad, w = b.x1 - b.x0 + pad * 2, h = b.y1 - b.y0 + pad * 2;
  const s = document.createElementNS(NS, "svg");
  s.setAttribute("xmlns", NS);
  s.setAttribute("width", Math.ceil(w));
  s.setAttribute("height", Math.ceil(h));
  s.setAttribute("viewBox", `${x} ${y} ${w} ${h}`);
  const st = el("style", null, s);
  const F = "Arial,Helvetica,sans-serif";
  st.textContent =
    `.n-shape{fill:#fff;stroke:#111;stroke-width:2}.n-deco{fill:none;stroke:#111;stroke-width:2}` +
    `.n-text{fill:#111;font:14px ${F};text-anchor:middle;dominant-baseline:central}` +
    `.e-line{fill:none;stroke:#111;stroke-width:2;stroke-linejoin:round}.e-arrow{fill:#111}` +
    `.e-label{fill:#111;font:bold 13px ${F};text-anchor:middle;dominant-baseline:central;paint-order:stroke;stroke:#fff;stroke-width:5px;stroke-linejoin:round}`;
  el("rect", { x, y, width: w, height: h, fill: "#fff" }, s);
  for (const e of state.edges) { const g = buildEdge(e, false); if (g) s.append(g); }
  for (const n of state.nodes) s.append(buildNode(n, false));
  return { svg: s, w: Math.ceil(w), h: Math.ceil(h) };
}

function download(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

function exportSVG() {
  const ex = buildExportSVG();
  if (!ex) return toast("Nothing to export yet");
  const xml = '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(ex.svg);
  download(new Blob([xml], { type: "image/svg+xml" }), "flowchart.svg");
  toast("Saved flowchart.svg");
}

function exportPNG() {
  const ex = buildExportSVG();
  if (!ex) return toast("Nothing to export yet");
  const scale = 2;
  const xml = new XMLSerializer().serializeToString(ex.svg);
  const url = URL.createObjectURL(new Blob([xml], { type: "image/svg+xml;charset=utf-8" }));
  const img = new Image();
  img.onload = () => {
    const c = document.createElement("canvas");
    c.width = ex.w * scale; c.height = ex.h * scale;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, c.width, c.height);
    URL.revokeObjectURL(url);
    c.toBlob(b => { if (b) { download(b, "flowchart.png"); toast("Saved flowchart.png"); } }, "image/png");
  };
  img.onerror = () => { URL.revokeObjectURL(url); toast("PNG export failed — try SVG"); };
  img.src = url;
}

function saveJSON() {
  if (!state.nodes.length) return toast("Nothing to save yet");
  download(new Blob([serialize()], { type: "application/json" }), "flowchart.json");
  toast("Saved flowchart.json");
}

/* ---------- examples ---------- */
const N = (id, type, x, y, text) => ({ id, type, x, y, text });
const E = (id, from, fp, to, tp, label) => ({ id, from, fp, to, tp, label: label || "" });
const EXAMPLES = {
  largest: {
    name: "Largest of two numbers",
    nodes: [
      N("n1", "terminator", 0, 0, "START"), N("n2", "io", 0, 100, "INPUT A, B"),
      N("n3", "decision", 0, 230, "A > B ?"), N("n4", "io", 0, 380, "OUTPUT A"),
      N("n5", "io", 260, 380, "OUTPUT B"), N("n6", "terminator", 0, 500, "END")
    ],
    edges: [
      E("e1", "n1", "b", "n2", "t"), E("e2", "n2", "b", "n3", "t"),
      E("e3", "n3", "b", "n4", "t", "Yes"), E("e4", "n3", "r", "n5", "t", "No"),
      E("e5", "n4", "b", "n6", "t"), E("e6", "n5", "b", "n6", "r")
    ]
  },
  sum: {
    name: "Sum of 1 to N (loop)",
    nodes: [
      N("n1", "terminator", 0, 0, "START"), N("n2", "io", 0, 100, "INPUT N"),
      N("n3", "process", 0, 210, "total ← 0\ncount ← 1"), N("n4", "decision", 0, 350, "count ≤ N ?"),
      N("n5", "process", 0, 490, "total ← total + count"), N("n6", "process", 0, 580, "count ← count + 1"),
      N("n7", "io", 300, 350, "OUTPUT total"), N("n8", "terminator", 300, 460, "END")
    ],
    edges: [
      E("e1", "n1", "b", "n2", "t"), E("e2", "n2", "b", "n3", "t"), E("e3", "n3", "b", "n4", "t"),
      E("e4", "n4", "b", "n5", "t", "Yes"), E("e5", "n5", "b", "n6", "t"), E("e6", "n6", "l", "n4", "l"),
      E("e7", "n4", "r", "n7", "l", "No"), E("e8", "n7", "b", "n8", "t")
    ]
  },
  validate: {
    name: "Validate an age (range check)",
    nodes: [
      N("n1", "terminator", 0, 0, "START"), N("n2", "io", 0, 100, "INPUT age"),
      N("n3", "decision", 0, 250, "age ≥ 0 AND\nage ≤ 120 ?"), N("n4", "io", 0, 420, "OUTPUT \"Valid age\""),
      N("n5", "terminator", 0, 530, "END"), N("n6", "io", 330, 250, "OUTPUT \"Invalid age\"")
    ],
    edges: [
      E("e1", "n1", "b", "n2", "t"), E("e2", "n2", "b", "n3", "t"),
      E("e3", "n3", "b", "n4", "t", "Yes"), E("e4", "n4", "b", "n5", "t"),
      E("e5", "n3", "r", "n6", "l", "No"), E("e6", "n6", "t", "n2", "r")
    ]
  }
};

function loadExample(key) {
  const ex = EXAMPLES[key];
  if (!ex) return;
  endEdit(false);
  state.sel = null;
  load({ nodes: ex.nodes, edges: ex.edges });
  commit();
  fit();
  toast("Loaded: " + ex.name);
}

/* ---------- UI wiring ---------- */
const sel = $("exampleSelect");
sel.append(new Option("Choose an example…", ""));
for (const k in EXAMPLES) sel.append(new Option(EXAMPLES[k].name, k));
sel.addEventListener("change", () => { if (sel.value) loadExample(sel.value); sel.value = ""; });

document.querySelectorAll("[data-add]").forEach(b => b.addEventListener("click", () => addNode(b.dataset.add)));
$("undoBtn").onclick = undo;
$("redoBtn").onclick = redo;
$("deleteBtn").onclick = deleteSelected;
$("snapBtn").onclick = () => { state.snap = !state.snap; render(); toast(state.snap ? "Snap to grid: on" : "Snap to grid: off"); };
$("zoomInBtn").onclick = () => { const r = svg.getBoundingClientRect(); zoomAt(r.left + r.width / 2, r.top + r.height / 2, 1.2); };
$("zoomOutBtn").onclick = () => { const r = svg.getBoundingClientRect(); zoomAt(r.left + r.width / 2, r.top + r.height / 2, 1 / 1.2); };
$("fitBtn").onclick = fit;
$("pngBtn").onclick = exportPNG;
$("svgBtn").onclick = exportSVG;
$("saveBtn").onclick = saveJSON;
$("openBtn").onclick = () => $("fileInput").click();
$("clearBtn").onclick = () => {
  if (!state.nodes.length) return;
  endEdit(false);
  state.nodes = []; state.edges = []; state.sel = null;
  commit();
  toast("Cleared — Ctrl+Z to undo");
};
$("fileInput").addEventListener("change", ev => {
  const f = ev.target.files && ev.target.files[0];
  ev.target.value = "";
  if (!f) return;
  const r = new FileReader();
  r.onload = () => {
    try {
      load(String(r.result));
      if (!state.nodes.length) throw new Error("empty");
      state.sel = null;
      commit();
      fit();
      toast("Opened " + f.name);
    } catch (_) { toast("That file isn't a valid flowchart"); }
  };
  r.readAsText(f);
});

/* theme, menu, footer year — same behaviour as the rest of the site */
const root = document.documentElement;
if (matchMedia("(prefers-color-scheme: dark)").matches) root.dataset.theme = "dark";
$("themeBtn").onclick = () => { root.dataset.theme = root.dataset.theme === "dark" ? "light" : "dark"; };
const navLinks = $("navLinks");
$("hamburger").onclick = () => navLinks.classList.toggle("open");
navLinks.querySelectorAll("a").forEach(a => a.addEventListener("click", () => navLinks.classList.remove("open")));
$("year").textContent = new Date().getFullYear();
window.addEventListener("resize", () => endEdit(true));

/* ---------- boot ---------- */
(function init() {
  let saved = null;
  try { saved = localStorage.getItem(STORE); } catch (_) { /* ignore */ }
  try { if (saved) load(saved); } catch (_) { state.nodes = []; state.edges = []; }
  history = [serialize()];
  hi = 0;
  render();
  fit();
})();
})();
