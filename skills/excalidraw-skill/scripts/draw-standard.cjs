#!/usr/bin/env node
/* eslint-disable no-console */

// Draws a scene in the standard (clean) style: sharp lines, Helvetica text,
// labels centered inside shapes. Replaces the whole canvas.
//
// Why two passes: the canvas server ignores fontFamily on bound labels
// (`label: {...}`), and the browser re-syncs free text with textAlign=left and
// width shrunk to fit. So each label line is a free text element; pass 1 lets
// the browser measure line widths, pass 2 redraws with every line centered.

const fs = require("node:fs");

const DEFAULT_URL = process.env.EXPRESS_SERVER_URL || "http://127.0.0.1:3000";
const FONT = "2"; // Helvetica
const LINE_HEIGHT = 1.15;
// Excalidraw line heights per font family; "mono" is an alias for "3" (Cascadia).
const LINE_HEIGHTS = { 1: 1.25, 2: 1.15, 3: 1.2 };
const fontOf = (f) => (f === undefined ? FONT : f === "mono" ? "3" : String(f));
const lineHeightOf = (font) => LINE_HEIGHTS[font] || LINE_HEIGHT;

function usage() {
  console.error(
    [
      "Usage:",
      "  node scripts/draw-standard.cjs --file <spec.json> [--url <canvasUrl>]",
      "",
      "Spec: {\"elements\": [...]} where each element is one of:",
      '  shape: {"id","type":"rectangle|ellipse|diamond","x","y","width","height",',
      '          "text"?: "line 1\\nline 2", "fontSize"?: 16, "backgroundColor"?, "strokeColor"?}',
      '  zone:  {"id","type":"rectangle","zone":true,"x","y","width","height",',
      '          "title"?: "Top-left heading", "backgroundColor"?, "strokeColor"?, "dashed"?}',
      '  text:  {"id","type":"text","x","y","text","fontSize"?, "strokeColor"?}',
      '  arrow: {"type":"arrow","start":"<shapeId>","end":"<shapeId>","label"?, "dashed"?}',
      "",
      "Optional extras (all backward compatible):",
      '  shape: "fontFamily"?: "2"|"1"|"mono", "textColor"?, "textAlign"?: "left" (lines start 12px in),',
      '         "strokeWidth"?, "square"?: true (square corners, e.g. for byte-strip cells)',
      '  text:  "fontFamily"?: "2"|"1"|"mono", "align"?: "left"|"center"|"right" (x is the left edge,',
      "         centre or right edge; center/right split lines into <id>-l<k> elements)",
      '  free arrow: {"id"?,"type":"arrow","points":[[x,y],...] (absolute), "dashed"?, "strokeColor"?,',
      '         "strokeWidth"?, "startArrowhead"?: "arrow"|null (default null), "endArrowhead"?: "arrow"|null',
      '         (default "arrow"), "label"?: "line 1\\nline 2", "labelSide"?: "above"|"below"|"left"|"right"',
      '         (default "above"; placed beside the line, never on it), "labelOffset"?: [dx,dy],',
      '         "labelColor"?, "labelSize"?: 14}',
      '  line:  {"id"?,"type":"line","points":[[x,y],...] (absolute), "dashed"?, "strokeColor"?, "strokeWidth"?}',
      "Free arrows and lines are drawn in spec order (put lifelines before the boxes that sit on them);",
      "shape-bound arrows are drawn last, as before.",
      "The browser canvas must be open (it measures text widths).",
    ].join("\n"),
  );
  process.exit(2);
}

function parseArgs(argv) {
  const out = { url: DEFAULT_URL, file: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--url") out.url = argv[++i];
    else if (argv[i] === "--file") out.file = argv[++i];
  }
  if (!out.file) usage();
  return out;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function freeText(id, x, y, text, fontSize, strokeColor, groupIds, font = FONT) {
  return {
    id, type: "text", x, y, text, fontSize,
    width: text.length * fontSize * 0.5, height: fontSize * lineHeightOf(font),
    fontFamily: font, strokeColor: strokeColor || "#1e1e1e", roughness: 0,
    ...(groupIds ? { groupIds } : {}),
  };
}

// Lines of `text`, one element each, aligned on anchor x: "left" (x = left edge),
// "center" (x = centre) or "right" (x = right edge), first line top at y.
function alignedLines(id, x, y, text, fontSize, color, align, font, widths, groupIds) {
  const lh = fontSize * lineHeightOf(font);
  return text.split("\n").map((ln, k) => {
    const t = freeText(`${id}-l${k}`, 0, +(y + k * lh).toFixed(1), ln, fontSize, color, groupIds, font);
    if (widths[t.id]) t.width = widths[t.id];
    const dx = align === "center" ? t.width / 2 : align === "right" ? t.width : 0;
    t.x = +(x - dx).toFixed(1);
    return t;
  });
}

// Free arrow or line from absolute points; the label sits beside the line's bounding box.
function freeLinear(a, id, widths) {
  const pts = a.points.map((p) => (Array.isArray(p) ? p : [p.x, p.y]));
  const [x0, y0] = pts[0];
  const el = {
    id, type: a.type, x: x0, y: y0, points: pts.map(([x, y]) => [x - x0, y - y0]),
    roughness: 0, strokeColor: a.strokeColor || "#1e1e1e",
    ...(a.dashed ? { strokeStyle: "dashed" } : {}),
    ...(a.strokeWidth ? { strokeWidth: a.strokeWidth } : {}),
  };
  if (a.type === "arrow") {
    el.startArrowhead = a.startArrowhead === undefined ? null : a.startArrowhead;
    el.endArrowhead = a.endArrowhead === undefined ? "arrow" : a.endArrowhead;
  }
  const out = [el];
  if (!a.label) return out;
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const size = a.labelSize || 14;
  const font = fontOf(a.labelFontFamily);
  const n = a.label.split("\n").length;
  const h = n * size * lineHeightOf(font);
  const side = a.labelSide || "above";
  const [dx, dy] = a.labelOffset || [0, 0];
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;
  const place = {
    above: ["center", midX, minY - 6 - h],
    below: ["center", midX, maxY + 6],
    left: ["right", minX - 8, midY - h / 2],
    right: ["left", maxX + 8, midY - h / 2],
  }[side];
  out.push(...alignedLines(`${id}-lbl`, place[1] + dx, place[2] + dy, a.label, size,
    a.labelColor || "#495057", place[0], font, widths));
  return out;
}

// Expands the spec into REST elements; `widths` maps line-text id -> measured width.
function expand(spec, widths) {
  const out = [];
  const shapes = {};
  let arrowN = 0;
  let freeN = 0;
  for (const s of spec.elements) {
    if ((s.type === "arrow" || s.type === "line") && s.points) {
      out.push(...freeLinear(s, s.id || `free-${freeN++}`, widths));
      continue;
    }
    if (s.type === "arrow") continue;
    if (s.type === "text") {
      const font = fontOf(s.fontFamily);
      if (s.align === "center" || s.align === "right") {
        out.push(...alignedLines(s.id, s.x, s.y, s.text, s.fontSize || 16, s.strokeColor, s.align, font, widths));
      } else {
        out.push(freeText(s.id, s.x, s.y, s.text, s.fontSize || 16, s.strokeColor, undefined, font));
      }
      continue;
    }
    shapes[s.id] = s;
    const shape = {
      id: s.id, type: s.type, x: s.x, y: s.y, width: s.width, height: s.height,
      backgroundColor: s.backgroundColor || (s.zone ? "#f8f9fa" : "#ffffff"),
      strokeColor: s.strokeColor || (s.zone ? "#868e96" : "#1e1e1e"),
      fillStyle: "solid", roughness: 0,
      roundness: s.zone || s.square || s.type !== "rectangle" ? null : { type: 3 },
      ...(s.dashed ? { strokeStyle: "dashed" } : {}),
      ...(s.strokeWidth ? { strokeWidth: s.strokeWidth } : {}),
    };
    if (s.zone) {
      out.push(shape);
      if (s.title) out.push(freeText(`${s.id}-title`, s.x + 15, s.y + 10, s.title, s.fontSize || 18, s.strokeColor));
      continue;
    }
    if (!s.text) { out.push(shape); continue; }
    const group = [`g-${s.id}`];
    shape.groupIds = group;
    out.push(shape);
    const fs_ = s.fontSize || 16;
    const font = fontOf(s.fontFamily);
    const lines = s.text.split("\n");
    const lh = fs_ * lineHeightOf(font);
    const top = s.y + (s.height - lines.length * lh) / 2;
    lines.forEach((ln, k) => {
      const id = `${s.id}-l${k}`;
      const t = freeText(id, 0, +(top + k * lh).toFixed(1), ln, fs_, s.textColor || s.strokeColor, group, font);
      if (widths[id]) t.width = widths[id];
      t.x = s.textAlign === "left" ? s.x + 12 : +(s.x + (s.width - t.width) / 2).toFixed(1);
      out.push(t);
    });
  }
  for (const a of spec.elements.filter((e) => e.type === "arrow" && !e.points)) {
    const id = a.id || `arrow-${arrowN++}`;
    out.push({
      id, type: "arrow", x: 0, y: 0, start: { id: a.start }, end: { id: a.end },
      roughness: 0, strokeColor: a.strokeColor || "#1e1e1e",
      ...(a.dashed ? { strokeStyle: "dashed" } : {}),
    });
    if (a.label) {
      const [p, q] = [shapes[a.start], shapes[a.end]];
      const mx = (p.x + p.width / 2 + q.x + q.width / 2) / 2;
      const my = (p.y + p.height / 2 + q.y + q.height / 2) / 2;
      const t = freeText(`${id}-lbl`, 0, my - 24, a.label, 14, "#495057");
      if (widths[t.id]) t.width = widths[t.id];
      t.x = +(mx - t.width / 2).toFixed(1);
      out.push(t);
    }
  }
  return out;
}

async function api(base, method, path, body) {
  const res = await fetch(`${base}${path}`, {
    method, headers: { "Content-Type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.success === false) throw new Error(`${method} ${path} failed: ${res.status} ${JSON.stringify(json)}`);
  return json;
}

async function getElements(base) {
  const d = await api(base, "GET", "/api/elements");
  return d.elements || d;
}

async function replaceScene(base, elements) {
  await api(base, "DELETE", "/api/elements/clear");
  await sleep(3000); // let the browser's auto-sync settle so it can't re-inject old elements
  await api(base, "POST", "/api/elements/batch", { elements });
  await sleep(4000); // browser measures and syncs back
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const base = args.url.replace(/\/$/, "");
  const spec = JSON.parse(fs.readFileSync(args.file, "utf8"));

  await replaceScene(base, expand(spec, {}));
  const measured = (await getElements(base)).filter((e) => e.type === "text" && e.syncedAt);
  if (!measured.length) {
    console.error("No browser synced the canvas: open the canvas URL in a browser, then rerun.");
    process.exit(1);
  }
  const widths = Object.fromEntries(measured.map((e) => [e.id, e.width]));

  const final = expand(spec, widths);
  await replaceScene(base, final);
  const after = await getElements(base);
  const bound = after.filter((e) => e.containerId).length;
  console.log(JSON.stringify({ expected: final.length, onCanvas: after.length, boundTexts: bound }));
  if (after.length !== final.length || bound) process.exit(1);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
