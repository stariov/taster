"use strict";
// Taster user interface.

const $ = (sel, root = document) => root.querySelector(sel);
const el = (tag, attrs = {}, ...children) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "html") e.innerHTML = v;
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(c));
  return e;
};

// ------------------------------------------------------------------ state
const S = {
  devices: [], dev: null, kb: null, def: null, defSource: null,
  protocol: 0, layers: 4, rows: 0, cols: 0, keymap: null, encoders: null, encoderIds: [],
  kc: null, layout: null, optionLabels: [], options: [], layer: 0,
  sel: null, undo: [], pickerCat: "basic", macros: null, macroInfo: {count: 0, size: 0},
  menus: [], tab: "keymap", firmware: null, connecting: false,
  dfu: [], dfuUtil: false, ruleDfu: false,  // keyboards in firmware-update mode, and what installing needs
};

// ------------------------------------------------------------------ small UI helpers
let toastTimer;
function toast(msg, error = false) {
  const t = $("#toast");
  t.textContent = msg;
  t.className = "toast" + (error ? " error" : "");
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), error ? 6000 : 2200);
}
function modal(body, buttons) {
  return new Promise((resolve) => {
    $("#modal-body").replaceChildren(...(Array.isArray(body) ? body : [body]));
    const acts = $("#modal-actions");
    acts.replaceChildren(...buttons.map(([label, value, cls]) =>
      el("button", {class: cls || "", onclick: () => { $("#modal").hidden = true; resolve(value); }}, label)));
    $("#modal").hidden = false;
    acts.lastChild.focus();
  });
}
const confirmBox = (title, text, ok = "Continue", cls = "primary") =>
  modal([el("h2", {}, title), el("p", {}, text)], [["Cancel", false, "ghost"], [ok, true, cls]]);
function pickFile(accept) {
  return new Promise((resolve) => {
    const inp = $("#file-input");
    inp.accept = accept;
    inp.value = "";
    inp.onchange = () => resolve(inp.files[0] || null);
    inp.click();
  });
}
function download(name, text) {
  const a = el("a", {href: URL.createObjectURL(new Blob([text], {type: "application/json"})), download: name});
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
function handleError(e) {
  console.error(e);
  if (e.kind === "gone" || e.kind === "timeout" || e.kind === "permission") {
    toast(e.message, true);
    disconnect();
  } else if (e.kind === "server") {
    showServerGone();
  } else toast(e.message || String(e), true);
}
const guard = (fn) => async (...a) => { try { await fn(...a); } catch (e) { handleError(e); } };

// ------------------------------------------------------------------ look: liquid glass
// Glass like Apple's: a clear rim that bends the backdrop like a lens, and a frosted middle. Done with an SVG filter
// per element size, used in backdrop-filter. The map image holds the bend (red = x, green = y, pulling content in
// from further inside, so nothing outside the element is sampled) and the rim mask (blue). Only Chromium supports
// SVG filters in backdrop-filter; other browsers keep the plain frosted glass from the CSS.
const GLASS = {on: !!window.chrome && typeof ResizeObserver === "function", svg: null, ro: null, filters: new Map(), n: 0};
function glassMap(w, h, r, band) {
  const k = 0.5, cw = Math.max(2, Math.round(w * k)), ch = Math.max(2, Math.round(h * k));  // half resolution is plenty
  const c = el("canvas", {width: cw, height: ch});
  const ctx = c.getContext("2d"), img = ctx.createImageData(cw, ch), d = img.data;
  const hw = w / 2, hh = h / 2;
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      // rounded-rectangle distance field: how far inside the rim, and which way is outward
      const px = (x + 0.5) / k - hw, py = (y + 0.5) / k - hh;
      const qx = Math.abs(px) - (hw - r), qy = Math.abs(py) - (hh - r);
      let nx, ny, dist;
      if (qx > 0 && qy > 0) {
        const l = Math.hypot(qx, qy);
        nx = (qx / l) * Math.sign(px); ny = (qy / l) * Math.sign(py); dist = r - l;
      } else if (qx > qy) { nx = Math.sign(px); ny = 0; dist = r - qx; } else { nx = 0; ny = Math.sign(py); dist = r - qy; }
      const t = Math.max(0, 1 - dist / band), s = t * t;  // strongest at the rim, nothing in the middle
      const i = (y * cw + x) * 4;
      d[i] = 128 - nx * s * 127; d[i + 1] = 128 - ny * s * 127; d[i + 2] = 255 * t * t * (3 - 2 * t); d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c.toDataURL();
}
function glassFilter(w, h, r, band, blur) {
  const key = `${w}x${h}x${r}x${band}x${blur}`;
  if (GLASS.filters.has(key)) return GLASS.filters.get(key);
  if (!GLASS.svg) {
    GLASS.svg = document.createElementNS(SVGNS, "svg");
    GLASS.svg.setAttribute("aria-hidden", "true");
    GLASS.svg.setAttribute("style", "position:absolute;width:0;height:0");
    document.body.append(GLASS.svg);
  }
  const id = "fw-glass-" + ++GLASS.n;
  const mk = (tag, attrs) => {
    const n = document.createElementNS(SVGNS, tag);
    for (const [a, v] of Object.entries(attrs)) n.setAttribute(a, v);
    return n;
  };
  const f = mk("filter", {id, x: 0, y: 0, width: w, height: h, filterUnits: "userSpaceOnUse", "color-interpolation-filters": "sRGB"});
  f.append(
    mk("feImage", {href: glassMap(w, h, r, band), x: 0, y: 0, width: w, height: h, preserveAspectRatio: "none", result: "map"}),
    mk("feGaussianBlur", {in: "SourceGraphic", stdDeviation: blur, edgeMode: "duplicate", result: "frost"}),
    mk("feDisplacementMap", {in: "SourceGraphic", in2: "map", scale: band * 1.6, xChannelSelector: "R", yChannelSelector: "G", result: "bent"}),
    mk("feGaussianBlur", {in: "bent", stdDeviation: 0.6, result: "bentSoft"}),
    mk("feColorMatrix", {in: "map", type: "matrix", values: "0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 1 0 0", result: "rim"}),
    mk("feComposite", {in: "bentSoft", in2: "rim", operator: "in", result: "clearRim"}),
    mk("feMerge", {}));
  f.lastChild.append(mk("feMergeNode", {in: "frost"}), mk("feMergeNode", {in: "clearRim"}));
  GLASS.svg.append(f);
  GLASS.filters.set(key, id);
  if (GLASS.filters.size > 80) {  // forget the oldest sizes nothing uses any more
    for (const [oldKey, oldId] of GLASS.filters) {
      if (GLASS.filters.size <= 60) break;
      if (document.querySelector(`[data-lens="${oldId}"]`)) continue;
      GLASS.filters.delete(oldKey);
      document.getElementById(oldId)?.remove();
    }
  }
  return id;
}
// Every glass panel gets its lens automatically: whatever matches LENS, as soon as it is in the page and has a
// size. Corner radius comes from its CSS; --lens (rim width), --frost (blur of the middle) and --sat can tune it.
const LENS = ".modal-card, .toast";  // real glass only; the rest is painted (see style.css)
function lensApply(node) {
  const w = node.offsetWidth, h = node.offsetHeight;
  if (!w || !h || !node.isConnected) return;
  const cs = getComputedStyle(node), num = (v, d) => (Number.isFinite(parseFloat(v)) ? parseFloat(v) : d);
  const r = Math.round(Math.min(num(cs.borderTopLeftRadius, 0), w / 2, h / 2));
  const band = Math.round(Math.min(num(cs.getPropertyValue("--lens"), 18), w / 4, h / 4));
  const id = glassFilter(w, h, r, band, num(cs.getPropertyValue("--frost"), 10));
  node.dataset.lens = id;
  node.style.backdropFilter = `url(#${id}) saturate(${num(cs.getPropertyValue("--sat"), 180)}%)`;
}
const lensNodes = (root) => (root.nodeType !== 1 ? [] : [...(root.matches(LENS) ? [root] : []), ...root.querySelectorAll(LENS)]);
function lensStart() {
  if (!GLASS.on) return;
  GLASS.ro = new ResizeObserver((entries) => { for (const e of entries) lensApply(e.target); });
  new MutationObserver((muts) => {
    for (const m of muts) {
      for (const n of m.removedNodes) for (const g of lensNodes(n)) GLASS.ro.unobserve(g);
      for (const n of m.addedNodes) for (const g of lensNodes(n)) GLASS.ro.observe(g);
    }
  }).observe(document.body, {childList: true, subtree: true});
  for (const g of lensNodes(document.body)) GLASS.ro.observe(g);
}

// The backdrop, painted once (again after a resize): sharp into a canvas behind the page, and blurred into a small
// image that the scrolling panels show as their glass (--frosted in style.css). Layers from bottom to top.
// Clouds: [x, y, radius x, radius y] as parts of the window, color, opacity, where they have faded out.
const BACKDROP = {
  clouds: [
    [.48, .54, .28, .32, "255,216,150", .55, .70], [.80, .88, .40, .46, "255,120,158", .60, .72],
    [.86, .12, .30, .36, "255,188,100", .86, .70], [.14, .18, .34, .40, "255,108,78", .80, .70],
    [.60, .10, .16, .20, "190,150,255", .40, .70], [.92, .56, .20, .24, "255,146,86", .55, .70],
    [.24, .84, .26, .30, "128,168,255", .50, .70],
  ],
  // [x, y, radius in px, line width (0 = filled disc), color, opacity]: crisp edges for the real glass to bend
  shapes: [[.38, .20, 66.5, 3, "255,255,255", .5], [.70, .76, 76.5, 0, "255,236,220", .40],
    [.80, .34, 163, 4, "255,255,255", .55], [.30, .66, 120.5, 0, "255,255,255", .30]],
};
function drawBackdrop(ctx, w, h) {
  ctx.fillStyle = "#fcefe6";
  ctx.fillRect(0, 0, w, h);
  for (const [x, y, rx, ry, rgb, a, end] of BACKDROP.clouds) {
    ctx.save();
    ctx.translate(x * w, y * h);
    ctx.scale(rx * w, ry * h);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, `rgba(${rgb},${a})`);
    g.addColorStop(end, `rgba(${rgb},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  }
  for (const [x, y, r, line, rgb, a] of BACKDROP.shapes) {
    ctx.beginPath();
    ctx.arc(x * w, y * h, r, 0, 2 * Math.PI);
    if (line) { ctx.lineWidth = line; ctx.strokeStyle = `rgba(${rgb},${a})`; ctx.stroke(); }
    else { ctx.fillStyle = `rgba(${rgb},${a})`; ctx.fill(); }
  }
}
function paintBackdrop() {
  const w = innerWidth, h = innerHeight, dpr = devicePixelRatio || 1;
  let sharp = $("#backdrop");
  if (!sharp) {
    sharp = el("canvas", {id: "backdrop", "aria-hidden": "true"});
    document.body.prepend(sharp);
  }
  sharp.width = Math.round(w * dpr);
  sharp.height = Math.round(h * dpr);
  const sc = sharp.getContext("2d");
  sc.scale(dpr, dpr);
  drawBackdrop(sc, w, h);
  // the blurred copy at a quarter of the size (the blur hides it). Painted with a margin, so the blur doesn't pull
  // in emptiness at the window's edges.
  const q = 4, m = 40, bw = Math.ceil(w / q), bh = Math.ceil(h / q);
  const big = el("canvas", {width: bw + 2 * m / q, height: bh + 2 * m / q});
  const bc = big.getContext("2d");
  bc.scale(1 / q, 1 / q);
  bc.translate(m, m);
  bc.fillStyle = "#fcefe6";
  bc.fillRect(-m, -m, w + 2 * m, h + 2 * m);
  drawBackdrop(bc, w, h);
  const frost = el("canvas", {width: bw, height: bh});
  const fc = frost.getContext("2d");
  fc.filter = "blur(5px) saturate(180%)";  // ignored where unsupported: the downscaling alone still softens it
  fc.drawImage(big, -m / q, -m / q);
  document.documentElement.style.setProperty("--frosted", `url(${frost.toDataURL("image/jpeg", 0.9)})`);
}
let backdropTimer = 0;
addEventListener("resize", () => { clearTimeout(backdropTimer); backdropTimer = setTimeout(paintBackdrop, 150); });

// ------------------------------------------------------------------ connection
async function scan() {
  if (S.connecting) return;
  let data;
  try { data = await API.call("GET", "devices"); } catch (e) { return handleError(e); }
  S.devices = data.devices;
  S.dfu = data.dfu || []; S.dfuUtil = data.dfuUtil; S.ruleDfu = data.ruleDfu;
  if (S.dev) {  // still plugged in?
    if (!S.devices.some((d) => d.path === S.dev.path && d.access)) disconnect();
    return;
  }
  const usable = S.devices.filter((d) => d.access);
  const sel = $("#device-select");
  if (!usable.length && fwActive()) {
    // the firmware wizard keeps the screen while the keyboard is in update mode or restarting
  } else if (!usable.length && S.dfu.length) {
    showStatus("A keyboard is waiting in firmware-update mode", [
      el("p", {}, "It doesn’t work as a keyboard in this mode. This happens after restarting it into update mode, or when an install was interrupted. Nothing is broken."),
      el("p", {}, el("button", {class: "primary", onclick: guard(fwStartRescue)}, "Install firmware…")),
      el("p", {class: "muted"}, "To use it normally instead, unplug it and plug it back in."),
    ]);
  } else if (!S.devices.length) {
    showStatus("Looking for your keyboard…", [
      el("p", {}, "Plug in your keyboard. Taster finds it automatically."),
      el("p", {class: "muted"}, "Taster works with keyboards whose firmware supports VIA (for example the Keychron Q and V series)."),
    ]);
  } else if (!usable.length) {
    const d = S.devices[0];
    showStatus(`${d.name} found, but Taster may not talk to it`, [
      el("p", {}, "Linux only lets programs access keyboards like this with a permission rule. Install it once with this command, run in Taster’s folder (see README.md):"),
      el("pre", {}, "sudo sh -c 'install -m 644 70-taster.rules /etc/udev/rules.d/ && udevadm control --reload-rules && udevadm trigger --subsystem-match=hidraw --action=change'"),
      el("p", {}, "Then unplug the keyboard and plug it back in once."),
      el("p", {class: "muted"}, `Device: ${d.path}`),
    ]);
  } else if (usable.length === 1) {
    connect(usable[0]);
  } else {
    sel.replaceChildren(...usable.map((d, i) => el("option", {value: i}, d.name)));
    sel.hidden = false;
    sel.onchange = () => connect(usable[+sel.value]);
    connect(usable[0]);
  }
}

function showStatus(title, body) {
  $("#status-title").textContent = title;
  $("#status-body").replaceChildren(...body);
  for (const v of document.querySelectorAll(".view")) v.hidden = v.id !== "view-status";
  $("#tabs").hidden = true;
  $("#page-head").hidden = true;
  $("#device-name").textContent = "";
}

function disconnect() {
  stopTester();
  L.values = null;
  S.dev = null;
  S.kb = null;
  $("#device-select").hidden = true;
  if (fwActive()) {
    $("#device-name").textContent = "";
    return renderFirmware();
  }
  showStatus("Looking for your keyboard…", [el("p", {}, "The keyboard was disconnected. Plug it in again.")]);
}

function showServerGone() {
  stopTester();
  fwStop();
  S.dev = null;
  clearInterval(scanTimer);
  showStatus("Taster was closed", [el("p", {}, "Start Taster again from your app menu, or run “taster” in a terminal. You can close this window.")]);
}

async function connect(dev) {
  S.connecting = true;
  try {
    const kb = new Keyboard(dev);
    const protocol = await kb.protocol();
    if (!protocol) throw new Error("This keyboard does not answer VIA commands.");
    S.dev = dev; S.kb = kb; S.protocol = protocol;
    $("#device-name").textContent = dev.name;
    let defData = null;
    try { defData = await API.call("GET", `definition?vid=${dev.vid}&pid=${dev.pid}`); } catch (e) { if (e.kind !== "nodef") throw e; }
    if (!defData) return showNoDefinition();
    await loadKeyboard(defData);
  } catch (e) {
    S.dev = null; S.kb = null;
    handleError(e);
  } finally {
    S.connecting = false;
  }
}

function showNoDefinition() {
  const d = S.dev;
  const id = `${KEYCODES.forKeyboard({protocol: 12}).hex(d.vid)}:${KEYCODES.forKeyboard({protocol: 12}).hex(d.pid)}`;
  showStatus(`${d.name}: layout file needed`, [
    el("p", {}, "To show your keyboard, Taster needs its layout file (a “VIA definition”, a .json file). Keyboard makers publish them; for Keychron keyboards it is on the Keychron website next to the firmware for your model, usually as a .json or .zip file."),
    el("p", {}, el("button", {class: "primary", onclick: guard(importDefinition)}, "Load layout file (.json or .zip)…")),
    el("p", {class: "muted"}, `Keyboard ID: ${id}. The file must have the same vendorId and productId.`),
  ]);
  $("#device-name").textContent = d.name;
}

async function importDefinition() {
  const f = await pickFile(".json,.zip,application/json,application/zip");
  if (!f) return;
  const res = await API.call("POST", "definition", await f.arrayBuffer(), true);
  if (S.dev && (res.vid !== S.dev.vid || res.pid !== S.dev.pid)) {
    await API.call("DELETE", `definition?vid=${res.vid}&pid=${res.pid}`);
    throw new Error(`That file is for a different keyboard (${res.definition.name || "unknown"}).`);
  }
  toast("Layout file loaded.");
  if (S.dev) await loadKeyboard(res);
}

async function loadKeyboard({definition: def, source}) {
  const kb = S.kb;
  S.def = def; S.defSource = source;
  S.rows = def.matrix.rows; S.cols = def.matrix.cols;
  S.layers = await kb.layerCount();
  S.layout = KLE.parse(def.layouts.keymap);
  S.optionLabels = def.layouts.labels || [];
  S.options = KLE.unpackOptions(await kb.layoutOptions(), S.optionLabels);
  S.macroInfo = await kb.macroInfo();
  S.firmware = await kb.firmwareVersion();
  const lighting = (def.keycodes || []).includes("qmk_lighting") || (def.lighting && def.lighting !== "none");
  S.kc = KEYCODES.forKeyboard({protocol: S.protocol, layers: S.layers, macros: S.macroInfo.count,
                               customKeycodes: def.customKeycodes || [], lighting: !!lighting});
  S.keymap = await kb.readKeymap(S.layers, S.rows, S.cols);
  S.encoderIds = [...new Set(S.layout.keys.filter((k) => k.encoder != null).map((k) => k.encoder))];
  S.encoders = null;
  if (S.encoderIds.length && (await kb.getEncoder(0, S.encoderIds[0], false)) != null) {
    S.encoders = [];
    for (let l = 0; l < S.layers; l++) {
      S.encoders[l] = {};
      for (const id of S.encoderIds) S.encoders[l][id] = [await kb.getEncoder(l, id, false), await kb.getEncoder(l, id, true)];
    }
  }
  S.menus = resolveMenus(def);
  L.values = null;
  S.layer = Math.min(S.layer, S.layers - 1);
  S.sel = null; S.undo = [];
  S.macros = null;
  $("#tabs").hidden = false;
  showTab(S.tab);
}

// ------------------------------------------------------------------ tabs
const PAGES = {
  keymap: ["Keymap", "Click a key, then choose what it should do. Each change is stored on the keyboard right away."],
  lighting: ["Lighting", "Pick a preset or fine-tune the effect. You see it live on the keyboard; nothing is kept until you save."],
  macros: ["Macros", "Text and key sequences your keyboard types for you."],
  firmware: ["Firmware", "Install new firmware on your keyboard, step by step. Taster checks the file first and saves a backup."],
  tester: ["Key tester", "Press every key. Keys light up while pressed and turn green once they worked. This reads the switches directly, so keys that do nothing on the computer show up too."],
  settings: ["Settings", "Backups, keyboard details and resets."],
};
function showTab(tab) {
  S.tab = tab;
  $("#page-head").hidden = false;
  $("#page-title").textContent = PAGES[tab][0];
  $("#page-sub").textContent = PAGES[tab][1];
  for (const b of document.querySelectorAll("#tabs button")) b.classList.toggle("active", b.dataset.tab === tab);
  for (const v of document.querySelectorAll(".view")) v.hidden = v.id !== "view-" + tab;
  if (tab !== "tester") stopTester();
  if (tab === "keymap") renderKeymap();
  if (tab === "lighting") guard(renderLighting)();
  if (tab === "macros") guard(renderMacros)();
  if (tab === "tester") renderTester();
  if (tab === "firmware") guard(renderFirmware)();
  if (tab === "settings") renderSettings();
}
$("#tabs").addEventListener("click", guard(async (e) => {
  const tab = e.target.closest("button")?.dataset.tab;
  if (!tab) return;
  if (S.tab === "lighting" && tab !== "lighting" && lightingDirty()) {
    const what = await modal([el("h2", {}, "Lighting not saved"),
      el("p", {}, "The keyboard shows a preview. Save it to the keyboard, or go back to the saved lighting?")],
      [["Keep editing", null, "ghost"], ["Discard", "discard"], ["Save", "save", "primary"]]);
    if (!what) return;
    if (what === "save") await lightingSave(); else await lightingDiscard();
  }
  showTab(tab);
}));

// ------------------------------------------------------------------ keyboard drawing
function visibleKeys() {
  return S.layout.keys.filter((k) => k.group < 0 || S.options[k.group] === k.option);
}
function unitSize(wrap) {
  const avail = Math.max(300, (wrap.clientWidth || window.innerWidth - 40) - 100);  // minus paddings of wrap and case
  return Math.max(28, Math.min(60, Math.floor(avail / S.layout.width)));
}

function drawBoard(board, {legend, onClick, isSelected, extraClass}) {
  const U = unitSize(board.parentElement);
  const inner = el("div", {class: "inner", style: `width:${S.layout.width * U}px;height:${S.layout.height * U}px`});
  const gap = Math.max(2, Math.round(U * 0.06));
  for (const k of visibleKeys()) {
    const isKnob = k.encoder != null;
    const node = el("div", {class: `key ${k.kind}${isKnob ? " knob" : ""} ${extraClass ? extraClass(k) : ""}`});
    node.style.left = k.x * U + "px";
    node.style.top = k.y * U + "px";
    node.style.width = k.w * U + "px";
    node.style.height = k.h * U + "px";
    if (k.r) {
      node.style.transformOrigin = `${(k.rx - k.x) * U}px ${(k.ry - k.y) * U}px`;
      node.style.transform = `rotate(${k.r}deg)`;
    }
    const cap = el("div", {class: "cap"});
    Object.assign(cap.style, {left: gap / 2 + "px", top: gap / 2 + "px", width: k.w * U - gap + "px", height: k.h * U - gap + "px"});
    if (k.x2 || k.y2 || k.w2 !== k.w || k.h2 !== k.h) {  // ISO enter and similar: second rectangle
      const cap2 = el("div", {class: "cap2"});
      Object.assign(cap2.style, {left: k.x2 * U + gap / 2 + "px", top: k.y2 * U + gap / 2 + "px",
                                 width: k.w2 * U - gap + "px", height: k.h2 * U - gap + "px"});
      node.append(cap2);
    }
    const lg = legend(k);
    if (lg) cap.append(lg);
    node.append(cap);
    if (isSelected && isSelected(k)) node.classList.add("selected");
    if (onClick) node.addEventListener("click", () => onClick(k));
    node._key = k;
    inner.append(node);
  }
  board.replaceChildren(inner);
  return inner;
}

function legendFor(code, extra) {
  const d = S.kc.describe(code);
  const lg = el("div", {class: "legend"});
  if (code === 1) lg.classList.add("trns");
  const text = d.label;
  if (text.length > 6 || (d.sub && text.length > 4)) lg.classList.add("small");
  lg.append(text);
  if (d.sub) lg.append(el("span", {class: "sub"}, d.sub));
  if (extra) lg.append(el("span", {class: "sub"}, extra));
  lg.title = `${d.title}\n${d.name}`;
  return lg;
}

// ------------------------------------------------------------------ keymap tab
function keyCode(k) { return S.keymap[S.layer][k.row]?.[k.col] ?? 0; }

function renderKeymap() {
  const lb = $("#layer-buttons");
  lb.replaceChildren(el("span", {class: "label"}, "Layer"),
    ...Array.from({length: S.layers}, (_, i) => el("button", {class: i === S.layer ? "active" : "",
      title: i === 0 ? "Layer 0: the normal layer" : `Layer ${i}`, onclick: () => { S.layer = i; renderKeymap(); }}, String(i))));
  drawBoard($("#board"), {
    legend: (k) => {
      if (k.encoder != null && S.encoders) {
        const [ccw, cw] = S.encoders[S.layer][k.encoder];
        const lg = legendFor(keyCode(k));
        lg.append(el("span", {class: "sub"}, `↺ ${S.kc.describe(ccw).label}  ↻ ${S.kc.describe(cw).label}`));
        return lg;
      }
      return k.row >= 0 ? legendFor(keyCode(k)) : null;
    },
    onClick: (k) => {
      S.sel = k.encoder != null && k.row < 0 ? {key: k, slot: "ccw"} : {key: k, slot: "press"};
      renderKeymap();
    },
    isSelected: (k) => S.sel && S.sel.key === k,
  });
  renderSelectionBar();
  renderLayoutOptions();
  renderPicker();
  $("#undo").disabled = !S.undo.length;
}

function selectedCode() {
  if (!S.sel) return null;
  const k = S.sel.key;
  if (S.sel.slot === "press") return keyCode(k);
  return S.encoders ? S.encoders[S.layer][k.encoder][S.sel.slot === "cw" ? 1 : 0] : null;
}

function renderSelectionBar() {
  const bar = $("#selection-bar");
  if (!S.sel) {
    bar.replaceChildren(el("span", {class: "what"}, "Click a key on the keyboard above, then pick what it should do below."));
    return;
  }
  const k = S.sel.key;
  const parts = [];
  const slotBtn = (slot, label, code) => el("span", {class: "slot"},
    el("button", {class: S.sel.slot === slot ? "active" : "", onclick: () => { S.sel.slot = slot; renderKeymap(); }},
      `${label}: ${S.kc.describe(code).label || "nothing"}`));
  if (k.encoder != null) {
    parts.push(el("span", {class: "what"}, `Knob, layer ${S.layer}:`));
    if (k.row >= 0) parts.push(slotBtn("press", "Press", keyCode(k)));
    if (S.encoders) {
      parts.push(slotBtn("ccw", "↺ Turn left", S.encoders[S.layer][k.encoder][0]));
      parts.push(slotBtn("cw", "↻ Turn right", S.encoders[S.layer][k.encoder][1]));
    } else parts.push(el("span", {class: "muted"}, "(this firmware does not allow changing the knob’s turn actions)"));
  } else {
    const d = S.kc.describe(keyCode(k));
    parts.push(el("span", {class: "what"}, `Selected key (layer ${S.layer}):`), el("b", {}, d.title), el("code", {}, d.name));
  }
  parts.push(el("button", {class: "ghost", title: "Make this key do nothing", onclick: guard(() => assign(0))}, "Clear"),
             el("button", {class: "ghost", title: "Use the key from the layer below", onclick: guard(() => assign(1))}, "Transparent"));
  bar.replaceChildren(...parts);
}

function renderLayoutOptions() {
  const box = $("#layout-options");
  if (!S.optionLabels.length) { box.hidden = true; return; }
  box.hidden = false;
  box.replaceChildren(...S.optionLabels.map((l, i) => {
    if (typeof l === "string") {
      const cb = el("input", {type: "checkbox", checked: S.options[i] === 1, onchange: guard(async () => {
        S.options[i] = cb.checked ? 1 : 0; await saveOptions(); })});
      return el("label", {}, cb, l);
    }
    const sel = el("select", {onchange: guard(async () => { S.options[i] = +sel.value; await saveOptions(); })},
      ...l.slice(1).map((o, j) => el("option", {value: j, selected: S.options[i] === j}, o)));
    return el("label", {}, l[0] + ":", sel);
  }));
}
async function saveOptions() {
  await S.kb.setLayoutOptions(KLE.packOptions(S.options, S.optionLabels));
  S.sel = null;
  renderKeymap();
}

async function assign(code) {
  if (!S.sel) { toast("First click a key on the keyboard."); return; }
  const k = S.sel.key, layer = S.layer, slot = S.sel.slot;
  const old = selectedCode();
  if (old === code) return advance();
  await writeSlot(layer, k, slot, code);
  S.undo.push({layer, k, slot, old});
  advance();
}
async function writeSlot(layer, k, slot, code) {
  if (slot === "press") {
    await S.kb.setKey(layer, k.row, k.col, code);
    S.keymap[layer][k.row][k.col] = code;
  } else {
    await S.kb.setEncoder(layer, k.encoder, slot === "cw", code);
    S.encoders[layer][k.encoder][slot === "cw" ? 1 : 0] = code;
  }
}
function advance() {
  // move on to the next key, like typing
  if (S.sel && S.sel.slot === "press" && S.sel.key.encoder == null) {
    const keys = visibleKeys().filter((k) => k.row >= 0).sort((a, b) => Math.round(a.y * 4) - Math.round(b.y * 4) || a.x - b.x);
    const i = keys.indexOf(S.sel.key);
    S.sel = i >= 0 && i < keys.length - 1 ? {key: keys[i + 1], slot: "press"} : null;
  }
  renderKeymap();
}
$("#undo").addEventListener("click", guard(undo));
async function undo() {
  const u = S.undo.pop();
  if (!u) return;
  await writeSlot(u.layer, u.k, u.slot, u.old);
  S.layer = u.layer;
  S.sel = {key: u.k, slot: u.slot};
  renderKeymap();
}
document.addEventListener("keydown", (e) => {
  if (S.tab === "keymap" && (e.ctrlKey || e.metaKey) && e.key === "z" && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) {
    e.preventDefault();
    guard(undo)();
  }
  if (e.key === "Escape" && !$("#modal").hidden) $("#modal-actions").firstChild.click();
});
window.addEventListener("resize", () => {
  if (!S.layout) return;
  if (S.tab === "keymap") renderKeymap();
  if (S.tab === "tester") renderTester();
});

// ------------------------------------------------------------------ key picker
function kcButton(item) {
  const cur = selectedCode();
  const b = el("button", {class: "kc" + (cur === item.code ? " current" : ""), title: `${item.title}\n${item.name}`,
    onclick: guard(() => assign(item.code))}, item.label || "∅");
  if (item.sub) b.append(el("span", {class: "sub"}, item.sub));
  return b;
}
function renderPicker() {
  const groups = S.kc.groups(S.layers);
  const cats = [...groups.map((g) => [g.id, g.name]), ["advanced", "Advanced"]];
  if (!cats.some(([id]) => id === S.pickerCat)) S.pickerCat = "basic";
  $("#picker-cats").replaceChildren(...cats.map(([id, name]) => el("button", {class: id === S.pickerCat ? "active" : "",
    onclick: () => { S.pickerCat = id; $("#picker-search").value = ""; renderPicker(); }}, name)));
  const body = $("#picker-body");
  const q = $("#picker-search").value.trim().toLowerCase();
  if (q) {
    const seen = new Set();
    const items = groups.flatMap((g) => g.sections.flatMap((s) => s.items))
      .filter((i) => !seen.has(i.code) && seen.add(i.code))
      .filter((i) => [i.label, i.name, i.title].some((t) => (t || "").toLowerCase().includes(q)));
    body.replaceChildren(items.length ? el("div", {class: "kc-grid"}, items.map(kcButton)) : el("p", {class: "muted"}, "Nothing found. Try the Advanced tab to type any keycode."));
    return;
  }
  if (S.pickerCat === "advanced") return renderAdvanced(body);
  const g = groups.find((x) => x.id === S.pickerCat);
  body.replaceChildren(...g.sections.flatMap((s) => [el("h4", {}, s.name), el("div", {class: "kc-grid"}, s.items.map(kcButton))]));
}
$("#picker-search").addEventListener("input", () => renderPicker());

function renderAdvanced(body) {
  const kc = S.kc;
  const st = renderAdvanced.st ||= {kind: "combo", mods: {1: false, 2: false, 4: false, 8: false}, right: false, layer: 1, key: 0x04};
  const modBits = () => Object.entries(st.mods).reduce((a, [b, on]) => a | (on ? +b : 0), 0) | (st.right ? 0x10 : 0);
  const compute = () => {
    const m = modBits(), R = kc.R;
    if (["combo", "mt", "osm", "lm"].includes(st.kind) && !(m & 0xf)) throw new Error("Choose at least one modifier.");
    switch (st.kind) {
      case "combo": return (m << 8) | st.key;
      case "mt": return R.MOD_TAP | (m << 8) | st.key;
      case "lt": return R.LAYER_TAP | (st.layer << 8) | st.key;
      case "osm": return R.OSM | m;
      case "lm":
        if (m > R.LAYER_MOD_MASK) throw new Error("This firmware does not support right-hand modifiers here.");
        return R.LAYER_MOD | (st.layer << Math.log2(R.LAYER_MOD_MASK + 1)) | m;
    }
  };
  const kinds = [["combo", "Shortcut (modifiers + key)"], ["mt", "Tap for a key, hold for modifiers"],
    ["lt", "Tap for a key, hold for a layer"], ["osm", "One-shot modifier (applies to the next key)"],
    ["lm", "Hold for a layer with modifiers"]];
  const needsMods = st.kind !== "lt", needsKey = ["combo", "mt", "lt"].includes(st.kind), needsLayer = ["lt", "lm"].includes(st.kind);
  const preview = el("div", {class: "preview"});
  const err = el("div", {class: "err"});
  const update = () => {
    let code;
    try { code = compute(); err.textContent = ""; } catch (e) { err.textContent = e.message; preview.replaceChildren(); return; }
    const d = kc.describe(code);
    preview.replaceChildren(kcButton({code, ...d}), el("span", {}, d.title), el("code", {}, d.name));
  };
  const builder = el("div", {},
    el("h4", {}, "Build a key"),
    el("div", {class: "row"}, el("select", {onchange: (e) => { st.kind = e.target.value; renderAdvanced(body); }},
      ...kinds.map(([v, l]) => el("option", {value: v, selected: st.kind === v}, l)))),
    needsMods && el("div", {class: "row"},
      ...[[1, "Ctrl"], [2, "Shift"], [4, "Alt"], [8, "Super"]].map(([b, l]) => {
        const cb = el("input", {type: "checkbox", checked: st.mods[b], onchange: () => { st.mods[b] = cb.checked; update(); }});
        return el("label", {class: "chk"}, cb, l);
      }),
      (() => { const cb = el("input", {type: "checkbox", checked: st.right, onchange: () => { st.right = cb.checked; update(); }});
               return el("label", {class: "chk", title: "Use the right-hand modifiers (e.g. AltGr instead of Alt)"}, cb, "right-hand"); })()),
    needsLayer && el("div", {class: "row"}, "Layer", el("select", {onchange: (e) => { st.layer = +e.target.value; update(); }},
      ...Array.from({length: Math.min(16, S.layers)}, (_, i) => el("option", {value: i, selected: st.layer === i}, String(i))))),
    needsKey && el("div", {class: "row"}, "Key", el("select", {onchange: (e) => { st.key = +e.target.value; update(); }},
      ...kc.basicKeys.map((k) => el("option", {value: k.code, selected: st.key === k.code}, `${k.label || k.name}  —  ${k.title}`)))),
    preview, err,
    el("button", {class: "primary", onclick: guard(async () => { await assign(compute()); })}, "Put on selected key"),
  );
  const input = el("input", {type: "text", placeholder: "e.g. LCTL(KC_C)  LT(1,KC_SPC)  MT(MOD_LSFT,KC_A)  0x7c00", style: "width:100%"});
  const err2 = el("div", {class: "err"});
  const prev2 = el("div", {class: "preview"});
  const cur = selectedCode();
  if (cur != null) input.value = kc.describe(cur).name;
  const check = () => {
    try { const code = kc.parse(input.value); const d = kc.describe(code); err2.textContent = ""; prev2.replaceChildren(kcButton({code, ...d}), el("span", {}, d.title)); return code; }
    catch (e) { err2.textContent = input.value.trim() ? e.message : ""; prev2.replaceChildren(); return null; }
  };
  input.addEventListener("input", check);
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") { const c = check(); if (c != null) guard(assign)(c); } });
  const typer = el("div", {},
    el("h4", {}, "Or type any keycode (QMK names)"),
    input, prev2, err2,
    el("button", {onclick: guard(async () => { const c = check(); if (c != null) await assign(c); })}, "Put on selected key"),
    el("p", {class: "muted"}, "Accepted: key names like KC_A or A, modifier wrappers LCTL() LSFT() LALT() LGUI() RALT() …, MT(), LT(), LM(), MO(), TG(), TO(), TT(), OSL(), OSM(), M0…, or a raw hex value."),
  );
  body.replaceChildren(el("div", {class: "advanced"}, builder, typer));
  update();
  check();
}

// ------------------------------------------------------------------ lighting tab
function resolveMenus(def) {
  let menus = [];
  if (Array.isArray(def.menus)) {
    for (const m of def.menus) {
      if (typeof m === "string") menus.push(...(COMMON_MENUS[m] || []));
      else menus.push(m);
    }
  } else if (typeof def.lighting === "string" && COMMON_MENUS[def.lighting]) {
    menus = COMMON_MENUS[def.lighting];
  } else if (def.lighting && typeof def.lighting === "object" && COMMON_MENUS[def.lighting.extends]) {
    menus = COMMON_MENUS[def.lighting.extends];
  }
  return menus;
}
function menuItems(node, out = []) {
  if (Array.isArray(node)) node.forEach((n) => menuItems(n, out));
  else if (node && node.type && Array.isArray(node.content) && typeof node.content[0] === "string") out.push(node);
  else if (node && node.content) menuItems(node.content, out);
  return out;
}
function itemLen(item) {
  if (item.type === "color") return 2;
  if (item.type === "keycode") return 2;
  if (item.type === "range" && item.options && item.options[1] > 255) return 2;
  return 1;
}
const toNum = (bytes) => bytes.reduce((a, b) => a * 256 + b, 0);
const fromNum = (n, len) => (len === 2 ? [(n >> 8) & 255, n & 255] : [n & 255]);

function evalShowIf(expr, values) {
  if (!expr) return true;
  const s = expr.replace(/\{(\w+)\}/g, (_, id) => {
    const v = values[id];
    return v == null ? "0" : String(Array.isArray(v) ? v[0] : v);
  });
  // tiny expression evaluator: numbers, ( ), !, == != < > <= >=, && ||   (no eval: the page forbids it)
  const toks = s.match(/\d+|==|!=|<=|>=|&&|\|\||[()<>!=]/g) || [];
  if (toks.join("") !== s.replace(/\s+/g, "")) return true;
  let i = 0;
  const peek = () => toks[i], take = () => toks[i++];
  const primary = () => {
    const t = take();
    if (t === "(") { const v = or(); take(); return v; }
    if (t === "!") return primary() ? 0 : 1;
    return +t;
  };
  const cmp = () => {
    let a = primary();
    while (["==", "=", "!=", "<", ">", "<=", ">="].includes(peek())) {
      const op = take(), b = primary();
      a = {"==": a === b, "=": a === b, "!=": a !== b, "<": a < b, ">": a > b, "<=": a <= b, ">=": a >= b}[op] ? 1 : 0;
    }
    return a;
  };
  const and = () => { let a = cmp(); while (peek() === "&&") { take(); const b = cmp(); a = a && b ? 1 : 0; } return a; };
  const or = () => { let a = and(); while (peek() === "||") { take(); const b = and(); a = a || b ? 1 : 0; } return a; };
  try { return !!or(); } catch { return true; }
}

// Changes are a preview: they show on the keyboard at once, but only "Save" stores them on it.
// "Discard", leaving the tab, or closing Taster puts the saved values back.
const L = {values: null, saved: null, items: []};

// Effects, checked against the QMK source of the Q3 firmware: what each one shows, and which settings
// it reads (h = color hue, s = color saturation, p = speed; brightness is used by all).
// Kept effects get a clear name; the others are hidden (redundant or noisy) unless currently active.
// Matched by name with numbers, case and punctuation ignored, so it also fits VIA's standard names.
const EFFECTS = [
  {k: ["none", "alloff", "off"], name: "Off", keep: true, uses: "", hint: "Lighting off."},
  {k: ["solidcolor"], name: "Solid color", keep: true, uses: "hs", hint: "One steady color on every key."},
  {k: ["breathing"], name: "Breathing", keep: true, uses: "hsp", hint: "All keys fade in and out together in your color. Speed sets the pace."},
  {k: ["bandspiralval", "spiralval"], name: "Spiral glow", keep: true, uses: "hsp", hint: "A bright spiral in your color turns around the board."},
  {k: ["cycleall"], keep: false, uses: "sp", hint: "The whole board slowly changes color."},
  {k: ["cycleleftright"], name: "Rainbow wave", keep: true, uses: "sp", hint: "A rainbow scrolls from left to right. Lower saturation makes it pastel."},
  {k: ["cycleupdown"], keep: false, uses: "sp", hint: "A rainbow scrolls from top to bottom."},
  {k: ["rainbowmovingchevron"], name: "Rainbow chevron", keep: true, uses: "sp", hint: "A V-shaped rainbow scrolls across the board."},
  {k: ["cycleoutin"], keep: false, uses: "sp", hint: "Rainbow rings move from the edges to the middle."},
  {k: ["cycleoutindual"], keep: false, uses: "sp", hint: "Two sets of rainbow rings move to the middle."},
  {k: ["cyclepinwheel"], name: "Rainbow pinwheel", keep: true, uses: "sp", hint: "A rainbow turns around the middle of the board."},
  {k: ["cyclespiral", "cyckespiral"], name: "Rainbow spiral", keep: true, uses: "sp", hint: "A rainbow spiral turns around the middle of the board."},
  {k: ["dualbeacon"], keep: false, uses: "hsp", hint: "Two color beams rotate around the middle."},
  {k: ["rainbowbeacon"], keep: false, uses: "hsp", hint: "A rainbow beam rotates around the middle."},
  {k: ["jellybeanraindrops"], name: "Jellybeans", keep: true, uses: "p", hint: "Random keys keep switching to random colors."},
  {k: ["pixelrain"], keep: false, uses: "p", hint: "Random keys flash random colors or switch off."},
  {k: ["typingheatmap"], name: "Typing heatmap", keep: true, uses: "s", hint: "Dark until you type. Keys you use glow from blue to red the more you press them, and cool down within about a second."},
  {k: ["digitalrain"], name: "Digital rain", keep: true, uses: "", hint: "Green drops fall down the board; always green. The drops follow the keyboard's internal wiring, so in the right-hand key block they jump around."},
  {k: ["reactivesimple", "solidreactivesimple"], name: "Glow on press", keep: true, uses: "sp", hint: "Dark until you type. Each key you press lights up and fades; the color shifts by itself. Lower speed = longer glow."},
  {k: ["reactivemultiwide", "solidreactivemultiwide"], keep: false, uses: "sp", hint: "Dark until you type. A glow spreads around each key you press."},
  {k: ["reactivemultinexus", "solidreactivemultinexus"], name: "Ripples on press", keep: true, uses: "hsp", hint: "Dark until you type. Lines in your color shoot out from each key you press."},
  {k: ["splash"], name: "Rainbow splash on press", keep: true, uses: "sp", hint: "Dark until you type. Rainbow rings spread out from the key you press."},
  {k: ["solidsplash"], name: "Color splash on press", keep: true, uses: "hsp", hint: "Dark until you type. Rings in your color spread out from the key you press."},
];
const normEffect = (label) => String(label).replace(/^\s*\d+\.\s*/, "").toLowerCase().replace(/[^a-z0-9]/g, "");
function effectInfo(label) {
  const n = normEffect(label);
  const plain = String(label).replace(/^\s*\d+\.\s*/, "").replace(/_/g, " ").toLowerCase();
  const fallback = plain.charAt(0).toUpperCase() + plain.slice(1);
  const e = EFFECTS.find((x) => x.k.includes(n));
  if (e) return {nice: e.name || fallback, keep: e.keep, uses: e.uses, hint: e.hint};
  return {nice: fallback, keep: true, uses: "hsp", hint: ""};
}

// Presets. Each sets all four values (hue in degrees, the rest 0–255), so nothing is left over
// from the previous preset: almost every effect reads the saturation, even the rainbow ones.
const PRESETS = [
  {name: "Ember", desc: "Slow orange breathing", effect: ["breathing"], hue: 15, sat: 255, speed: 70, bri: 200},
  {name: "Deep ocean", desc: "A blue spiral slowly turning", effect: ["bandspiralval", "spiralval"], hue: 200, sat: 255, speed: 50, bri: 230},
  {name: "Paper", desc: "Calm warm white", effect: ["solidcolor"], hue: 35, sat: 40, speed: 128, bri: 150},
  {name: "Forest", desc: "Soft green", effect: ["solidcolor"], hue: 135, sat: 200, speed: 128, bri: 130},
  {name: "Calm rainbow", desc: "Slow full-color rainbow wave", effect: ["cycleleftright"], hue: 0, sat: 255, speed: 30, bri: 170, swatch: "rainbow"},
  {name: "Party", desc: "Fast rainbow pinwheel", effect: ["cyclepinwheel"], hue: 0, sat: 255, speed: 170, bri: 255, swatch: "pinwheel"},
  {name: "Confetti", desc: "Keys flip to random colors", effect: ["jellybeanraindrops"], hue: 0, sat: 255, speed: 60, bri: 200, swatch: "confetti"},
  {name: "Heatmap", desc: "Dark; keys glow blue to red as you type", effect: ["typingheatmap"], hue: 0, sat: 255, speed: 128, bri: 255, swatch: "heat"},
  {name: "Afterglow", desc: "Dark; pressed keys glow and slowly fade", effect: ["reactivesimple", "solidreactivesimple"], hue: 0, sat: 255, speed: 35, bri: 255, swatch: "glow"},
  {name: "Neon ripples", desc: "Dark; cyan lines shoot out from each key", effect: ["reactivemultinexus", "solidreactivemultinexus"], hue: 185, sat: 255, speed: 110, bri: 255, swatch: "ring"},
  {name: "Sakura", desc: "Dark; pink rings spread as you type", effect: ["solidsplash"], hue: 330, sat: 190, speed: 90, bri: 255, swatch: "ring"},
  {name: "Matrix", desc: "Green code rain (green only)", effect: ["digitalrain"], hue: 120, sat: 255, speed: 128, bri: 255, swatch: "rain"},
];
function presetSwatch(p) {
  const c = (l = 55) => `hsl(${p.hue} ${Math.round((p.sat / 255) * 90)}% ${l + (1 - p.sat / 255) * 25}%)`;
  const dark = "#22252d";
  switch (p.swatch) {
    case "pinwheel": return "conic-gradient(from 20deg,#f55,#fb3,#5d5,#3cf,#a6f,#f5a,#f55)";
    case "rainbow": return "linear-gradient(90deg,#f44,#fb3,#5d5,#3cf,#a6f)";
    case "heat": return `radial-gradient(circle at 30% 45%,#f43 0 7px,transparent 15px),radial-gradient(circle at 55% 60%,#fb3 0 5px,transparent 13px),radial-gradient(circle at 78% 40%,#38f 0 4px,transparent 12px),${dark}`;
    case "glow": return `radial-gradient(circle at 28% 50%,#ff7a59 0 5px,transparent 16px),radial-gradient(circle at 62% 38%,#c77dff 0 4px,transparent 13px),radial-gradient(circle at 80% 66%,#5ad 0 3px,transparent 10px),${dark}`;
    case "ring": return `radial-gradient(circle at 50% 55%,transparent 0 11px,${c(62)} 12px 15px,transparent 17px 22px,${c(45)} 23px 24px,transparent 26px),${dark}`;
    case "confetti": return `radial-gradient(circle at 18% 30%,#f55 0 6px,transparent 7px),radial-gradient(circle at 42% 68%,#5cf 0 6px,transparent 7px),radial-gradient(circle at 66% 32%,#fd3 0 6px,transparent 7px),radial-gradient(circle at 86% 70%,#7d5 0 6px,transparent 7px),radial-gradient(circle at 92% 22%,#c7f 0 5px,transparent 6px),#f3f1ec`;
    case "rain": return "linear-gradient(180deg,transparent 5%,#3f8 45%,transparent 46%) 22% 0/4px 100% no-repeat,linear-gradient(180deg,transparent 30%,#3f8 78%,transparent 79%) 52% 0/4px 100% no-repeat,linear-gradient(180deg,transparent 0,#3f8 28%,transparent 29%) 80% 0/4px 100% no-repeat,#0f1a12";
    default: return `linear-gradient(135deg,${c(62)},${c(46)})`;
  }
}

const lightId = (it) => it.content[0];
const lightBytes = (it, v) => (it.type === "color" ? v : fromNum(v, itemLen(it)));
const sameValue = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const lightingDirty = () => !!L.values && L.items.some((it) => !sameValue(L.values[lightId(it)], L.saved[lightId(it)]));

// writes go out one at a time; while one is on its way, newer values of the same control replace older ones
const lightPending = new Map();
let lightWorker = null;
function lightWrite(it, value) {
  L.values[lightId(it)] = value;
  lightPending.set(it, lightBytes(it, value));
  if (!lightWorker) {
    lightWorker = (async () => {
      try {
        while (lightPending.size) {
          const [item, bytes] = lightPending.entries().next().value;
          lightPending.delete(item);
          await S.kb.setCustom(item.content.slice(1), bytes);
        }
      } catch (e) { lightPending.clear(); handleError(e); } finally { lightWorker = null; }
    })();
  }
  updateLightBar();
}
const lightIdle = () => lightWorker || Promise.resolve();



async function lightingSave() {
  await lightIdle();
  const channels = [...new Set(L.items.map((it) => it.content[1]))];
  for (const ch of S.kb.channels ? channels : channels.slice(0, 1)) await S.kb.saveCustom(ch);
  L.saved = structuredClone(L.values);
  updateLightBar();
  toast("Lighting saved on the keyboard.");
}
async function lightingDiscard() {
  for (const it of L.items) if (!sameValue(L.values[lightId(it)], L.saved[lightId(it)])) lightWrite(it, L.saved[lightId(it)]);
  await lightIdle();
  Object.assign(L.values, structuredClone(L.saved));
}
// closing the window with an unsaved preview: put the saved values back (the request survives the page)
window.addEventListener("pagehide", () => {
  if (!lightingDirty() || !S.kb) return;
  const packets = L.items.filter((it) => !sameValue(L.values[lightId(it)], L.saved[lightId(it)]))
    .map((it) => S.kb.customSetPacket(it.content.slice(1), lightBytes(it, L.saved[lightId(it)]))).filter(Boolean);
  navigator.sendBeacon(`/api/hid?token=${encodeURIComponent(API.token)}`,
    new Blob([JSON.stringify({path: S.dev.path, packets})], {type: "text/plain"}));
});

function updateLightBar() {
  const bar = $("#light-bar");
  if (!bar) return;
  const dirty = lightingDirty();
  bar.querySelector(".state").textContent = dirty
    ? "Preview — shown on the keyboard, not saved yet"
    : "Saved on the keyboard";
  bar.querySelector(".state").classList.toggle("dirty", dirty);
  for (const b of bar.querySelectorAll("button")) b.disabled = !dirty;
  for (const p of document.querySelectorAll(".preset")) p.classList.toggle("active", presetMatches(p._preset));
}

function presetTargets() {
  const find = (test) => L.items.find((it) => test(lightId(it)) && L.values[lightId(it)] != null);
  return {
    effect: find((id) => /_effect$/.test(id)), speed: find((id) => /_effect_speed$/.test(id)),
    bri: find((id) => /_brightness$/.test(id)), color: find((id) => /_color$/.test(id)),
  };
}
function presetEffectValue(p, effectItem) {
  const opts = (effectItem.options || []).map((o, i) => (Array.isArray(o) ? o : [o, i]));
  const hit = opts.find(([label]) => p.effect.includes(normEffect(label)));
  return hit ? hit[1] : null;
}
function presetValues(p) {
  const t = presetTargets(), out = [];
  if (!t.effect) return null;
  const ev = presetEffectValue(p, t.effect);
  if (ev == null) return null;
  out.push([t.effect, ev]);
  if (t.color && p.hue != null) out.push([t.color, [Math.round((p.hue / 360) * 255) & 255, p.sat]]);
  if (t.speed && p.speed != null) out.push([t.speed, p.speed]);
  if (t.bri && p.bri != null) out.push([t.bri, Math.round((p.bri / 255) * ((t.bri.options || [0, 255])[1]))]);
  return out;
}
const presetMatches = (p) => { const v = p && presetValues(p); return !!v && v.every(([it, val]) => sameValue(L.values[lightId(it)], val)); };

async function renderLighting() {
  const body = $("#lighting-body");
  if (!S.menus.length) {
    body.replaceChildren(el("div", {class: "card"}, el("h2", {}, "Lighting"),
      el("p", {class: "muted"}, "This keyboard’s layout file has no lighting settings. You can still control the lighting with the lighting keys (Keymap → Lighting).")));
    return;
  }
  if (!L.values) {
    body.replaceChildren(el("p", {class: "muted"}, "Reading settings…"));
    L.items = menuItems(S.menus);
    const values = {};
    for (const it of L.items) {
      const v = await S.kb.getCustom(it.content.slice(1), itemLen(it));
      values[lightId(it)] = v === null ? null : (it.type === "color" ? v : toNum(v));
    }
    L.values = values;
    L.saved = structuredClone(values);
  }

  const control = (it) => {
    const id = lightId(it), v = L.values[id];
    if (v == null) return el("span", {class: "muted"}, "not supported");
    switch (it.type) {
      case "range": {
        const [min, max] = it.options || [0, 255];
        const out = el("span", {class: "val"}, String(v));
        const r = el("input", {type: "range", min, max, value: v, oninput: () => { out.textContent = r.value; lightWrite(it, +r.value); }});
        return [r, out];
      }
      case "dropdown": {
        let opts = (it.options || []).map((o, i) => (Array.isArray(o) ? o : [o, i]));
        if (/effect$/.test(id)) {
          opts = opts.map(([l, val]) => [effectInfo(l), val]).filter(([info, val]) => info.keep || val === v).map(([info, val]) => [info.nice, val]);
        }
        const s = el("select", {onchange: () => { lightWrite(it, +s.value); rerender(); }},
          ...opts.map(([l, val]) => el("option", {value: val, selected: val === v}, l)));
        return s;
      }
      case "toggle": {
        const [off, on] = it.options || [0, 1];
        const cb = el("input", {type: "checkbox", checked: v === on, onchange: () => { lightWrite(it, cb.checked ? on : off); rerender(); }});
        return el("label", {class: "switch"}, cb, el("span"));
      }
      case "color": {
        const c = el("input", {type: "color", value: hsToHex(v[0], v[1]), oninput: () => lightWrite(it, hexToHs(c.value))});
        return c;
      }
      case "keycode":
        return el("code", {}, S.kc.describe(v).name);
      default:
        return el("span", {class: "muted"}, `(${it.type})`);
    }
  };
  // what the current effect does and which settings it reads
  const effectNow = () => {
    const it = presetTargets().effect;
    if (!it) return null;
    const opt = (it.options || []).map((o, i) => (Array.isArray(o) ? o : [o, i])).find(([, v]) => v === L.values[lightId(it)]);
    return opt ? effectInfo(opt[0]) : null;
  };
  const unusedNote = (id) => {
    const e = effectNow();
    if (!e) return null;
    if (/_effect_speed$/.test(id) && !e.uses.includes("p")) return "not used by this effect";
    if (/_color$/.test(id)) {
      if (!e.uses.includes("h") && !e.uses.includes("s")) return "not used by this effect";
      if (!e.uses.includes("h")) return "only how vivid it is matters here";
    }
    return null;
  };
  const renderNode = (node) => {
    if (Array.isArray(node)) return node.flatMap(renderNode);
    if (!evalShowIf(node.showIf, L.values)) return [];
    if (node.type) {
      if (node.type === "button") return [];  // buttons act at once; they do not fit a preview
      const c = control(node);
      const note = unusedNote(lightId(node));
      const row = el("div", {class: "menu-item" + (note === "not used by this effect" ? " unused" : "")},
        el("div", {}, node.label, note ? el("small", {}, note) : null), ...(Array.isArray(c) ? c : [c, el("span")]));
      const out = [row];
      if (/_effect$/.test(lightId(node))) {
        const e = effectNow();
        if (e && e.hint) out.push(el("div", {class: "effect-hint"}, e.hint));
      }
      return out;
    }
    if (node.content) return [el("h3", {}, node.label || ""), ...renderNode(node.content)];
    return [];
  };
  const presetCard = () => {
    const usable = PRESETS.filter((p) => presetValues(p));
    if (!usable.length) return null;
    return el("div", {class: "card"}, el("h2", {}, "Presets"),
      el("div", {class: "presets"}, ...usable.map((p) => {
        const sw = presetSwatch(p);
        const b = el("button", {class: "preset", onclick: () => {
          for (const [it, val] of presetValues(p)) lightWrite(it, val);
          rerender();
        }}, el("span", {class: "swatch", style: `background:${sw}`}), el("span", {class: "pname"}, p.name), el("span", {class: "pdesc"}, p.desc));
        b._preset = p;
        return b;
      })));
  };
  const rerender = () => {
    body.replaceChildren(
      presetCard() || "",
      ...S.menus.map((top) => el("div", {class: "card"}, el("h2", {}, !top.label || top.label === "Lighting" ? "Fine-tune" : top.label), ...renderNode(top.content || []))),
      el("div", {class: "light-bar", id: "light-bar"},
        el("span", {class: "state"}),
        el("div", {class: "spacer"}),
        el("button", {class: "ghost", onclick: guard(async () => { await lightingDiscard(); rerender(); })}, "Discard"),
        el("button", {class: "primary", onclick: guard(lightingSave)}, "Save to keyboard")),
      el("p", {class: "muted"}, "Changes show on the keyboard right away as a preview. Only “Save to keyboard” keeps them; otherwise the saved lighting comes back when you discard, leave this tab, or close Taster."),
    );
    updateLightBar();
  };
  rerender();
}
function hsToHex(h, s) {
  const H = (h / 255) * 6, S_ = s / 255, i = Math.floor(H) % 6, f = H - Math.floor(H);
  const p = 1 - S_, q = 1 - S_ * f, t = 1 - S_ * (1 - f);
  const [r, g, b] = [[1, t, p], [q, 1, p], [p, 1, t], [p, q, 1], [t, p, 1], [1, p, q]][i];
  return "#" + [r, g, b].map((x) => Math.round(x * 255).toString(16).padStart(2, "0")).join("");
}
function hexToHs(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  return [Math.round((h / 360) * 255) & 255, max ? Math.round((d / max) * 255) : 0];
}

// ------------------------------------------------------------------ macros tab
const MACRO = {
  decode(bytes, count) {
    const out = [];
    let cur = [], i = 0;
    const name = (c) => S.kc.describe(c).name;
    while (i < bytes.length && out.length < count) {
      const b = bytes[i];
      if (b === 0) { out.push(cur); cur = []; i++; continue; }
      if (b === 1 && bytes[i + 1] >= 1 && bytes[i + 1] <= 3) {
        cur.push([["", "tap", "down", "up"][bytes[i + 1]], name(bytes[i + 2])]);
        i += 3; continue;
      }
      if (b === 1 && bytes[i + 1] === 4) {
        let j = i + 2, s = "";
        while (j < bytes.length && bytes[j] !== 124) s += String.fromCharCode(bytes[j++]);
        cur.push(["delay", parseInt(s, 10) || 0]);
        i = j + 1; continue;
      }
      cur.push(["char", String.fromCharCode(b)]);
      i++;
    }
    while (out.length < count) { out.push(cur); cur = []; }
    return out.map((seq) => MACRO.toText(seq));
  },
  toText(seq) {
    let s = "";
    for (let i = 0; i < seq.length; i++) {
      const [t, v] = seq[i];
      if (t === "char") { s += v === "{" ? "\\{" : v; continue; }
      if (t === "delay") { s += `{${v}}`; continue; }
      if (t === "tap") { s += `{${v}}`; continue; }
      if (t === "down") {  // downs followed by matching ups in reverse order = a chord
        let j = i;
        while (j < seq.length && seq[j][0] === "down") j++;
        const downs = seq.slice(i, j).map((x) => x[1]);
        const ups = seq.slice(j, j + downs.length);
        if (ups.length === downs.length && ups.every((u, n) => u[0] === "up" && u[1] === downs[downs.length - 1 - n])) {
          s += `{${downs.join(",")}}`;
          i = j + downs.length - 1;
          continue;
        }
        s += `{+${v}}`; continue;
      }
      if (t === "up") s += `{-${v}}`;
    }
    return s;
  },
  encode(text) {  // text -> bytes (without terminator); throws on errors
    const bytes = [];
    let i = 0;
    const basic = (n) => {
      let c;
      try { c = S.kc.parse(n); } catch (e) { throw new Error(`Unknown key “${n}”.`); }
      if (c < 2 || c > 0xff) throw new Error(`“${n}” cannot be used in a macro (only normal keys and modifiers).`);
      return c;
    };
    while (i < text.length) {
      const ch = text[i];
      if (ch === "\\" && text[i + 1] === "{") { bytes.push(123); i += 2; continue; }
      if (ch === "{") {
        const end = text.indexOf("}", i);
        if (end < 0) throw new Error("A { has no closing }.");
        const inner = text.slice(i + 1, end).replace(/\s+/g, "");
        i = end + 1;
        if (!inner) throw new Error("Empty {} — write \\{} to type braces.");
        if (/^\d+$/.test(inner)) {
          if (inner.length > 4) throw new Error("Delays can be at most 9999 ms.");
          bytes.push(1, 4, ...[...String(+inner)].map((c) => c.charCodeAt(0)), 124);
        } else if (inner[0] === "+" || inner[0] === "-") {
          bytes.push(1, inner[0] === "+" ? 2 : 3, basic(inner.slice(1)));
        } else {
          const keys = inner.split(",").filter(Boolean).map(basic);
          if (keys.length === 1) bytes.push(1, 1, keys[0]);
          else {
            for (const k of keys) bytes.push(1, 2, k);
            for (const k of [...keys].reverse()) bytes.push(1, 3, k);
          }
        }
        continue;
      }
      const code = ch.charCodeAt(0);
      if (ch === "\r") { i++; continue; }
      if (!(code === 9 || code === 10 || (code >= 32 && code < 127))) throw new Error(`“${ch}” cannot be typed by a macro (plain ASCII characters only).`);
      bytes.push(code);
      i++;
    }
    return bytes;
  },
};

async function renderMacros() {
  const list = $("#macro-list");
  const {count, size} = S.macroInfo;
  if (!count) {
    list.replaceChildren(el("p", {}, "This keyboard’s firmware has no macro support."));
    $("#macro-save").disabled = true;
    return;
  }
  if (!S.macros) {
    list.replaceChildren(el("p", {class: "muted"}, "Reading macros…"));
    S.macros = MACRO.decode(await S.kb.readMacroBytes(size), count);
  }
  const shown = Math.min(count, S.kc.macroCount || count);
  const areas = [];
  const usage = () => {
    let total = 0, ok = true;
    for (const a of areas) {
      try { total += MACRO.encode(a.value).length + 1; a.classList.remove("bad"); a._err.textContent = ""; }
      catch (e) { ok = false; a.classList.add("bad"); a._err.textContent = e.message; }
    }
    total += count - areas.length;
    $("#macro-usage").textContent = `${total} of ${size} bytes used`;
    $("#macro-save").disabled = !ok || total > size;
    if (total > size) $("#macro-usage").textContent += " — too long, please shorten";
  };
  list.replaceChildren(...Array.from({length: shown}, (_, i) => {
    const ta = el("textarea", {spellcheck: "false", placeholder: "empty", oninput: usage});
    ta.value = S.macros[i] || "";
    ta._err = el("div", {class: "merr"});
    areas.push(ta);
    return el("div", {class: "macro"}, el("div", {class: "mname"}, `M${i}`), ta, ta._err);
  }));
  usage();
  $("#macro-save").onclick = guard(async () => {
    const all = areas.map((a) => MACRO.encode(a.value));
    const data = all.flatMap((b) => [...b, 0]);
    for (let i = shown; i < count; i++) data.push(0);
    await S.kb.writeMacroBytes(data, size);
    S.macros = areas.map((a) => a.value);
    toast("Macros saved to the keyboard.");
  });
  $("#macro-revert").onclick = guard(async () => { S.macros = null; await renderMacros(); });
}

// ------------------------------------------------------------------ key tester
let testerTimer = null;
const tested = new Set();
function renderTester() {
  const keys = drawBoard($("#tester-board"), {
    legend: (k) => (k.row >= 0 ? legendFor(S.keymap[0][k.row][k.col]) : null),
    extraClass: (k) => (tested.has(`${k.row},${k.col}`) ? "done" : ""),
  });
  const nodes = [...keys.children];
  $("#tester-note").textContent = "";
  stopTester();
  let failures = 0;
  const poll = async () => {
    if (S.tab !== "tester" || !S.kb) return;
    try {
      const state = await S.kb.matrixState(S.rows, S.cols);
      if (!state) { $("#tester-note").textContent = "This keyboard’s firmware does not support the key tester."; return; }
      for (const n of nodes) {
        const k = n._key;
        if (k.row < 0) continue;
        const down = !!(Math.floor(state[k.row] / 2 ** k.col) % 2);
        n.classList.toggle("down", down);
        if (down) { tested.add(`${k.row},${k.col}`); n.classList.add("done"); }
      }
      failures = 0;
    } catch (e) {
      if (++failures > 3) return handleError(e);
    }
    testerTimer = setTimeout(poll, 40);
  };
  poll();
}
function stopTester() { clearTimeout(testerTimer); testerTimer = null; }
$("#tester-clear").addEventListener("click", () => { tested.clear(); renderTester(); });

// ------------------------------------------------------------------ firmware tab
// A guided firmware install for keyboards with an STM32 chip: choose and check a file, save a backup,
// restart the keyboard into firmware-update mode, install with dfu-util (run by the server), put the
// settings back. Only Taster's own checks decide whether "Next" is allowed; nothing is flashed without
// the user pressing the install button.
const FW = {
  step: "choose", library: null, target: null, file: null, fileName: "", sure: false,
  backup: null, backupName: "", backupError: "", committed: false, rescue: false,
  flash: null, error: "", timer: null, since: 0, doneAt: 0, restored: null, shown: null,
};
const FW_ORDER = ["choose", "prepare", "mode", "flash", "done"];
const fwActive = () => FW.committed || FW.rescue;  // the wizard owns the screen, even without a keyboard
const usbId = (vid, pid) => `${vid.toString(16).padStart(4, "0")}:${pid.toString(16).padStart(4, "0")}`;
function fwVersion(bcd) {  // USB bcdDevice as a version: 0x0107 -> "1.7", 0x0110 -> "1.10"
  if (bcd == null) return "unknown";
  const minor = (bcd & 0xff).toString(16).padStart(2, "0");
  return `${(bcd >> 8).toString(16)}.${minor[0] === "0" ? minor[1] : minor}`;
}
const versionKey = (v) => String(v).split(".").map((n) => n.padStart(4, "0")).join(".");
function libraryFor(t) {
  return t && FW.library ? (FW.library.keyboards || []).find((k) => k.usb === usbId(t.vid, t.pid)) : null;
}
function fwStop() { clearTimeout(FW.timer); FW.timer = null; }
function fwReset() {
  fwStop();
  Object.assign(FW, {step: "choose", file: null, fileName: "", sure: false, backup: null, backupName: "",
    backupError: "", committed: false, rescue: false, flash: null, error: "", restored: null, shown: null});
}
function fwGo(step) {
  fwStop();
  FW.step = step;
  FW.error = "";
  renderFirmware();
}

// The keyboard is gone but waits in update mode: offered on the start screen
function fwStartRescue() {
  fwReset();
  FW.rescue = true;
  FW.target = null;
  showTab("firmware");
}

// ---- look: a setup assistant in the manner of Apple's.
// Each step is one glass card (symbol, title, lead, grouped lists) with floating glass buttons below it.
// When the step changes, the old card slides out to the left and the new one in from the right (reversed for Back).
const SVGNS = "http://www.w3.org/2000/svg";
const ICONS = {
  keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><path d="M6 10h1M9.5 10h1M13 10h1M16.5 10h1M6 14h1M9 14h6M17 14h1"/>',
  checklist: '<path d="M10.5 6.5H20M10.5 12H20M10.5 17.5H20"/><path d="M3.8 6.6l1.5 1.5 2.5-2.7M3.8 12.1l1.5 1.5 2.5-2.7M3.8 17.6l1.5 1.5 2.5-2.7"/>',
  download: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v8.5M8.3 12.6 12 16.3l3.7-3.7"/>',
  chip: '<rect x="5.5" y="5.5" width="13" height="13" rx="2.5"/><path d="M9 2.5v3M15 2.5v3M9 18.5v3M15 18.5v3M2.5 9h3M2.5 15h3M18.5 9h3M18.5 15h3"/>',
  seal: '<path d="M12 2.8l2.2 1.6 2.7-.1.9 2.6 2.2 1.6-.8 2.6.8 2.6-2.2 1.6-.9 2.6-2.7-.1L12 21.2l-2.2-1.6-2.7.1-.9-2.6-2.2-1.6.8-2.6-.8-2.6 2.2-1.6.9-2.6 2.7.1z"/><path d="M8.6 12.2l2.3 2.3 4.5-4.6"/>',
  warning: '<path d="M10.3 4.2 2.6 17.6a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0z"/><path d="M12 9.5v4.2M12 17.2h.01"/>',
  check: '<path d="M6 12.5l4 4 8-9"/>',
  alert: '<path d="M12 6.5v7M12 17.3h.01"/>',
  info: '<path d="M12 11v6M12 7.3h.01"/>',
  minus: '<path d="M7 12h10"/>',
  doc: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
  restore: '<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3"/><path d="M4.5 4.5v4h4"/>',
  cable: '<path d="M9 3v4M15 3v4M7 7h10v4a5 5 0 0 1-10 0z"/><path d="M12 16v5"/>',
  hand: '<path d="M8 11V5.5a1.5 1.5 0 0 1 3 0V10m0-1.5a1.5 1.5 0 0 1 3 0V10m0-.5a1.5 1.5 0 0 1 3 0V14a7 7 0 0 1-7 7 6 6 0 0 1-5-2.7L3.3 15a1.5 1.5 0 0 1 2.4-1.8L8 15.5"/>',
  chevron: '<path d="M14.5 5.5 8 12l6.5 6.5"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/>',
};
const fwIcon = (name, cls = "") => el("span", {class: "ic " + cls, html: `<svg viewBox="0 0 24 24">${ICONS[name]}</svg>`});
function fwActivity(cls = "") {  // Apple-style activity indicator: twelve spokes, turning in steps
  let lines = "";
  for (let i = 0; i < 12; i++) {
    lines += `<line x1="12" y1="2.5" x2="12" y2="7" transform="rotate(${i * 30} 12 12)" opacity="${(0.2 + 0.8 * i / 11).toFixed(2)}"/>`;
  }
  return el("span", {class: "activity " + cls, html: `<svg viewBox="0 0 24 24">${lines}</svg>`});
}

// building blocks
const fwBtn = (label, onclick, {primary = false, disabled = false} = {}) =>
  el("button", {class: primary ? "glass glass-btn tint fw-primary" : "glass glass-btn", disabled, onclick}, label);
const fwPill = (label, onclick) => el("button", {class: "fw-pill", onclick}, label);
const TONE = {ok: ["check", "green"], bad: ["alert", "red"], warn: ["alert", "amber"], info: ["info", "blue"], skip: ["minus", "gray"]};
function fwRow({icon, tone = "gray", spin = false, title, detail, extra, right}) {
  const mark = spin ? el("span", {class: "ic"}, fwActivity("small")) : icon ? fwIcon(icon, tone) : null;
  return el("div", {class: "fw-row" + (mark ? "" : " plain")}, mark,
    el("div", {class: "fw-row-text"}, el("div", {class: "t"}, title), detail && el("div", {class: "d"}, detail), extra),
    right && el("div", {class: "fw-row-right"}, right));
}
const fwGroup = (label, ...rows) => el("div", {class: "fw-groupwrap"}, label && el("div", {class: "fw-group-label"}, label),
  el("div", {class: "fw-group"}, ...rows));
function fwRing(pct) {
  const c = 2 * Math.PI * 52;
  return el("div", {class: "fw-hero ring", html: `<svg viewBox="0 0 120 120"><circle class="track" cx="60" cy="60" r="52"/>` +
    `<circle class="fill" cx="60" cy="60" r="52" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${(c * (1 - pct / 100)).toFixed(1)}" transform="rotate(-90 60 60)"/></svg>` +
    `<span>${pct}%</span>`});
}

async function renderFirmware() {
  if (S.tab !== "firmware") return;
  if (!FW.library) FW.library = await API.call("GET", "firmware/library").catch(() => ({keyboards: []}));
  if (S.dev && FW.rescue && !FW.committed) FW.rescue = false;  // the keyboard came back by itself
  if (S.dev && !FW.committed) {
    FW.target = {vid: S.dev.vid, pid: S.dev.pid, name: (S.def && S.def.name) || S.dev.name, version: S.dev.version};
  }
  $("#tabs").hidden = fwActive() || !S.dev;  // no leaving the wizard half way
  $("#page-head").hidden = true;  // each step's own heading says what the page is for
  const steps = FW.rescue && FW.step !== "mode" ? [["choose", "Choose"], ["prepare", "Prepare"], ["flash", "Install"], ["done", "Done"]]
    : [["choose", "Choose"], ["prepare", "Prepare"], ["mode", "Update mode"], ["flash", "Install"], ["done", "Done"]];
  const at = steps.findIndex(([id]) => id === FW.step);
  const v = {choose: fwChoose, prepare: fwPrepare, mode: fwMode, flash: fwFlash, done: fwDone}[FW.step]();
  const hero = v.ring != null ? fwRing(v.ring) : v.busy ? el("div", {class: "fw-hero busy"}, fwActivity())
    : el("div", {class: `fw-hero ${v.tone || "coral"}`}, fwIcon(v.icon));
  const card = el("section", {class: "glass fw-card"}, hero, el("h1", {}, v.title),
    v.lead && el("p", {class: "fw-lead"}, v.lead), ...(v.body || []),
    v.footnote && el("p", {class: "fw-footnote"}, v.footnote));
  const tools = el("div", {class: "fw-toolbar"},
    v.back ? el("button", {class: "glass glass-btn round", title: "Back", "aria-label": "Back", onclick: v.back}, fwIcon("chevron")) : null,
    el("div", {class: "spacer"}), ...(v.actions || []).filter(Boolean));
  const page = el("div", {class: "fw-page"}, card, tools);
  const root = $("#firmware-body");
  let stage = $(".fw-stage", root);
  if (!stage) {
    stage = el("div", {class: "fw-stage"});
    root.replaceChildren(fwStepsBar(steps), stage);
  } else if (root.firstElementChild.querySelectorAll(".dots i").length !== steps.length) {
    root.firstElementChild.replaceWith(fwStepsBar(steps));
  }
  fwStepsShow(root.firstElementChild, at);
  fwShow(stage, page);
}

// The step capsule stays in place: its dots stretch, and the step name glides in from the side the card comes
// from. All names sit stacked in one grid cell, so the capsule is as wide as the longest and never changes size.
function fwStepsBar(steps) {
  return el("div", {class: "glass fw-steps"},
    el("span", {class: "dots"}, steps.map(() => el("i"))),
    el("span", {class: "labels"}, steps.map(([, name], i) =>
      el("span", {}, el("span", {class: "muted"}, `Step ${i + 1} of ${steps.length}`), " ", el("b", {}, name)))));
}
function fwStepsShow(bar, at) {
  bar.querySelectorAll(".dots i").forEach((d, i) => { d.className = i < at ? "past" : i === at ? "now" : ""; });
  const labels = [...bar.querySelectorAll(".labels > span")];
  const was = labels.findIndex((l) => l.classList.contains("on"));
  if (was === at) return;
  labels.forEach((l, i) => l.classList.toggle("on", i === at));
  if (was < 0 || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  // the old name is gone before the new one shows, so they never overlap
  const dir = at > was ? 1 : -1, opts = {duration: 520, easing: "ease-out"};
  const out = `translateX(${-dir * 16}px)`, inn = `translateX(${dir * 16}px)`;
  labels[was].classList.add("off");
  labels[was].animate([{transform: "none", opacity: 1}, {transform: out, opacity: 0, offset: 0.4}, {transform: out, opacity: 0}], opts)
    .finished.then(() => labels[was].classList.remove("off"), () => {});
  labels[at].animate([{transform: inn, opacity: 0}, {transform: inn, opacity: 0, offset: 0.4}, {transform: "none", opacity: 1}], opts);
}
function fwShow(stage, page) {
  const prev = FW.shown;
  FW.shown = FW.step;
  for (const old of stage.querySelectorAll(".fw-leaving")) old.remove();
  const cur = stage.firstElementChild;
  if (!cur || !prev || prev === FW.step || matchMedia("(prefers-reduced-motion: reduce)").matches) {
    stage.replaceChildren(page);
    return;
  }
  const dir = FW_ORDER.indexOf(FW.step) >= FW_ORDER.indexOf(prev) ? 1 : -1;
  cur.classList.add("fw-leaving");
  cur.inert = true;  // its buttons must not react while it slides out
  stage.append(page);
  // transform only: fading would make the cards' ancestors translucent, and glass can't see through those
  const opts = {duration: 520, easing: "cubic-bezier(.32,.72,0,1)"};
  cur.animate([{transform: "none"}, {transform: `translateX(${-dir * 85}vw) scale(.94)`}], opts)
    .finished.then(() => cur.remove(), () => {});
  page.animate([{transform: `translateX(${dir * 85}vw) scale(.94)`}, {transform: "none"}], opts);
}

const fwCmd = (text) => el("pre", {class: "fw-cmd"}, text);
const RULE_CMD = "sudo sh -c 'install -m 644 70-taster.rules /etc/udev/rules.d/ && udevadm control --reload-rules && udevadm trigger --subsystem-match=hidraw --action=change'";

// ---- step 1: which firmware
function fwVerdict() {
  const f = FW.file, t = FW.target;
  if (!f) return null;
  const id = f.usb ? usbId(f.usb.vid, f.usb.pid) : "";
  const named = f.names.length ? ` (“${f.names[0]}”)` : "";
  const fileVer = f.known ? f.known.firmware.version : f.usb ? fwVersion(f.usb.version) : null;
  const extra = [];
  if (t && t.version != null && fileVer) {
    const have = fwVersion(t.version);
    if (versionKey(fileVer) === versionKey(have)) extra.push(" You already have this version. Installing it again is fine; it can repair a broken install.");
    else if (versionKey(fileVer) < versionKey(have)) extra.push(` This is older than the firmware on your keyboard (v${have}).`);
  }
  if (!f.stm32) {
    return {level: "bad", title: "Taster can’t install this file",
      text: "It isn’t firmware for an STM32 chip, and those are the only keyboards Taster can install firmware on (for example the Keychron Q series). Check that you downloaded the .bin file for your exact keyboard."};
  }
  if (f.known) {
    const kb = f.known.keyboard, fw = f.known.firmware;
    if (t && kb.usb !== usbId(t.vid, t.pid)) {
      return {level: "bad", title: "This firmware is for a different keyboard",
        text: `It is the official firmware for the ${kb.name}, but your keyboard is a ${t.name} (USB ID ${usbId(t.vid, t.pid)}). Installing it would stop your keyboard from working until you install the right file.`};
    }
    return {level: "good", title: "Official firmware, verified", sure: !t,
      text: `${kb.name}, version ${fw.version}. The file is exactly the official one (its checksum matches Taster’s library).` +
        (t ? "" : " Taster can’t see which keyboard is waiting in update mode: make sure it is this one.") + extra.join("")};
  }
  if (f.usb && t && (f.usb.vid !== t.vid || f.usb.pid !== t.pid)) {
    return {level: "bad", title: "This firmware is for a different keyboard",
      text: `The file is made for USB ID ${id}${named}, but your keyboard has ${usbId(t.vid, t.pid)}. Installing it would stop your keyboard from working until you install the right file.`};
  }
  if (f.usb && t) {
    return {level: "good", title: "Made for your keyboard",
      text: `The file is made for your keyboard’s USB ID (${id}${named}), version ${fwVersion(f.usb.version)}. It isn’t in Taster’s library, so Taster can’t tell whether it is an official release; only use files from a source you trust.` + extra.join("")};
  }
  if (f.usb) {
    return {level: "warn", title: "Check that this is your keyboard", sure: true,
      text: `The file is made for USB ID ${id}${named}, version ${fwVersion(f.usb.version)}. Taster can’t see which keyboard is waiting in update mode, so it can’t compare.`};
  }
  return {level: "warn", title: "Taster can’t tell which keyboard this file is for", sure: true,
    text: "The file doesn’t say which keyboard it was made for. Only continue if you are sure it is the right firmware: the wrong one stops the keyboard from working until you install the right file."};
}

async function fwChooseFile() {
  const f = await pickFile(".bin,.zip,application/octet-stream,application/zip");
  if (f) await fwUseFile(f);
}
async function fwUseFile(f) {
  FW.file = null; FW.sure = false; FW.fileName = f.name;
  try {
    FW.file = await API.call("POST", "firmware", await f.arrayBuffer(), true);
  } catch (e) {
    FW.fileName = "";
    renderFirmware();
    throw e;
  }
  renderFirmware();
}

function fwChoose() {
  const t = FW.target, kb = libraryFor(t), v = fwVerdict();
  const ok = v && v.level !== "bad" && (!v.sure || FW.sure);
  const body = [];
  if (t) {
    body.push(fwGroup("", fwRow({icon: "keyboard", tone: "gray", title: t.name,
      detail: `Firmware ${t.version == null ? "version unknown" : "v" + fwVersion(t.version)} · USB ${usbId(t.vid, t.pid)}`})));
  }
  const rows = [kb
    ? fwRow({icon: "download", tone: "blue", title: "Download the firmware", detail: kb.downloadHint,
        right: el("a", {class: "fw-pill", href: kb.download, target: "_blank", rel: "noopener noreferrer"}, "Open", fwIcon("external"))})
    : fwRow({icon: "download", tone: "blue", title: "Get the firmware",
        detail: "Download the .bin file for your exact keyboard from the maker’s website, or build it with QMK."})];
  rows.push(fwRow({icon: "doc", tone: "gray", title: FW.file ? FW.fileName : "Choose the downloaded file",
    detail: FW.file ? `${FW.file.size.toLocaleString("en")} bytes` : kb ? "Taster checks that it is exactly the official file." : "A .bin file, or a .zip with one .bin inside.",
    right: fwPill(FW.file ? "Change…" : "Choose…", guard(fwChooseFile))}));
  if (v) rows.push(fwRow({icon: v.level === "good" ? "seal" : v.level === "bad" ? "alert" : "warning",
    tone: {good: "green", warn: "amber", bad: "red"}[v.level], title: v.title, detail: v.text}));
  if (v && v.sure) {
    rows.push(fwRow({title: "I’m sure this is the right firmware for my keyboard",
      right: el("label", {class: "fw-switch fw-sure"}, el("input", {type: "checkbox", checked: FW.sure,
        onchange: (e) => { FW.sure = e.target.checked; renderFirmware(); }}), el("span"))}));
  }
  body.push(fwGroup("Firmware file", ...rows));
  return {
    icon: "keyboard", tone: "coral",
    title: t ? "Update your keyboard’s firmware" : "Your keyboard is waiting for new firmware",
    lead: t ? "Taster guides you through it and checks the file before anything happens."
      : "It is in firmware-update mode, so it doesn’t type right now. Choose the firmware to install, or unplug the keyboard and plug it back in to use it normally.",
    body,
    footnote: "Nothing changes on your keyboard until you start the install.",
    actions: [fwBtn("Continue", guard(fwToPrepare), {primary: true, disabled: !ok})],
  };
}

// ---- step 2: backup and checks
async function fwToPrepare() {
  fwGo("prepare");
  if (S.dev && !FW.backup) await fwBackup();
}
async function fwBackup() {
  FW.backupError = "";
  try {
    const b = await collectBackup();
    const name = (S.def.name || "keyboard").replace(/[^\w-]+/g, "-").toLowerCase();
    FW.backupName = `${name}-before-firmware-${new Date().toISOString().slice(0, 10)}.json`;
    download(FW.backupName, JSON.stringify(b, null, 1));
    FW.backup = b;
  } catch (e) {
    FW.backupError = e.message || String(e);
  }
  renderFirmware();
}
async function fwRecheck() {
  await scan();
  renderFirmware();
}
function fwPrepare() {
  const check = (state, title, detail, extra) => fwRow({icon: (TONE[state] || [])[0], tone: (TONE[state] || [])[1], spin: state === "wait", title, detail, extra});
  const rows = [];
  if (FW.backup) rows.push(check("ok", "Backup saved", `“${FW.backupName}” is in your Downloads folder. Installing firmware usually resets the keymap, knob, macros and lighting; Taster offers to put them back afterwards.`));
  else if (FW.backupError) rows.push(check("bad", "The backup failed", FW.backupError, fwPill("Try again", guard(fwBackup))));
  else if (S.dev) rows.push(check("wait", "Saving a backup…"));
  else rows.push(check("skip", "No backup", "Not possible while the keyboard is in update mode. Your settings will most likely be reset to the factory defaults."));
  rows.push(S.dfuUtil ? check("ok", "dfu-util is installed", "The standard tool that writes firmware to STM32 chips. Taster runs it for you.")
    : check("bad", "dfu-util is missing", "Taster uses this standard tool to write the firmware. Install it with:", fwCmd("sudo apt install dfu-util")));
  rows.push(S.ruleDfu ? check("ok", "Permission rule is up to date", "Taster may talk to the keyboard in update mode, so no password is needed while installing.")
    : check("bad", "The permission rule needs an update", "It now also covers firmware-update mode. Run this once in Taster’s folder (see README.md), even if you installed the rule before:", fwCmd(RULE_CMD)));
  const cable = fwRow({icon: "cable", tone: "blue", title: "Use a reliable cable and USB port",
    detail: "Don’t unplug the keyboard while the firmware installs. If it does get interrupted, nothing is lost: the update mode is built into the chip, so you can always try again."});
  const ready = S.dfuUtil && S.ruleDfu && (FW.backup || !S.dev);
  return {
    icon: "checklist", tone: "amber",
    title: "Get ready",
    lead: "Taster saves a backup of your settings and checks that everything the install needs is in place.",
    body: [fwGroup("", ...rows), fwGroup("", cable)],
    back: () => fwGo("choose"),
    actions: [!(S.dfuUtil && S.ruleDfu) && fwBtn("Check Again", guard(fwRecheck)),
      fwBtn("Continue", () => fwGo(FW.rescue ? "flash" : "mode"), {primary: true, disabled: !ready})],
  };
}

// ---- step 3: firmware-update mode
const RESET_FIGURE = `<svg viewBox="0 0 540 120" aria-hidden="true">
  <g transform="translate(10 10)">
    <rect class="f-kb" x="0" y="25" width="120" height="62" rx="9"/>
    <path class="f-keys" d="M12 40h12M30 40h12M48 40h12M66 40h12M84 40h12M102 40h6M12 55h18M36 55h12M54 55h12M72 55h12M90 55h18M12 70h12M30 70h48M84 70h12M102 70h6"/>
    <rect class="f-port" x="119" y="36" width="6" height="12" rx="1.5"/>
    <rect class="f-plug" x="146" y="34" width="14" height="16" rx="3"/><path class="f-cable" d="M160 42c10 0 8 40 18 40"/>
    <path class="f-arrow" d="M132 22h22M148 16l6 6-6 6"/>
  </g>
  <g transform="translate(200 10)">
    <rect class="f-pcb" x="0" y="8" width="140" height="92" rx="8"/>
    <rect class="f-cap" x="10" y="16" width="26" height="22" rx="4"/><rect class="f-cap" x="104" y="16" width="26" height="22" rx="4"/>
    <rect class="f-gap" x="10" y="50" width="120" height="38" rx="5"/>
    <rect class="f-switch" x="78" y="57" width="24" height="24" rx="3"/><path class="f-keys" d="M90 63v12M84 69h12"/>
    <circle class="f-ring" cx="58" cy="69" r="10"/><circle class="f-btn" cx="58" cy="69" r="4.5"/>
    <path class="f-pick" d="M20 -2 56 64"/>
  </g>
  <g transform="translate(380 10)">
    <rect class="f-kb" x="0" y="25" width="120" height="62" rx="9"/>
    <path class="f-keys" d="M12 40h12M30 40h12M48 40h12M66 40h12M84 40h12M102 40h6M12 55h18M36 55h12M54 55h12M72 55h12M90 55h18M12 70h12M30 70h48M84 70h12M102 70h6"/>
    <rect class="f-plug" x="122" y="34" width="14" height="16" rx="3"/><path class="f-cable" d="M136 42c10 0 4 40 14 40"/>
    <path class="f-arrow" d="M152 22h-14M144 16l-6 6 6 6"/>
    <circle class="f-clock" cx="60" cy="8" r="13"/><path class="f-keys" d="M60 1v7l5 3"/>
  </g>
</svg>`;

async function fwEnterMode() {
  FW.committed = true;
  FW.waitShown = "";
  FW.since = Date.now();
  FW.error = "";
  if (S.kb) await S.kb.bootloader();
  fwWaitForMode();
}
async function fwWaitForMode() {
  fwStop();
  try {
    const data = await API.call("GET", "devices");
    S.dfu = data.dfu || [];
    if (S.dfu.length > 1) FW.error = "More than one device is in firmware-update mode. Unplug the others.";
    else if (S.dfu.length === 1 && !S.dfu[0].access) FW.error = "The keyboard is in update mode, but Taster may not talk to it. Install the current permission rule (see the Prepare step), then unplug the keyboard and start again.";
    else if (S.dfu.length === 1) return fwStartFlash();
    else FW.error = "";
  } catch (e) {
    if (e.kind === "server") return showServerGone();
  }
  // redraw only when something changed: anything redrawn inside glass makes the browser recompute the glass
  const shown = `${FW.error}|${Date.now() - FW.since > 6000}`;
  if (shown !== FW.waitShown) {
    FW.waitShown = shown;
    renderFirmware();
  }
  FW.timer = setTimeout(fwWaitForMode, 700);
}
function fwCancelMode() {
  fwStop();
  FW.committed = false;
  fwGo("prepare");
  if (!S.dev) scan();
}
function fwMode() {
  const kb = libraryFor(FW.target);
  if (!FW.committed) {
    return {
      icon: "download", tone: "rose",
      title: "Ready to install",
      lead: "Taster restarts your keyboard into firmware-update mode and then installs the firmware by itself. It takes less than a minute.",
      body: [fwGroup("", fwRow({icon: "hand", tone: "gray", title: "Use your mouse",
        detail: "While the install runs, the keyboard doesn’t type and its lights are off."}))],
      back: () => fwGo("prepare"),
      actions: [fwBtn("Restart and Install", guard(fwEnterMode), {primary: true})],
    };
  }
  const slow = Date.now() - FW.since > 6000;
  const body = [];
  if (FW.error) body.push(fwGroup("", fwRow({icon: "alert", tone: "red", title: "Something is in the way", detail: FW.error})));
  if (slow) {
    body.push(fwGroup("How", el("div", {class: "fw-figure-box"},
      el("div", {class: "fw-figure", html: RESET_FIGURE}),
      el("ol", {class: "fw-figure-steps"},
        el("li", {}, el("b", {}, "Unplug"), " the keyboard’s cable."),
        el("li", {}, el("b", {}, "Hold the reset button. "), kb ? kb.resetButton : "Where it is differs between keyboards; on many it is on the circuit board under the space bar. The keyboard’s manual tells you. A toothpick works well."),
        el("li", {}, el("b", {}, "Plug the cable back in"), " while you hold the button, then let go after about 2 seconds.")))));
  }
  return {  // no spinner once the guide shows: people read it for a while, and a turning spinner costs power
    busy: !slow, icon: "hand", tone: "amber",
    title: slow ? "Press the reset button" : "Switching to update mode…",
    lead: slow ? "The keyboard didn’t switch by itself. Use its reset button as shown below; Taster continues as soon as it sees the keyboard in update mode."
      : "This usually takes a second.",
    body,
    footnote: "Changed your mind? Cancel, then unplug the keyboard and plug it back in if it stays dark.",
    actions: [fwBtn("Cancel", fwCancelMode)],
  };
}

// ---- step 4: install
async function fwStartFlash() {
  fwStop();
  FW.committed = true;
  FW.step = "flash";
  FW.error = "";
  try {
    FW.flash = await API.call("POST", "firmware/flash", {sha256: FW.file.sha256});
  } catch (e) {
    if (e.kind === "server") return showServerGone();
    FW.flash = {state: "failed", message: e.message, log: ""};
  }
  fwPollFlash();
}
async function fwPollFlash() {
  fwStop();
  if (FW.flash && FW.flash.state === "running") {
    try { FW.flash = await API.call("GET", "firmware/flash"); } catch (e) { if (e.kind === "server") return showServerGone(); }
  }
  if (FW.flash && FW.flash.state === "done") {
    FW.step = "done";
    FW.doneAt = Date.now();
    FW.restored = null;
    renderFirmware();
    return;
  }
  renderFirmware();
  if (FW.flash && FW.flash.state === "running") FW.timer = setTimeout(fwPollFlash, 300);
}
function fwFlash() {
  const f = FW.flash;
  if (!f) {  // rescue: the keyboard is already in update mode; installing starts on this click
    return {
      icon: "chip", tone: "rose",
      title: "Ready to install",
      lead: `Taster installs “${FW.fileName}” on the keyboard that is waiting in update mode. It takes a few seconds.`,
      back: () => fwGo("prepare"),
      actions: [fwBtn("Install Now", guard(fwStartFlash), {primary: true})],
    };
  }
  const details = f.log ? el("details", {class: "help fw-details"}, el("summary", {}, "Details"), el("pre", {class: "fw-log"}, f.log)) : null;
  if (f.state === "failed") {
    return {
      icon: "warning", tone: "red",
      title: "The install didn’t finish",
      lead: "Your keyboard is fine: the update mode is built into its chip, so you can simply try again.",
      body: [fwGroup("", fwRow({icon: "alert", tone: "red", title: "What happened", detail: f.message || "dfu-util reported an error.", extra: details}))],
      footnote: "If the keyboard has left update mode (for example after unplugging it), Taster restarts it into update mode first, or shows you how.",
      actions: [fwBtn("Try Again", guard(fwRetry), {primary: true})],
    };
  }
  const phase = {erase: "Erasing the old firmware…", download: "Writing the new firmware…"}[f.phase] || "Starting…";
  return {
    ring: f.percent || 0,
    title: "Installing the firmware",
    lead: `${phase} Don’t unplug the keyboard.`,
    body: details ? [details] : [],
  };
}

async function fwRetry() {
  FW.flash = null;
  FW.step = "mode";
  await fwEnterMode();  // a keyboard that is still (or again) in update mode is found right away
}

// ---- step 5: done, settings back
async function fwRestore() {
  const lost = await applyBackup(FW.backup);
  FW.restored = {lost};
  renderFirmware();
}
function fwFinish() {
  fwReset();
  $("#tabs").hidden = !S.dev;
  if (S.dev) showTab("keymap");
  else scan();
}
function fwDone() {
  const t = FW.target, kb = libraryFor(t || S.dev) || (FW.file && FW.file.known && FW.file.known.keyboard);
  const expected = FW.file && FW.file.usb ? FW.file.usb.version : null;
  const back = S.dev && (!t || (S.dev.vid === t.vid && S.dev.pid === t.pid));
  if (!back) {
    if (!FW.timer && Date.now() - FW.doneAt < 20000) {
      FW.timer = setTimeout(() => { FW.timer = null; if (FW.step === "done") renderFirmware(); }, 4000);
    }
    return {
      busy: true,
      title: "Restarting your keyboard…",
      lead: Date.now() - FW.doneAt > 15000 ? "The firmware is installed. If the keyboard stays dark, unplug it and plug it back in."
        : "The firmware is installed. The keyboard restarts by itself; this takes a few seconds.",
    };
  }
  const now = S.dev.version, name = (S.def && S.def.name) || S.dev.name;
  const versions = t && t.version != null && now != null ? `v${fwVersion(t.version)} → v${fwVersion(now)}` : now != null ? `v${fwVersion(now)}` : "";
  const failed = expected != null && now != null && now !== expected;
  const body = [];
  if (FW.backup) {
    const changed = FW.backup.protocol !== S.protocol;
    const lost = FW.restored && FW.restored.lost;
    body.push(fwGroup("Your settings", FW.restored
      ? fwRow({icon: "check", tone: "green", title: "Settings restored",
          detail: "Keymap, knob, macros and lighting are back." + (lost ? ` ${lost} key${lost === 1 ? " has" : "s have"} no match in the new firmware and ${lost === 1 ? "is" : "are"} now empty; check the Keymap tab.` : "")})
      : fwRow({icon: "restore", tone: "blue", title: "Put your settings back",
          detail: "The new firmware most likely started with factory settings. Taster restores the keymap, knob actions, macros and lighting it saved before the install." +
            (changed ? ` The new firmware uses VIA protocol ${S.protocol} (before: ${FW.backup.protocol}); Taster converts the keys.` : ""),
          right: fwPill("Restore", guard(fwRestore))})));
  }
  body.push(fwGroup("If something acts strangely", fwRow({icon: "info", tone: "gray", title: "Reset to factory settings",
    detail: kb && kb.factoryReset ? kb.factoryReset : "The keyboard’s manual tells you how; with VIA firmware it is usually a key combination."})));
  return {
    icon: failed ? "warning" : "seal", tone: failed ? "amber" : "green",
    title: failed ? "The update didn’t take effect" : "Your firmware is updated",
    lead: failed ? `${name} should now have v${fwVersion(expected)} but still reports v${fwVersion(now)}. Try the install again.`
      : `${name}${versions ? ` · ${versions}` : ""}`,
    body,
    actions: [fwBtn("Done", fwFinish, {primary: !FW.backup || !!FW.restored})],
  };
}

// ------------------------------------------------------------------ settings tab
function renderSettings() {
  const d = S.dev, def = S.def, hx = S.kc.hex;
  const fw = S.firmware;
  const info = [
    ["Keyboard", def.name || d.name], ["USB ID", `${hx(d.vid)}:${hx(d.pid)}`],
    ["Firmware version", d.version == null ? "unknown" : "v" + fwVersion(d.version)], ["VIA protocol", String(S.protocol)],
    ["Firmware value", fw == null ? "not reported" : `0x${fw.toString(16).padStart(8, "0")}`],
    ["Layers", String(S.layers)], ["Macros", `${S.macroInfo.count} (${S.macroInfo.size} bytes)`],
    ["Layout file", S.defSource === "bundled" ? "built into Taster" : "loaded by you"],
    ["Device", d.path],
  ];
  $("#settings-body").replaceChildren(
    el("div", {class: "card"}, el("h2", {}, "Backup"),
      el("p", {class: "muted"}, "Save all layers, knob actions, macros and lighting settings to a file, or load such a file back onto the keyboard."),
      el("div", {class: "actions"},
        el("button", {class: "primary", onclick: guard(saveBackup)}, "Save backup to file…"),
        el("button", {onclick: guard(loadBackup)}, "Load backup from file…"))),
    el("div", {class: "card"}, el("h2", {}, "Keyboard"),
      el("div", {class: "info"}, ...info.flatMap(([a, b]) => [el("div", {}, a), el("div", {}, b)])),
      el("div", {class: "actions"},
        el("button", {onclick: guard(importDefinition)}, "Load a different layout file…"),
        S.defSource === "user" && el("button", {onclick: guard(removeDefinition)}, "Remove the layout file you loaded"))),
    el("div", {class: "card"}, el("h2", {}, "Reset"),
      el("p", {class: "muted"}, "Puts the keymap back to how it came from the factory. Macros and lighting are not changed. Save a backup first if you want to keep your current layout."),
      el("div", {class: "actions"},
        el("button", {class: "danger", onclick: guard(resetKeymap)}, "Reset keymap to factory default…"),
        el("button", {class: "danger", onclick: guard(bootloader)}, "Restart into firmware-update mode…"))),
    el("div", {class: "card"}, el("h2", {}, "Taster"),
      el("p", {class: "muted"}, "Taster stops by itself when you close this window. To remove it from your computer, run “taster --uninstall” in a terminal."),
      el("div", {class: "actions"}, el("button", {onclick: guard(quit)}, "Quit Taster"))),
  );
}

async function collectBackup() {
  const lighting = {};
  for (const it of menuItems(S.menus)) {
    const [, ...prefix] = it.content;
    const v = await S.kb.getCustom(prefix, itemLen(it));
    if (v !== null) lighting[prefix.join(",")] = v;
  }
  const macroBytes = S.macroInfo.count ? await S.kb.readMacroBytes(S.macroInfo.size) : [];
  let end = macroBytes.length;
  while (end > 0 && macroBytes[end - 1] === 0) end--;
  return {
    app: "taster", format: 1, saved: new Date().toISOString(),
    keyboard: {name: S.def.name || S.dev.name, vid: S.dev.vid, pid: S.dev.pid},
    protocol: S.protocol, layers: S.layers, matrix: {rows: S.rows, cols: S.cols},
    layoutOptions: KLE.packOptions(S.options, S.optionLabels),
    keymap: await S.kb.readKeymap(S.layers, S.rows, S.cols),
    encoders: S.encoders, macros: macroBytes.slice(0, end), lighting,
  };
}
async function saveBackup() {
  const b = await collectBackup();
  const name = (S.def.name || "keyboard").replace(/[^\w-]+/g, "-").toLowerCase();
  download(`${name}-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(b, null, 1));
  toast("Backup saved to your Downloads folder.");
}
async function loadBackup() {
  const f = await pickFile(".json,application/json");
  if (!f) return;
  let b;
  try { b = JSON.parse(await f.text()); } catch { throw new Error("That file is not a Taster backup."); }
  if (b.app !== "taster" || !Array.isArray(b.keymap)) throw new Error("That file is not a Taster backup.");
  if (b.keyboard.vid !== S.dev.vid || b.keyboard.pid !== S.dev.pid) {
    if (!await confirmBox("Different keyboard", `This backup is from “${b.keyboard.name}”. Load it anyway? Keys may end up in the wrong places.`, "Load anyway", "danger")) return;
  }
  if (!await confirmBox("Load backup?", "This replaces the keymap, knob actions, macros and lighting on the keyboard with the backup.", "Load backup")) return;
  const lost = await applyBackup(b);
  toast(lost ? `Backup loaded. ${lost} key${lost === 1 ? " has" : "s have"} no match in this firmware and ${lost === 1 ? "is" : "are"} now empty.` : "Backup loaded onto the keyboard.");
}
// Key codes from a backup, in this firmware's numbering. VIA protocol 10, 11 and 12 number some keys
// differently (layer keys, macros, lighting, ...), so each code goes old table -> name -> this table.
function convertBackupCodes(b) {
  const from = KEYCODES.forKeyboard({protocol: b.protocol, layers: b.layers, macros: S.macroInfo.count,
                                     customKeycodes: S.def.customKeycodes || []});
  if (from.version === S.kc.version) return {keymap: b.keymap, encoders: b.encoders, lost: 0};
  let lost = 0;
  const conv = (code) => {
    if (code == null) return code;
    const name = from.describe(code).name;
    if (/^0x/i.test(name)) { lost++; return 0; }  // a code the old table doesn't know: its meaning can't be carried over
    try { return S.kc.parse(name); } catch { lost++; return 0; }
  };
  const keymap = b.keymap.map((layer) => layer.map((row) => row.map(conv)));
  const encoders = b.encoders && b.encoders.map((layer) => layer && Object.fromEntries(
    Object.entries(layer).map(([id, pair]) => [id, pair && pair.map(conv)])));
  return {keymap, encoders, lost};
}
// Writes a backup onto the keyboard; returns how many keys could not be converted.
async function applyBackup(b) {
  const {keymap, encoders, lost} = convertBackupCodes(b);
  const map = Array.from({length: S.layers}, (_, l) => Array.from({length: S.rows}, (_, r) =>
    Array.from({length: S.cols}, (_, c) => keymap[l]?.[r]?.[c] ?? (l === 0 ? 0 : 1))));
  await S.kb.writeKeymap(map);
  if (encoders && S.encoders) {
    for (let l = 0; l < S.layers; l++) for (const id of S.encoderIds) {
      const e = encoders[l]?.[id];
      if (e) { await S.kb.setEncoder(l, +id, false, e[0]); await S.kb.setEncoder(l, +id, true, e[1]); }
    }
  }
  if (S.macroInfo.count && Array.isArray(b.macros) && b.macros.length <= S.macroInfo.size) await S.kb.writeMacroBytes(b.macros, S.macroInfo.size);
  const channels = new Set();
  for (const [prefix, bytes] of Object.entries(b.lighting || {})) {
    const p = prefix.split(",").map(Number);
    await S.kb.setCustom(p, bytes);
    channels.add(p[0]);
  }
  for (const ch of channels) await S.kb.saveCustom(ch);
  if (b.layoutOptions != null && S.optionLabels.length) await S.kb.setLayoutOptions(b.layoutOptions);
  await loadKeyboard({definition: S.def, source: S.defSource});
  return lost;
}
async function removeDefinition() {
  await API.call("DELETE", `definition?vid=${S.dev.vid}&pid=${S.dev.pid}`);
  toast("Layout file removed.");
  const dev = S.dev;
  S.dev = null;
  await connect(dev);
}
async function resetKeymap() {
  if (!await confirmBox("Reset keymap?", "All layers and knob actions go back to the factory default. This cannot be undone (unless you saved a backup).", "Reset keymap", "danger")) return;
  await S.kb.resetKeymap();
  toast("Keymap reset.");
  await loadKeyboard({definition: S.def, source: S.defSource});
}
async function bootloader() {
  if (!await confirmBox("Firmware-update mode?", "The keyboard stops working as a keyboard until you flash firmware or unplug it and plug it back in. Only do this if you are about to update the firmware.", "Restart into update mode", "danger")) return;
  await S.kb.bootloader();
  disconnect();
}
async function quit() {
  await API.call("POST", "quit").catch(() => {});
  showServerGone();
  window.close();
}

// ------------------------------------------------------------------ start
let scanTimer = null;
function start() {
  if (!API.token) {
    showStatus("Start Taster from your app menu", [el("p", {}, "This page only works when opened by Taster.")]);
    return;
  }
  const ev = new EventSource(`/api/events?token=${encodeURIComponent(API.token)}`);
  ev.addEventListener("quit", () => { ev.close(); showServerGone(); });
  scan();
  scanTimer = setInterval(scan, 2000);
  paintBackdrop();
  lensStart();
}
start();
