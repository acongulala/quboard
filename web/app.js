const EXPLORER = "https://testnet.qmsscan.io";
const main = document.getElementById("main");
const api = async (p) => {
  const r = await fetch("/v1" + p);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `The API answered with status ${r.status}`);
  return j;
};
// Token names come from anyone's contract: everything is inserted as text, never as HTML.
const el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) if (k === "class") e.className = v; else if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else if (v !== null && v !== undefined) e.setAttribute(k, v);
  e.append(...kids.flat().filter((k) => k !== null && k !== undefined));
  return e;
};
const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 2 });
const whole = new Intl.NumberFormat("en");
const num = (v) => (v == null ? "–" : Math.abs(v) >= 1e4 ? compact.format(v) : v !== 0 && Math.abs(v) < 0.0001 ? v.toExponential(2) : new Intl.NumberFormat("en", { maximumSignificantDigits: 5 }).format(v));
const usd = (v) => (v == null ? "–" : "$" + num(v));
const count = (v) => (v == null ? "–" : whole.format(v));
const sign = (v) => (Math.abs(v) < 0.00005 ? 0 : Math.sign(v)); // shows as 0.00%, so it is neither up nor down
const pct = (v) => (v == null ? "–" : ["−", "", "+"][sign(v) + 1] + Math.abs(v * 100).toFixed(2) + "%");
const change = (v) => el("span", { class: ["down", "", "up"][sign(v) + 1] }, pct(v));
const amount = (raw, dec) => (raw == null || dec == null ? "–" : num(Number(raw) / 10 ** dec));
const short = (a) => a.slice(0, 6) + "…" + a.slice(-4);
const ago = (t) => { const s = Math.max(0, (Date.now() - Date.parse(t)) / 1000); return s < 60 ? Math.floor(s) + "s ago" : s < 3600 ? Math.floor(s / 60) + "m ago" : s < 86400 ? Math.floor(s / 3600) + "h ago" : Math.floor(s / 86400) + "d ago"; };
const time = (t) => el("time", { datetime: t, title: new Date(t).toLocaleString() }, ago(t));
const ext = (kind, id, text) => el("a", { href: `${EXPLORER}/${kind}/${id}`, rel: "noopener", target: "_blank", title: id }, text ?? short(id));
const sym = (t) => t.symbol || short(t.address);
const pair = (p) => `${sym(p.token0)} / ${sym(p.token1)}`;

const tile = (label, value) => el("div", {}, el("dt", {}, label), el("dd", {}, value));
const stats = (...tiles) => el("dl", { class: "stats" }, tiles);
const card = (title, ...kids) => el("section", { class: "card" }, el("h2", {}, title), ...kids);
const figure = (label, value) => el("div", { class: "figure" }, el("span", {}, label), el("b", {}, value));
/** The blue band every page opens with: title, main figures and, on some pages, the main chart. */
const hero = (title, sub, figures = [], ...rest) => el("div", { class: rest.some((k) => k?.matches?.(".plot")) ? "band hero chart" : "band hero" }, el("div", { class: "wrap" },
  el("div", { class: "lead" }, el("div", {}, el("h1", {}, title), sub ? el("p", { class: "sub" }, sub) : null), figures.length ? el("div", { class: "figures" }, figures) : null), ...rest));
const table = (cols, rows, empty = "Nothing here yet.", name = "") => rows.length
  ? el("div", { class: "scroll" }, el("table", { class: name }, el("thead", {}, el("tr", {}, cols.map(([h, , r]) => el("th", { class: r ? "r" : "", scope: "col" }, h)))),
      el("tbody", {}, rows.map((x) => el("tr", {}, cols.map(([, f, r]) => el("td", { class: r ? "r" : "" }, f(x) ?? "–")))))))
  : el("p", { class: "empty" }, empty);

let plots = [];
const asTable = (title, data, key, fmt) => el("details", {}, el("summary", {}, title), table([["Time", (p) => new Date(p.time).toLocaleString()], ["Value", (p) => fmt(p[key]), true]], [...data].reverse()));
/** One series per chart. kind: "line" | "bars", or "cells" | "steps" for the big chart in the blue band. */
function chart(title, points, key, fmt, kind) {
  const holder = plot(title, points, key, fmt, kind);
  return card(title, holder, holder.matches(".plot") ? asTable("Show as table", points.filter((p) => p[key] != null), key, fmt) : null);
}
function plot(title, points, key, fmt, kind) {
  const data = points.filter((p) => p[key] != null);
  if (!data.length) return el("p", { class: "empty" }, "No data in this range yet.");
  const holder = el("div", { class: "plot", role: "img", "aria-label": `${title}. Latest: ${fmt(data.at(-1)[key])}` });
  const xs = data.map((p) => Date.parse(p.time) / 1000), ys = data.map((p) => p[key]);
  const big = kind === "cells" || kind === "steps", bars = kind === "bars" || kind === "cells";
  plots.push(() => {
    const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
    const tip = el("div", { class: "tip", hidden: "" });
    const axis = { stroke: big ? "#fff" : css("--muted"), font: "13px 'Funnel Sans', system-ui", ticks: { show: false }, grid: { stroke: css("--line"), width: 1 } };
    const step = xs.length > 1 ? Math.min(...xs.slice(1).map((x, i) => x - xs[i])) : 3600;
    const height = holder.clientHeight;
    const u = new uPlot({
      width: holder.clientWidth, height, legend: { show: false }, ...(big ? { padding: [8, 0, 0, 0] } : {}),
      cursor: { y: false, drag: { x: false, y: false }, points: { size: bars ? 0 : 9 } },
      scales: { x: { range: (_, a, b) => (kind === "steps" ? [a, b + step] : bars || a === b ? [a - step / 2, b + step / 2] : [a, b]) }, y: { range: (_, lo, hi) => { if (bars) return [0, hi * (big ? 1 : 1.1) || 1]; const pad = (hi - lo) * 0.1 || Math.abs(hi) * 0.05 || 1; return [Math.max(0, lo - pad), hi + pad]; } } },
      axes: [{ ...axis, grid: { show: false }, ...(big ? { size: 40, gap: 12, ...ticks(xs, step) } : {}) }, { ...axis, show: !big, size: 64, values: (_, v) => v.map(fmt) }],
      series: [{}, big ? { paths: () => null, points: { show: false } } : bars
        ? { stroke: css("--series"), fill: css("--series"), width: 0, paths: uPlot.paths.bars({ size: [0.85, 24], gap: 2 }), points: { show: false } }
        : { stroke: css("--series"), width: 2, points: { show: xs.length < 2, size: 8, fill: css("--series") } }],
      hooks: { draw: big ? [(c) => (kind === "cells" ? drawCells : drawSteps)(c, xs, ys, step, css)] : [], setCursor: [(c) => {
        const i = c.cursor.idx; tip.hidden = i == null || c.cursor.left < 0; if (tip.hidden) return;
        tip.replaceChildren(el("b", {}, fmt(ys[i])), el("span", {}, new Date(xs[i] * 1000).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })));
        const x = c.valToPos(xs[i], "x") + c.over.offsetLeft;
        tip.style.left = Math.max(0, Math.min(x + 12, holder.clientWidth - tip.offsetWidth)) + "px";
        if (x + 12 + tip.offsetWidth > holder.clientWidth) tip.style.left = Math.max(0, x - 12 - tip.offsetWidth) + "px";
      }] },
    }, [xs, ys], holder);
    holder.append(tip);
    return u;
  });
  return holder;
}
/** One line of time labels at round hours or days, spaced to fit. Daily buckets are UTC days. */
function ticks(xs, step) {
  const daily = step >= 86400, unit = daily ? 86400 : 3600, first = xs[0], last = xs.at(-1);
  const hour = (t) => new Date(t * 1000).getHours();
  return {
    splits: (u) => {
      const room = Math.max(1, Math.floor(u.width / 64)), units = (last - first) / unit + 1;
      const every = (daily ? [1, 2, 3, 5, 7, 14, 30] : [1, 2, 3, 4, 6, 12, 24, 48]).find((n) => units / n <= room) ?? Math.ceil(units / room);
      let t = first;
      if (!daily) { t = Math.ceil(t / unit) * unit; while (hour(t) % Math.min(every, 24)) t += unit; }
      const out = [];
      for (; t <= last; t += every * unit) out.push(t);
      return out;
    },
    values: (u, at) => at.map((t) => {
      const x = u.valToPos(t, "x");
      if (x < 22 || x > u.width - 22) return "";
      if (daily) return new Date(t * 1000).toLocaleDateString("en", { month: "short", day: "numeric", timeZone: "UTC" });
      return new Date(t * 1000).toLocaleString("en", hour(t) ? { hour: "numeric" } : { month: "short", day: "numeric" });
    }),
  };
}
/** Bars built from stacked cells, like the logo. The newest one is yellow. */
function drawCells(u, xs, ys, step, css) {
  const { ctx, bbox: b } = u, r = devicePixelRatio, bottom = b.top + b.height;
  const slot = u.valToPos(xs[0] + step, "x", true) - u.valToPos(xs[0], "x", true), gap = Math.min(6 * r, slot * 0.2);
  ctx.save();
  xs.forEach((x, i) => {
    const top = u.valToPos(ys[i], "y", true);
    ctx.fillStyle = i === xs.length - 1 ? css("--yellow") : "#fff";
    ctx.fillRect(u.valToPos(x, "x", true) - slot / 2 + gap / 2, top, slot - gap, bottom - top);
  });
  for (let y = bottom - 16 * r; y > b.top; y -= 16 * r) ctx.clearRect(b.left, y, b.width, 3 * r);
  ctx.restore();
}
/** A price holds until the next trade, so the line moves in steps. */
function drawSteps(u, xs, ys, step, css) {
  const { ctx, bbox: b } = u, r = devicePixelRatio, bottom = b.top + b.height, right = b.left + b.width;
  const px = xs.map((x) => u.valToPos(x, "x", true)), py = ys.map((y) => u.valToPos(y, "y", true)), size = 22 * r;
  const line = new Path2D();
  line.moveTo(px[0], py[0]);
  for (let i = 1; i < px.length; i++) { line.lineTo(px[i], py[i - 1]); line.lineTo(px[i], py[i]); }
  line.lineTo(right, py.at(-1));
  const area = new Path2D(line);
  area.lineTo(right, bottom); area.lineTo(px[0], bottom);
  ctx.save();
  ctx.fillStyle = css("--deep"); ctx.fill(area);
  ctx.strokeStyle = "#fff"; ctx.lineWidth = 3 * r; ctx.stroke(line);
  ctx.fillStyle = css("--yellow"); ctx.fillRect(right - size, Math.min(Math.max(py.at(-1) - size / 2, b.top), bottom - size), size, size);
  ctx.restore();
}
let live = [];
function draw() { live.forEach((u) => u.destroy()); document.querySelectorAll(".tip").forEach((t) => t.remove()); live = plots.map((f) => f()); }

const RANGES = { "24h": ["1h", 24], "7d": ["1h", 168], "30d": ["1d", 30] };
const LAST = { "24h": "last 24 hours", "7d": "last 7 days", "30d": "last 30 days" };
let range = "24h";
const filters = () => el("div", { class: "filters", role: "group", "aria-label": "Time range" }, Object.keys(RANGES).map((k) =>
  el("button", { type: "button", "aria-pressed": String(k === range), onclick: () => { range = k; render(); } }, k)));

const poolCols = [
  ["Pool", (p) => el("a", { href: "#/pool/" + p.address }, pair(p))],
  ["Price", (p) => (p.price == null ? "–" : `${num(p.price)} ${sym(p.token1)}`), true],
  ["24h change", (p) => change(p.price_change_24h), true], ["24h volume", (p) => usd(p.volume_24h_usd), true], ["24h swaps", (p) => count(p.swaps_24h), true], ["TVL", (p) => usd(p.tvl_usd), true],
];
const poolTable = (rows) => table(poolCols, rows, undefined, "pools");
const swapTable = (items, pools) => {
  const by = new Map(pools.map((p) => [p.address, p]));
  const side = (s, want) => { const p = by.get(s.pool); if (!p) return "–"; const zeroIn = Number(s.amount0) > 0; const zero = want === "in" ? zeroIn : !zeroIn; const t = zero ? p.token0 : p.token1; return `${amount(Math.abs(Number(zero ? s.amount0 : s.amount1)), t.decimals)} ${sym(t)}`; };
  return table([["Time", (s) => time(s.timestamp)], ["Sold", (s) => side(s, "in"), true], ["Bought", (s) => side(s, "out"), true], ["Value", (s) => usd(s.volume_usd), true], ["Trader", (s) => ext("address", s.trader)], ["Transaction", (s) => ext("tx", s.tx)]], items, "No swaps yet.");
};

const blockRow = (b) => {
  const gas = ((b.gas_used / b.gas_limit) * 100).toFixed(1) + "%";
  return el("li", {}, el("div", { class: "row" }, el("span", { class: b.finalized ? "cell full" : "cell" }), ext("block", b.number, count(b.number)), time(b.timestamp), b.finalized ? null : el("span", { class: "note" }, "not final"), el("span", {}, `${count(b.tx_count)} ${b.tx_count === 1 ? "tx" : "txs"}`)),
    el("div", { class: "gas", role: "img", "aria-label": `Gas used: ${gas}`, title: `Gas used: ${gas}` }, el("i", { style: `width:${gas}` })));
};

const views = {
  async overview() {
    // Whole-network history: a bar a day reads better than 168 hourly ones.
    const [iv, pts] = range === "7d" ? ["1d", 7] : RANGES[range], per = iv === "1h" ? "per hour" : "per day";
    const [s, qh, nh, pools, swaps, blocks] = await Promise.all([api("/stats"), api(`/qwap/history?interval=${iv}&points=${pts}`), api(`/stats/history?interval=${iv}&points=${pts}`), api("/qwap/pools?active=true&limit=100"), api("/qwap/swaps?limit=10"), api("/blocks?limit=6")]);
    const volume = qh.items.reduce((n, x) => n + Number(x.volume_usd ?? 0), 0), title = `QWAP volume ${per}, ${LAST[range]}`;
    return [hero("QMS Testnet at a glance", "QWAP trading, tokens and network activity, indexed from the chain.", [figure(`QWAP volume, ${range}`, usd(volume)), figure("QWAP TVL", usd(s.qwap.tvl_usd))],
        el("div", { class: "caption" }, title, filters()), plot(title, qh.items, "volume_usd", usd, "cells")),
      stats(tile("Transactions, 24h", count(s.last_24h.transactions)), tile("QWAP swaps, 24h", count(s.qwap.swaps_24h)), tile("Block time, 24h", s.last_24h.average_block_seconds ? s.last_24h.average_block_seconds.toFixed(1) + " s" : "–"), tile("Tokens", count(s.tokens)), tile("Active QWAP pools", count(pools.total))),
      qh.items.length ? asTable("Show volume as table", qh.items, "volume_usd", usd) : null,
      el("div", { class: "split" },
        el("section", { class: "card" }, el("div", { class: "head" }, el("h2", {}, "Top pools"), el("a", { href: "#/pools" }, `See all ${count(pools.total)} active pools`)), poolTable(pools.items.slice(0, 6))),
        card("Latest blocks", blocks.items.length ? el("ul", { class: "list" }, blocks.items.map(blockRow)) : el("p", { class: "empty" }, "No blocks yet."))),
      card("Latest swaps", swapTable(swaps.items, pools.items)),
      chart(`Transactions ${per}`, nh.items, "transactions", num, "bars")];
  },
  async pools() {
    const [first, s] = await Promise.all([api("/qwap/pools?active=true&limit=100"), api("/stats")]), hidden = s.qwap.pools - first.total;
    const rest = await Promise.all(Array.from({ length: Math.ceil(first.total / 100) - 1 }, (_, i) => api(`/qwap/pools?active=true&limit=100&offset=${(i + 1) * 100}`)));
    return [hero("QWAP pools", [`${count(first.total)} pools with liquidity or trades. ${count(hidden)} empty ones are hidden until liquidity arrives. Factory `, ext("address", first.factory)]), card("By TVL", poolTable([first, ...rest].flatMap((r) => r.items)))];
  },
  async pool(a) {
    const [iv, pts] = RANGES[range];
    const [p, c, swaps, liq] = await Promise.all([api("/qwap/pools/" + a), api(`/qwap/pools/${a}/candles?interval=${iv}&limit=${pts}`), api("/qwap/swaps?limit=15&pool=" + a), api(`/qwap/pools/${a}/liquidity?limit=10`)]);
    const closes = c.items.map((x) => x.close).filter((x) => x != null), lo = Math.min(...closes), hi = Math.max(...closes);
    const title = `Price of 1 ${sym(p.token0)} in ${sym(p.token1)}, ${LAST[range]}`;
    // The big chart has no price axis, so say how far the price really moved.
    const moved = closes.length ? `${title}: ${num(lo)} to ${num(hi)}${lo > 0 ? ` (${hi / lo - 1 < 0.0001 ? "under 0.01" : ((hi / lo - 1) * 100).toFixed(2)}% apart)` : ""}` : title;
    return [hero(pair(p), ["Pool ", ext("address", p.address), " · ", el("a", { href: "#/token/" + p.token0.address }, sym(p.token0)), " · ", el("a", { href: "#/token/" + p.token1.address }, sym(p.token1))],
        [figure(`Price of 1 ${sym(p.token0)}`, p.price == null ? "–" : `${num(p.price)} ${sym(p.token1)}`), figure("24h change", pct(p.price_change_24h))],
        el("div", { class: "caption" }, moved, filters()), plot(title, c.items, "close", num, "steps")),
      stats(tile("TVL", usd(p.tvl_usd)), tile("Volume, 24h", usd(p.volume_24h_usd)), tile("Swaps, 24h", count(p.swaps_24h)), tile(`${sym(p.token0)} reserve`, amount(p.token0.reserve, p.token0.decimals)), tile(`${sym(p.token1)} reserve`, amount(p.token1.reserve, p.token1.decimals))),
      c.items.length ? asTable("Show price as table", c.items, "close", num) : null,
      el("div", { class: "grid" }, chart("Volume", c.items, "volume_usd", usd, "bars"), chart("TVL", c.items, "tvl_usd", usd, "line")),
      card("Latest swaps", swapTable(swaps.items, [p])),
      card("Liquidity changes", table([["Time", (x) => time(x.timestamp)], ["Action", (x) => (x.kind === "mint" ? "Added" : "Removed")], [sym(p.token0), (x) => amount(x.amount0, p.token0.decimals), true], [sym(p.token1), (x) => amount(x.amount1, p.token1.decimals), true], ["Value", (x) => usd(x.value_usd), true], ["Provider", (x) => ext("address", x.provider)], ["Transaction", (x) => ext("tx", x.tx)]], liq.items))];
  },
  async tokens(search = "") {
    const s = decodeURIComponent(search), r = await api("/tokens?limit=100" + (s ? "&search=" + encodeURIComponent(s) : ""));
    const input = el("input", { type: "search", name: "q", value: s, placeholder: "Name, symbol or address", "aria-label": "Search tokens", maxlength: 60 });
    return [hero("Tokens", "Anyone can create a token with any name. Check the address before you rely on one.", [
      el("form", { class: "filters", role: "search", onsubmit: (e) => { e.preventDefault(); location.hash = "#/tokens/" + encodeURIComponent(input.value.trim()); } }, input, el("button", {}, "Search"))]),
      card("By holders", table([["Token", (t) => el("a", { href: "#/token/" + t.address }, t.symbol || t.name || short(t.address))], ["Name", (t) => t.name], ["Address", (t) => ext("token", t.address)], ["Type", (t) => t.standard.toUpperCase().replace("ERC", "ERC-")], ["Holders", (t) => count(t.holders), true], ["Transfers", (t) => count(t.transfers), true], ["Price", (t) => usd(t.price_usd), true]], r.items, "No token matches that search."))];
  },
  async token(a) {
    const [t, h, x, pools] = await Promise.all([api("/tokens/" + a), api(`/tokens/${a}/holders?limit=20`), api(`/tokens/${a}/transfers?limit=15`), api("/qwap/pools?active=true&limit=20&token=" + a)]);
    const share = (b) => (t.total_supply && t.total_supply !== "0" ? ((Number(b) / Number(t.total_supply)) * 100).toFixed(2) + "%" : "–"), dec = t.decimals ?? 0;
    return [hero(t.name || t.symbol || short(t.address), [`${t.symbol ?? ""} · ${t.standard.toUpperCase().replace("ERC", "ERC-")} · `, ext("token", t.address, t.address)], [figure("Price", usd(t.price?.price_usd)), figure("Holders", count(t.holders))]),
      stats(tile("Transfers", count(t.transfers)), tile("Total supply", amount(t.total_supply, dec))),
      pools.total ? card("QWAP pools", poolTable(pools.items)) : null,
      card("Largest holders", table([["Address", (r) => ext("address", r.address, r.address)], ["Balance", (r) => amount(r.balance, dec), true], ["Share", (r) => share(r.balance), true]], h.items, "No holders yet.")),
      card("Latest transfers", table([["Time", (r) => time(r.timestamp)], ["From", (r) => ext("address", r.from)], ["To", (r) => ext("address", r.to)], ["Amount", (r) => amount(r.value, dec), true], ["Transaction", (r) => ext("tx", r.tx)]], x.items))];
  },
};

views.usage = async () => {
  const u = await api("/usage"), m = u.last_30d;
  return [hero("Who uses Quboard", u.since ? `Last 30 days. Counting since ${new Date(u.since).toLocaleDateString("en", { dateStyle: "medium", timeZone: "UTC" })}.` : "Counting has just started.", [figure("Active users, 30d", count(m.active_users))]),
    stats(tile("Dashboard visitors, 30d", count(m.dashboard_visitors)), tile("API clients, 30d", count(m.api_clients)), tile("API requests, 30d", count(m.api_requests))),
    el("div", { class: "grid" }, chart("Active users per day (UTC)", u.days, "active_users", num, "bars"), chart("API requests per day (UTC)", u.days, "api_requests", num, "bars")),
    card("How this is counted", el("p", {}, "One user is one network address that loaded data successfully, on the dashboard or through the API. Someone who does both counts once in active users. People sharing a connection count as one, and someone who changes networks can count twice."),
      el("p", {}, "Known bots and this server's own checks are left out. There are no cookies, and no addresses are stored: only a statistical sketch that gives the number of visitors, within about 2%. The same figures are at ", el("a", { href: "/v1/usage" }, "/v1/usage"), "."))];
};

let run = 0, shown = "";
async function render() {
  const id = ++run, [name = "overview", arg] = location.hash.replace(/^#\//, "").split("/").filter(Boolean);
  const view = Object.hasOwn(views, name) ? name : "overview", at = location.hash;
  document.querySelectorAll("[data-nav]").forEach((a) => (a.dataset.nav === view || a.dataset.nav === view + "s" ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  main.classList.add("loading");
  const old = plots; plots = [];
  let kids;
  try { kids = await views[view](arg); } catch (e) { kids = [hero("Couldn't load this page", e.message), el("button", { type: "button", onclick: render }, "Try again")]; }
  if (id !== run) { if (!plots.length) plots = old; return; }
  main.replaceChildren(kids[0], el("div", { class: "wrap body" }, kids.slice(1))); main.classList.remove("loading");
  if (at !== shown) { shown = at; scrollTo(0, 0); }
  draw();
}
async function sync() {
  const s = document.getElementById("sync");
  try {
    const { status: x } = await api("/stats"), stale = Date.now() - Date.parse(x.checked_at) > 180e3;
    const [state, text] = stale ? ["bad", `Indexer stopped at block ${count(x.indexed)}`] : x.synced ? ["", `Synced, block ${count(x.indexed)}`] : ["warn", `Catching up, block ${count(x.indexed)} of ${count(x.head)}`];
    s.className = state;
    s.replaceChildren(el("span", { class: "dot" }), text);
  } catch { s.className = "bad"; s.textContent = "API unreachable"; }
}
addEventListener("hashchange", render);
let timer; addEventListener("resize", () => { clearTimeout(timer); timer = setTimeout(draw, 150); });
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", draw);
document.fonts.ready.then(draw);
render(); sync(); setInterval(sync, 15000);
