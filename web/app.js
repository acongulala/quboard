const EXPLORER = "https://testnet.qmsscan.io";
const QWAP_APP = "https://testnet.qwap.xyz", FAUCET = "https://faucet.testnet.qms.finance";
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
const tiny = new Intl.NumberFormat("en", { maximumSignificantDigits: 3 }), cents = new Intl.NumberFormat("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const whole = new Intl.NumberFormat("en");
const num = (v) => (v == null ? "–" : Math.abs(v) >= 1e4 ? compact.format(v) : v !== 0 && Math.abs(v) < 1e-8 ? "<0.00000001" : v !== 0 && Math.abs(v) < 0.0001 ? tiny.format(v) : new Intl.NumberFormat("en", { maximumSignificantDigits: 5 }).format(v));
/** Prices keep their digits up to a million: 47,565 rather than 47.57K. */
const price = (v) => (v != null && v >= 1e4 && v < 1e6 ? whole.format(Math.round(v)) : num(v));
const usd = (v) => (v == null ? "–" : "$" + num(v));
/** For amounts of money; usd() keeps the extra digits a price needs. */
const money = (v) => (v == null ? "–" : v === 0 ? "$0" : v < 0.01 ? "<$0.01" : v < 1e4 ? "$" + cents.format(v) : "$" + compact.format(v));
const count = (v) => (v == null ? "–" : whole.format(v));
const sign = (v) => (Math.abs(v) < 0.00005 ? 0 : Math.sign(v)); // shows as 0.00%, so it is neither up nor down
const pct = (v) => (v == null ? "–" : ["−", "", "+"][sign(v) + 1] + Math.abs(v * 100).toFixed(2) + "%");
const change = (v) => el("span", { class: ["down", "", "up"][sign(v) + 1] }, pct(v));
const amount = (raw, dec) => (raw == null || dec == null ? "–" : num(Number(raw) / 10 ** dec));
const short = (a) => a.slice(0, 6) + "…" + a.slice(-4);
const ago = (t) => { const s = Math.max(0, (Date.now() - Date.parse(t)) / 1000); return s < 60 ? Math.floor(s) + "s ago" : s < 3600 ? Math.floor(s / 60) + "m ago" : s < 86400 ? Math.floor(s / 3600) + "h ago" : Math.floor(s / 86400) + "d ago"; };
const time = (t) => el("time", { datetime: t, title: new Date(t).toLocaleString() }, ago(t));
const ext = (kind, id, text) => el("a", { href: `${EXPLORER}/${kind}/${id}`, rel: "noopener", target: "_blank", title: id }, text ?? short(id));
const wallet = (a, text) => el("a", { href: "#/wallet/" + a, title: a }, text ?? short(a));
const copy = (text) => { const b = el("button", { type: "button", class: "copy", "aria-label": "Copy address", onclick: async () => {
  try { await navigator.clipboard.writeText(text); b.textContent = "Copied"; } catch { b.textContent = "Couldn't copy"; }
  setTimeout(() => (b.textContent = "Copy"), 1500); } }, "Copy"); return b; };
/** Marks the real USDC, WQMS and so on, and warns about tokens that borrow their symbol. */
const badge = (t) => t.label === "core" ? el("span", { class: "badge", title: "One of the five tokens QWAP launched with" }, "Core") : t.label === "lookalike" ? el("span", { class: "badge warn", title: "Uses the symbol of a core token, but it is a different contract" }, "Not the original") : null;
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
  if (!data.length) return el("p", { class: "empty" }, "Nothing happened in this period.");
  const holder = el("div", { class: "plot", role: "img", "aria-label": `${title}. Latest: ${fmt(data.at(-1)[key])}` });
  const xs = data.map((p) => Date.parse(p.time) / 1000), ys = data.map((p) => p[key]);
  const big = kind === "cells" || kind === "steps" || kind === "candles", bars = kind === "bars" || kind === "cells";
  plots.push(() => {
    const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
    const tip = el("div", { class: "tip", hidden: "" });
    const axis = { stroke: big ? "#fff" : css("--muted"), font: "13px 'Funnel Sans', system-ui", ticks: { show: false }, grid: { stroke: css("--line"), width: 1 } };
    const step = xs.length > 1 ? Math.min(...xs.slice(1).map((x, i) => x - xs[i])) : 3600;
    const height = holder.clientHeight;
    const u = new uPlot({
      width: holder.clientWidth, height, legend: { show: false }, ...(big ? { padding: [8, 0, 0, 0] } : {}),
      cursor: { y: false, drag: { x: false, y: false }, points: { size: bars ? 0 : 9 } },
      scales: { x: { range: (_, a, b) => (kind === "steps" ? [a, b + step] : kind === "candles" ? [a - step / 2, b + step / 2] : bars || a === b ? [a - step / 2, b + step / 2] : [a, b]) }, y: { range: (_, lo, hi) => { if (kind === "candles") { lo = Math.min(...data.map((p) => p.low)); hi = Math.max(...data.map((p) => p.high)); } if (bars) return [0, hi * (big ? 1 : 1.1) || 1]; const pad = (hi - lo) * 0.1 || Math.abs(hi) * 0.05 || 1; return [Math.max(0, lo - pad), hi + pad]; } } },
      axes: [{ ...axis, grid: { show: false }, ...(big ? { size: 40, gap: 12, ...ticks(xs, step) } : {}) }, { ...axis, show: !big, size: 64, values: (_, v) => v.map(fmt) }],
      series: [{}, big ? { paths: () => null, points: { show: false } } : bars
        ? { stroke: css("--series"), fill: css("--series"), width: 0, paths: uPlot.paths.bars({ size: [0.85, 24], gap: 2 }), points: { show: false } }
        : { stroke: css("--series"), width: 2, points: { show: xs.length < 2, size: 8, fill: css("--series") } }],
      hooks: { draw: big ? [(c) => (kind === "candles" ? drawCandles(c, xs, data, step, css) : (kind === "cells" ? drawCells : drawSteps)(c, xs, ys, step, css))] : [], setCursor: [(c) => {
        const i = c.cursor.idx; tip.hidden = i == null || c.cursor.left < 0; if (tip.hidden) return;
        tip.replaceChildren(el("b", {}, fmt(ys[i])), ...(kind === "candles" ? [el("span", {}, `Open ${fmt(data[i].open)}, high ${fmt(data[i].high)}, low ${fmt(data[i].low)}`), el("br")] : []), el("span", {}, new Date(xs[i] * 1000).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })));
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
/** White candles closed higher than they opened, dark ones lower. The newest is yellow. */
function drawCandles(u, xs, data, step, css) {
  const { ctx } = u, r = devicePixelRatio, y = (v) => u.valToPos(v, "y", true);
  const slot = u.valToPos(xs[0] + step, "x", true) - u.valToPos(xs[0], "x", true), w = Math.max(2 * r, Math.min(slot * 0.7, 28 * r));
  ctx.save(); ctx.lineWidth = Math.max(1, Math.min(2 * r, w / 3));
  data.forEach((p, i) => {
    const x = u.valToPos(xs[i], "x", true), color = i === xs.length - 1 ? css("--yellow") : "#fff", top = y(Math.max(p.open, p.close)), h = Math.max(y(Math.min(p.open, p.close)) - top, 2 * r);
    ctx.strokeStyle = color; ctx.fillStyle = p.close >= p.open ? color : css("--strip");
    ctx.beginPath(); ctx.moveTo(x, y(p.high)); ctx.lineTo(x, y(p.low)); ctx.stroke();
    ctx.fillRect(x - w / 2, top, w, h); ctx.strokeRect(x - w / 2, top, w, h);
  });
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
const HOURS = { "24h": 24, "7d": 168, "30d": 720 };
let range = "24h", priceStyle = "steps";
const filters = () => el("div", { class: "filters", role: "group", "aria-label": "Time range" }, Object.keys(RANGES).map((k) =>
  el("button", { type: "button", "aria-pressed": String(k === range), onclick: () => { range = k; render(); } }, k)));

const poolCols = [
  ["Pool", (p) => el("a", { href: "#/pool/" + p.address }, pair(p))],
  ["Price", (p) => (p.price == null ? "–" : `${price(p.price)} ${sym(p.token1)}`), true],
  ["24h change", (p) => change(p.price_change_24h), true], ["24h volume", (p) => money(p.volume_24h_usd), true], ["24h swaps", (p) => count(p.swaps_24h), true], ["TVL", (p) => money(p.tvl_usd), true],
];
const poolTable = (rows) => table(poolCols, rows, undefined, "pools");
const swapTable = (items, mine) => {
  const side = (s, want) => { if (!s.token0 || !s.token1) return "–"; const zeroIn = Number(s.amount0) > 0; const zero = want === "in" ? zeroIn : !zeroIn; const t = zero ? s.token0 : s.token1; return `${amount(Math.abs(Number(zero ? s.amount0 : s.amount1)), t.decimals)} ${sym(t)}`; };
  return table([["Time", (s) => time(s.timestamp)], ["Sold", (s) => side(s, "in"), true], ["Bought", (s) => side(s, "out"), true], ["Value", (s) => money(s.volume_usd), true], mine ? ["Pool", (s) => (s.token0 && s.token1 ? el("a", { href: "#/pool/" + s.pool }, pair(s)) : short(s.pool))] : ["Trader", (s) => wallet(s.trader)], ["Transaction", (s) => ext("tx", s.tx)]], items, "No swaps yet.");
};

const blockRow = (b) => {
  const gas = ((b.gas_used / b.gas_limit) * 100).toFixed(1) + "%";
  return el("li", {}, el("div", { class: "row" }, el("span", { class: b.finalized ? "cell full" : "cell" }), ext("block", b.number, count(b.number)), time(b.timestamp), b.finalized ? null : el("span", { class: "note" }, "not final"), el("span", {}, `${count(b.tx_count)} ${b.tx_count === 1 ? "tx" : "txs"}`)),
    el("div", { class: "gas", role: "img", "aria-label": `Gas used: ${gas}`, title: `Gas used: ${gas}` }, el("i", { style: `width:${gas}` })));
};

const facts = (...rows) => el("dl", { class: "facts" }, rows.map(([k, v]) => el("div", {}, el("dt", {}, k), el("dd", {}, v))));
const tradeSplit = (p) => {
  const { buys, sells } = p.last_24h, all = buys + sells, t = sym(p.token0), share = all ? (buys / all) * 100 : 0;
  return card(`Buys and sells of ${t}, 24h`, all ? [el("div", { class: "split-bar", role: "img", "aria-label": `${share.toFixed(0)}% buys, ${(100 - share).toFixed(0)}% sells` }, el("i", { style: `width:${share}%` })),
    el("div", { class: "split-key" }, el("span", {}, el("b", {}, count(buys)), ` buys, ${share.toFixed(1)}%`), el("span", {}, el("b", {}, count(sells)), ` sells, ${(100 - share).toFixed(1)}%`))] : el("p", { class: "empty" }, "No swaps in the last 24 hours."));
};
const decode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const views = {
  async overview() {
    // Whole-network history: a bar a day reads better than 168 hourly ones.
    const [iv, pts] = range === "7d" ? ["1d", 7] : RANGES[range], per = iv === "1h" ? "per hour" : "per day";
    const [s, qh, nh, pools, swaps, blocks] = await Promise.all([api("/stats"), api(`/qwap/history?interval=${iv}&points=${pts}`), api(`/stats/history?interval=${iv}&points=${pts}`), api("/qwap/pools?active=true&limit=100"), api("/qwap/swaps?limit=10"), api("/blocks?limit=6")]);
    const volume = qh.items.reduce((n, x) => n + Number(x.volume_usd ?? 0), 0), title = `QWAP volume ${per}, ${LAST[range]}`;
    return [hero("QMS Testnet at a glance", "QWAP trading, tokens and network activity, indexed from the chain.", [figure(`QWAP volume, ${range}`, money(volume)), figure("QWAP TVL", money(s.qwap.tvl_usd))],
        el("div", { class: "caption" }, title, filters()), plot(title, qh.items, "volume_usd", usd, "cells")),
      stats(tile("QWAP traders, 24h", count(s.qwap.traders_24h)), tile("QWAP swaps, 24h", count(s.qwap.swaps_24h)), tile("Transactions, 24h", count(s.last_24h.transactions)), tile("Block time, 24h", s.last_24h.average_block_seconds ? s.last_24h.average_block_seconds.toFixed(1) + " s" : "–"), tile("Tokens", count(s.tokens))),
      qh.items.length ? asTable("Show volume as table", qh.items, "volume_usd", usd) : null,
      el("div", { class: "split" },
        el("section", { class: "card" }, el("div", { class: "head" }, el("h2", {}, "Top pools"), el("a", { href: "#/pools" }, `See all ${count(pools.total)} active pools`)), poolTable(pools.items.slice(0, 6))),
        card("Latest blocks", blocks.items.length ? el("ul", { class: "list" }, blocks.items.map(blockRow)) : el("p", { class: "empty" }, "No blocks yet."))),
      card("Latest swaps", swapTable(swaps.items)),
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
    // Hours without trades have no candle, so the last 24 candles of a quiet pool can reach back for days.
    c.items = c.items.filter((x) => Date.parse(x.time) > Date.now() - HOURS[range] * 3600e3);
    const candles = priceStyle === "candles", closes = c.items.flatMap((x) => (candles ? [x.low, x.high] : [x.close])).filter((x) => x != null), lo = Math.min(...closes), hi = Math.max(...closes);
    const title = `Price of 1 ${sym(p.token0)} in ${sym(p.token1)}, ${LAST[range]}`;
    // The big chart has no price axis, so say how far the price really moved.
    const moved = closes.length ? `${title}: ${price(lo)} to ${price(hi)}${lo > 0 ? ` (${hi / lo - 1 < 0.0001 ? "under 0.01" : ((hi / lo - 1) * 100).toFixed(2)}% apart)` : ""}` : title;
    return [hero(pair(p), ["Pool ", ext("address", p.address), " ", copy(p.address), " · ", el("a", { href: "#/token/" + p.token0.address }, sym(p.token0)), " · ", el("a", { href: "#/token/" + p.token1.address }, sym(p.token1))],
        [figure(`Price of 1 ${sym(p.token0)}`, p.price == null ? "–" : `${price(p.price)} ${sym(p.token1)}`), figure("24h change", pct(p.price_change_24h))],
        el("div", { class: "caption" }, moved, el("div", { class: "controls" }, el("div", { class: "filters", role: "group", "aria-label": "Chart type" }, [["steps", "Line"], ["candles", "Candles"]].map(([k, text]) =>
          el("button", { type: "button", "aria-pressed": String(k === priceStyle), onclick: () => { priceStyle = k; render(); } }, text))), filters())), plot(title, c.items, "close", num, priceStyle)),
      stats(tile("TVL", money(p.tvl_usd)), tile("Volume, 24h", money(p.volume_24h_usd)), tile("Traders, 24h", count(p.last_24h.traders)), tile(`${sym(p.token0)} reserve`, amount(p.token0.reserve, p.token0.decimals)), tile(`${sym(p.token1)} reserve`, amount(p.token1.reserve, p.token1.decimals))),
      c.items.length ? asTable("Show price as table", c.items, "close", num) : null,
      el("div", { class: "grid" }, tradeSplit(p),
        card("Price and fees", facts(["Change, 1h", change(p.last_24h.price_change_1h)], ["Change, 6h", change(p.last_24h.price_change_6h)], ["Highest, 24h", p.last_24h.high == null ? "–" : `${price(p.last_24h.high)} ${sym(p.token1)}`], ["Lowest, 24h", p.last_24h.low == null ? "–" : `${price(p.last_24h.low)} ${sym(p.token1)}`],
          ["Fee income for providers, yearly rate", p.fee_apr == null ? "–" : (p.fee_apr * 100).toFixed(2) + "%"], ["Pool created", new Date(p.created_at).toLocaleDateString("en", { dateStyle: "medium" })]))),
      el("div", { class: "grid" }, chart("Volume", c.items, "volume_usd", usd, "bars"), chart("TVL", c.items, "tvl_usd", usd, "line")),
      card("Latest swaps", swapTable(swaps.items)),
      card("Liquidity changes", table([["Time", (x) => time(x.timestamp)], ["Action", (x) => (x.kind === "mint" ? "Added" : "Removed")], [sym(p.token0), (x) => amount(x.amount0, p.token0.decimals), true], [sym(p.token1), (x) => amount(x.amount1, p.token1.decimals), true], ["Value", (x) => money(x.value_usd), true], ["Provider", (x) => wallet(x.provider)], ["Transaction", (x) => ext("tx", x.tx)]], liq.items))];
  },
  async tokens(search = "") {
    const s = decode(search), r = await api("/tokens?limit=100" + (s ? "&search=" + encodeURIComponent(s) : ""));
    const input = el("input", { type: "search", name: "q", value: s, placeholder: "Name, symbol or address", "aria-label": "Search tokens", maxlength: 60 });
    return [hero("Tokens", "Anyone can create a token with any name. Check the address before you rely on one.", [
      el("form", { class: "filters", role: "search", onsubmit: (e) => { e.preventDefault(); location.hash = "#/tokens/" + encodeURIComponent(input.value.trim()); } }, input, el("button", {}, "Search"))]),
      card("By holders", table([["Token", (t) => [el("a", { href: "#/token/" + t.address }, t.symbol || t.name || short(t.address)), badge(t)].filter(Boolean)], ["Name", (t) => t.name], ["Address", (t) => ext("token", t.address)], ["Type", (t) => t.standard.toUpperCase().replace("ERC", "ERC-")], ["Holders", (t) => count(t.holders), true], ["Transfers", (t) => count(t.transfers), true], ["Price", (t) => (t.price_usd == null ? "–" : "$" + price(t.price_usd)), true]], r.items, "No token matches that search."))];
  },
  async token(a) {
    const [t, h, x, pools] = await Promise.all([api("/tokens/" + a), api(`/tokens/${a}/holders?limit=20`), api(`/tokens/${a}/transfers?limit=15`), api("/qwap/pools?active=true&limit=20&token=" + a)]);
    const share = (b) => (t.total_supply && t.total_supply !== "0" ? ((Number(b) / Number(t.total_supply)) * 100).toFixed(2) + "%" : "–"), dec = t.decimals ?? 0;
    return [hero(t.name || t.symbol || short(t.address), [`${t.symbol ?? ""} · ${t.standard.toUpperCase().replace("ERC", "ERC-")} · `, ext("token", t.address, t.address), " ", copy(t.address), badge(t)].filter(Boolean), [figure("Price", t.price ? "$" + price(t.price.price_usd) : "–"), figure("Holders", count(t.holders))]),
      stats(tile("Transfers", count(t.transfers)), tile("Total supply", amount(t.total_supply, dec))),
      t.label === "lookalike" ? el("p", { class: "notice" }, `This is not the original ${t.symbol}. It uses the same symbol, but it is a different contract that anyone could have made. `, el("a", { href: "#/tokens/" + encodeURIComponent(t.symbol) }, "Compare tokens with this symbol")) : null,
      pools.total ? card("QWAP pools", poolTable(pools.items)) : null,
      card("Largest holders", table([["Address", (r) => wallet(r.address, r.address)], ["Balance", (r) => amount(r.balance, dec), true], ["Share", (r) => share(r.balance), true]], h.items, "No holders yet.")),
      card("Latest transfers", table([["Time", (r) => time(r.timestamp)], ["From", (r) => wallet(r.from)], ["To", (r) => wallet(r.to)], ["Amount", (r) => amount(r.value, dec), true], ["Transaction", (r) => ext("tx", r.tx)]], x.items))];
  },
};

views.wallet = async (a) => {
  const input = el("input", { type: "search", value: a ?? "", placeholder: "0x wallet address", "aria-label": "Wallet address", maxlength: 60, spellcheck: "false" }), note = el("p", { class: "form-note", role: "status" });
  const form = [el("form", { class: "filters", role: "search", onsubmit: (e) => { e.preventDefault(); const v = input.value.trim(); if (!ADDRESS.test(v)) { note.textContent = "That isn't a wallet address. It should start with 0x and have 42 characters."; return; } location.hash = "#/wallet/" + v.toLowerCase(); } }, input, el("button", {}, "Check")), note];
  if (!a) return [hero("Check a wallet", "See what any address has done on QMS Testnet: transactions, active days, swaps, liquidity and tokens. You don't connect anything.", form),
    card("Where to find your address", el("p", {}, "Open your wallet app, choose QMS Testnet, and copy the address at the top. It starts with 0x. An address is public, so it is safe to paste here. Never enter a seed phrase or private key on any site."))];
  const [w, tokens, swaps, moves] = await Promise.all([api("/addresses/" + a), api(`/addresses/${a}/tokens`), api("/qwap/swaps?limit=15&trader=" + a), api(`/addresses/${a}/transfers?limit=15`)]);
  const x = w.qwap, me = w.address, held = tokens.items.filter((t) => t.standard === "erc20").sort((p, q) => (q.value_usd ?? -1) - (p.value_usd ?? -1));
  const worth = held.reduce((n, t) => n + (t.value_usd ?? 0), 0), quiet = !w.transactions && !tokens.items.length && !moves.items.length, over = x.complete ? "" : "over ";
  return [hero(quiet ? "Nothing here yet" : "Wallet", [ext("address", me, me), " ", copy(me)], [figure("Transactions sent", count(w.transactions)), figure("Active days", count(w.active_days))]),
    w.is_pool || w.is_token ? el("p", { class: "notice" }, "This address is a contract. ", el("a", { href: (w.is_pool ? "#/pool/" : "#/token/") + me }, w.is_pool ? "Open its pool page" : "Open its token page")) : null,
    quiet ? el("p", { class: "notice" }, "This address has no activity on QMS Testnet. Check that you copied all 42 characters, or ", el("a", { href: "#/about" }, "see how to get started"), ".") : null,
    stats(tile("QWAP swaps", count(x.swaps)), tile("Swap volume", over + money(x.volume_usd)), tile("Days with a swap", over + count(x.trading_days)), tile("Pools traded", count(x.pools)), tile("Liquidity added / removed", `${count(x.liquidity_added)} / ${count(x.liquidity_removed)}`)),
    el("div", { class: "grid" }, card("Activity", facts(["First transaction", w.first_active ? new Date(w.first_active).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" }) : "–"], ["Latest transaction", w.last_active ? time(w.last_active) : "–"], ["Tokens held with a price", money(worth)])),
      card("Tokens", table([["Token", (t) => el("a", { href: (t.pool ? "#/pool/" : "#/token/") + t.token }, t.pool ? `${t.pool} pool` : t.symbol || short(t.token))], ["Balance", (t) => amount(t.balance, t.decimals), true], ["Value", (t) => money(t.value_usd), true]], held.slice(0, 12), "No tokens. Native QMS is shown on the block explorer."), held.length > 12 ? el("p", { class: "note" }, `And ${count(held.length - 12)} more.`) : null)),
    card("Latest swaps", swapTable(swaps.items, true)),
    card("Latest token transfers", table([["Time", (r) => time(r.timestamp)], ["Direction", (r) => (r.from === me ? "Out" : "In")], ["Token", (r) => el("a", { href: "#/token/" + r.token }, r.symbol || short(r.token))], ["Amount", (r) => (r.decimals == null ? "–" : amount(r.value, r.decimals)), true], ["Other side", (r) => wallet(r.from === me ? r.to : r.from)], ["Transaction", (r) => ext("tx", r.tx)]], moves.items, "No transfers yet.")),
    el("p", { class: "note" }, "This page shows what is on the chain. It is not an official score, and it doesn't say whether a wallet qualifies for anything.")];
};
const goTo = { wallet: (x) => "#/wallet/" + x.id, pool: (x) => "#/pool/" + x.id, token: (x) => "#/token/" + x.id, tx: (x) => `${EXPLORER}/tx/${x.id}`, block: (x) => `${EXPLORER}/block/${x.id}` };
views.search = async (raw = "") => {
  const text = decode(raw), { items } = text.trim() ? await api("/search?q=" + encodeURIComponent(text.slice(0, 80))) : { items: [] };
  const only = items.length === 1 && items[0].kind !== "token" ? items[0] : null;
  if (only && ["wallet", "pool"].includes(only.kind)) { location.replace(goTo[only.kind](only)); return [hero("Searching", "")]; }
  return [hero("Search", items.length ? `Results for “${text}”` : `Nothing found for “${text}”`),
    items.length ? card(only ? "Found on the block explorer" : "Tokens", table([["Result", (x) => [el("a", { href: goTo[x.kind](x), ...(x.kind === "tx" || x.kind === "block" ? { target: "_blank", rel: "noopener" } : {}) }, x.kind === "tx" ? "Transaction " + short(x.id) : x.kind === "block" ? "Block " + count(Number(x.id)) : x.title), badge(x)].filter(Boolean)], ["Name", (x) => x.detail], ["Address", (x) => (x.kind === "token" ? short(x.id) : null)], ["Holders", (x) => (x.holders == null ? null : count(x.holders)), true]], items))
      : el("p", { class: "notice" }, "Try a wallet, token or pool address, a transaction hash, a block number, or a token name such as USDC.")];
};
views.about = async () => [hero("New to QMS Testnet?", "What this site shows, and how to try the network yourself. Everything here uses test tokens with no real value."),
  card("Try it in four steps", el("ol", { class: "steps" },
    el("li", {}, el("b", {}, "Add the network. "), "Follow the ", el("a", { href: "https://docs.qms.finance/onboarding/add-qms-network/", target: "_blank", rel: "noopener" }, "official guide"), " to add QMS Testnet to MetaMask, Rabby or OKX Wallet. The chain ID is 19480."),
    el("li", {}, el("b", {}, "Get test QMS. "), "Ask the ", el("a", { href: FAUCET, target: "_blank", rel: "noopener" }, "official faucet"), " for free test tokens."),
    el("li", {}, el("b", {}, "Make a swap. "), "Trade test tokens on ", el("a", { href: QWAP_APP, target: "_blank", rel: "noopener" }, "QWAP"), ", the exchange whose data you see here."),
    el("li", {}, el("b", {}, "Look yourself up. "), "Paste your address on the ", el("a", { href: "#/wallet" }, "wallet page"), ". Your swap shows up within a minute."))),
  card("Questions", ...[
    ["What do TVL and volume mean?", "TVL (total value locked) is what all tokens in a pool are worth. Volume is the value of everything traded in a period. A pool with high TVL lets you trade larger amounts without moving the price much."],
    ["Are the dollar figures real money?", "No. They are in testnet USDC, which has no real value."],
    ["Where does the data come from?", "Straight from the chain. Quboard runs its own QMS node, reads every block from the first one, and compares its records with the contracts."],
    ["Why does a token say “Not the original”?", "Anyone can create a token called USDC. The five tokens QWAP launched with are marked Core, and tokens that borrow their symbol are marked as copies. Always check the address."],
    ["Does Quboard need my wallet?", "No. There is nothing to connect or sign. If a site claiming to be Quboard asks for a seed phrase, close it."],
    ["Can I use this data in my own app?", "Yes. The API is free, needs no key, and is described on the API page."],
  ].map(([q, a]) => el("details", { class: "faq" }, el("summary", {}, q), el("p", {}, a))))];

views.usage = async () => {
  const u = await api("/usage"), m = u.last_30d;
  return [hero("Who uses Quboard", u.since ? `Last 30 days. Counting since ${new Date(u.since).toLocaleDateString("en", { dateStyle: "medium", timeZone: "UTC" })}.` : "Counting has just started.", [figure("Active users, 30d", count(m.active_users))]),
    stats(tile("Dashboard visitors, 30d", count(m.dashboard_visitors)), tile("API clients, 30d", count(m.api_clients)), tile("API requests, 30d", count(m.api_requests))),
    el("div", { class: "grid" }, chart("Active users per day (UTC)", u.days, "active_users", num, "bars"), chart("API requests per day (UTC)", u.days, "api_requests", num, "bars")),
    card("How this is counted", el("p", {}, "One user is one network address that loaded data successfully, on the dashboard or through the API. Someone who does both counts once in active users. People sharing a connection count as one, and someone who changes networks can count twice."),
      el("p", {}, "Known bots and this server's own checks are left out. There are no cookies, and no addresses are stored: only a statistical sketch that gives the number of visitors, within about 2%. The same figures are at ", el("a", { href: "/v1/usage" }, "/v1/usage"), "."))];
};

let run = 0, shown = "";
async function render(quiet) {
  const id = ++run, [name = "overview", arg] = location.hash.replace(/^#\//, "").split("/").filter(Boolean);
  const view = Object.hasOwn(views, name) ? name : "overview", at = location.hash;
  document.querySelectorAll("[data-nav]").forEach((a) => (a.dataset.nav === view || a.dataset.nav === view + "s" ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  if (quiet !== true) main.classList.add("loading");
  const old = plots; plots = [];
  let kids;
  // A cut-off or mistyped link: offer the search page instead of a technical error.
  if ((name === "pool" || name === "token" || (name === "wallet" && arg)) && !ADDRESS.test(arg ?? "")) { location.replace("#/search/" + (arg ?? "")); return; }
  try { kids = await views[view](arg); } catch (e) { if (quiet === true) { if (id === run) plots = old; return; } kids = [hero("Couldn't load this page", e.message), el("button", { type: "button", onclick: () => render() }, "Try again")]; }
  if (id !== run) { if (!plots.length) plots = old; return; }
  if (quiet === true && busy()) { plots = old; return; }
  main.replaceChildren(kids[0], el("div", { class: "wrap body" }, kids.slice(1).filter(Boolean))); main.classList.remove("loading");
  if (at !== shown) { shown = at; scrollTo(0, 0); }
  draw();
}
/** Don't swap the page out while someone is reading a chart, a table, a selection or typing. */
const busy = () => document.hidden || main.querySelector("details[open], .plot:hover, input:focus, button:focus-visible, a:focus-visible, .scroll:hover") || String(getSelection()) || location.hash !== shown;
setInterval(() => { if (/^(#\/?|#\/pools?(\/.*)?)?$/.test(location.hash) && !busy()) render(true); }, 20000);
document.getElementById("search").addEventListener("submit", (e) => { e.preventDefault(); const box = e.target.elements.q, v = box.value.trim(); if (v) { box.blur(); box.value = ""; location.hash = "#/search/" + encodeURIComponent(v); } });
async function sync() {
  const s = document.getElementById("sync");
  try {
    const { status: x } = await api("/stats"), stale = Date.now() - Date.parse(x.checked_at) > 180e3;
    const [state, text] = stale ? ["bad", `Indexer stopped at block ${count(x.indexed)}`] : x.synced ? ["", `Synced, block ${count(x.indexed)}`] : ["warn", `Catching up, block ${count(x.indexed)} of ${count(x.head)}`];
    s.className = state;
    s.replaceChildren(el("span", { class: "dot" }), text);
  } catch { s.className = "bad"; s.textContent = "API unreachable"; }
}
addEventListener("hashchange", () => render());
let timer; addEventListener("resize", () => { clearTimeout(timer); timer = setTimeout(draw, 150); });
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", draw);
document.fonts.ready.then(draw);
render(); sync(); setInterval(sync, 15000);
