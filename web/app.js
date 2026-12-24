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
const pct = (v) => (v == null ? "–" : (v > 0 ? "+" : "") + (v * 100).toFixed(2) + "%");
const amount = (raw, dec) => (raw == null || dec == null ? "–" : num(Number(raw) / 10 ** dec));
const short = (a) => a.slice(0, 6) + "…" + a.slice(-4);
const ago = (t) => { const s = Math.max(0, (Date.now() - Date.parse(t)) / 1000); return s < 60 ? Math.floor(s) + "s ago" : s < 3600 ? Math.floor(s / 60) + "m ago" : s < 86400 ? Math.floor(s / 3600) + "h ago" : Math.floor(s / 86400) + "d ago"; };
const time = (t) => el("time", { datetime: t, title: new Date(t).toLocaleString() }, ago(t));
const ext = (kind, id, text) => el("a", { href: `${EXPLORER}/${kind}/${id}`, rel: "noopener", target: "_blank", title: id }, text ?? short(id));
const sym = (t) => t.symbol || short(t.address);
const pair = (p) => `${sym(p.token0)} / ${sym(p.token1)}`;

const tile = (label, value) => el("div", { class: "tile" }, el("span", {}, label), el("b", {}, value));
const card = (title, ...kids) => el("section", { class: "card" }, el("h2", {}, title), ...kids);
const table = (cols, rows, empty = "Nothing here yet.") => rows.length
  ? el("div", { class: "scroll" }, el("table", {}, el("thead", {}, el("tr", {}, cols.map(([h, , r]) => el("th", { class: r ? "r" : "", scope: "col" }, h)))),
      el("tbody", {}, rows.map((x) => el("tr", {}, cols.map(([, f, r]) => el("td", { class: r ? "r" : "" }, f(x) ?? "–")))))))
  : el("p", { class: "empty" }, empty);

let plots = [];
/** One series per chart. kind: "line" | "bars". */
function chart(title, points, key, fmt, kind) {
  const holder = el("div", { class: "plot" }), data = points.filter((p) => p[key] != null);
  const box = card(title, data.length ? holder : el("p", { class: "empty" }, "No data in this range yet."));
  if (!data.length) return box;
  box.append(el("details", {}, el("summary", {}, "Show as table"), table([["Time", (p) => new Date(p.time).toLocaleString()], [title, (p) => fmt(p[key]), true]], [...data].reverse())));
  const xs = data.map((p) => Date.parse(p.time) / 1000), ys = data.map((p) => p[key]);
  plots.push(() => {
    const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
    const tip = el("div", { class: "tip", hidden: "" });
    const axis = { stroke: css("--muted"), font: "12px system-ui", ticks: { show: false }, grid: { stroke: css("--line"), width: 1 } };
    const step = xs.length > 1 ? Math.min(...xs.slice(1).map((x, i) => x - xs[i])) : 3600;
    const u = new uPlot({
      width: holder.clientWidth, height: 230, legend: { show: false },
      cursor: { y: false, drag: { x: false, y: false }, points: { size: kind === "bars" ? 0 : 9 } },
      scales: { x: { range: (_, a, b) => (kind === "bars" || a === b ? [a - step / 2, b + step / 2] : [a, b]) }, y: { range: (_, lo, hi) => { if (kind === "bars") return [0, hi * 1.1 || 1]; const pad = (hi - lo) * 0.1 || Math.abs(hi) * 0.05 || 1; return [Math.max(0, lo - pad), hi + pad]; } } },
      axes: [{ ...axis, grid: { show: false } }, { ...axis, size: 64, values: (_, v) => v.map(fmt) }],
      series: [{}, kind === "bars"
        ? { stroke: css("--series"), fill: css("--series"), width: 0, paths: uPlot.paths.bars({ size: [0.85, 24], radius: 0.15, gap: 2 }), points: { show: false } }
        : { stroke: css("--series"), width: 2, points: { show: xs.length < 2, size: 8, fill: css("--series") } }],
      hooks: { setCursor: [(c) => {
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
  return box;
}
let live = [];
function draw() { live.forEach((u) => u.destroy()); document.querySelectorAll(".tip").forEach((t) => t.remove()); live = plots.map((f) => f()); }

const RANGES = { "24h": ["1h", 24], "7d": ["1h", 168], "30d": ["1d", 30] };
let range = "7d";
const filters = () => el("div", { class: "filters", role: "group", "aria-label": "Time range" }, Object.keys(RANGES).map((k) =>
  el("button", { type: "button", "aria-pressed": String(k === range), onclick: () => { range = k; render(); } }, k)));

const poolCols = [
  ["Pool", (p) => el("a", { href: "#/pool/" + p.address }, pair(p))],
  ["Price", (p) => (p.price == null ? "–" : `${num(p.price)} ${sym(p.token1)}`), true],
  ["24h change", (p) => pct(p.price_change_24h), true], ["24h volume", (p) => usd(p.volume_24h_usd), true], ["24h swaps", (p) => count(p.swaps_24h), true], ["TVL", (p) => usd(p.tvl_usd), true],
];
const swapTable = (items, pools) => {
  const by = new Map(pools.map((p) => [p.address, p]));
  const side = (s, want) => { const p = by.get(s.pool); if (!p) return "–"; const zeroIn = Number(s.amount0) > 0; const zero = want === "in" ? zeroIn : !zeroIn; const t = zero ? p.token0 : p.token1; return `${amount(Math.abs(Number(zero ? s.amount0 : s.amount1)), t.decimals)} ${sym(t)}`; };
  return table([["Time", (s) => time(s.timestamp)], ["Sold", (s) => side(s, "in"), true], ["Bought", (s) => side(s, "out"), true], ["Value", (s) => usd(s.volume_usd), true], ["Trader", (s) => ext("address", s.trader)], ["Transaction", (s) => ext("tx", s.tx)]], items, "No swaps yet.");
};

const views = {
  async overview() {
    const [iv, pts] = RANGES[range];
    const [s, qh, nh, pools, swaps, blocks] = await Promise.all([api("/stats"), api(`/qwap/history?interval=${iv}&points=${pts}`), api(`/stats/history?interval=${iv}&points=${pts}`), api("/qwap/pools?active=true&limit=100"), api("/qwap/swaps?limit=10"), api("/blocks?limit=8")]);
    return [el("h1", {}, "QMS Testnet at a glance"), el("p", { class: "sub" }, "QWAP trading, tokens and network activity, indexed from the chain."),
      el("div", { class: "tiles" }, tile("QWAP TVL", usd(s.qwap.tvl_usd)), tile("QWAP volume, 24h", usd(s.qwap.volume_24h_usd)), tile("QWAP swaps, 24h", count(s.qwap.swaps_24h)), tile("Transactions, 24h", count(s.last_24h.transactions)),
        tile("Block time, 24h", s.last_24h.average_block_seconds ? s.last_24h.average_block_seconds.toFixed(1) + " s" : "–"), tile("Tokens", count(s.tokens))),
      filters(), el("div", { class: "grid" }, chart("QWAP volume", qh.items, "volume_usd", usd, "bars"), chart("Transactions", nh.items, "transactions", num, "bars")),
      card("Top pools", table(poolCols, pools.items.slice(0, 6)), el("p", {}, el("a", { href: "#/pools" }, `See all ${count(pools.total)} active pools`))),
      card("Latest swaps", swapTable(swaps.items, pools.items)),
      card("Latest blocks", table([["Block", (b) => ext("block", b.number, count(b.number))], ["Time", (b) => time(b.timestamp)], ["Status", (b) => (b.finalized ? "Finalized" : "Unfinalized")], ["Transactions", (b) => count(b.tx_count), true], ["Gas used", (b) => ((b.gas_used / b.gas_limit) * 100).toFixed(1) + "%", true]], blocks.items))];
  },
  async pools() {
    const [first, s] = await Promise.all([api("/qwap/pools?active=true&limit=100"), api("/stats")]), hidden = s.qwap.pools - first.total;
    const rest = await Promise.all(Array.from({ length: Math.ceil(first.total / 100) - 1 }, (_, i) => api(`/qwap/pools?active=true&limit=100&offset=${(i + 1) * 100}`)));
    return [el("h1", {}, "QWAP pools"), el("p", { class: "sub" }, `${count(first.total)} pools with liquidity or trades. ${count(hidden)} empty ones are hidden until liquidity arrives. Factory `, ext("address", first.factory)), card("By TVL", table(poolCols, [first, ...rest].flatMap((r) => r.items)))];
  },
  async pool(a) {
    const [iv, pts] = RANGES[range];
    const [p, c, swaps, liq] = await Promise.all([api("/qwap/pools/" + a), api(`/qwap/pools/${a}/candles?interval=${iv}&limit=${pts}`), api("/qwap/swaps?limit=15&pool=" + a), api(`/qwap/pools/${a}/liquidity?limit=10`)]);
    return [el("h1", {}, pair(p)), el("p", { class: "sub" }, "Pool ", ext("address", p.address), " · ", el("a", { href: "#/token/" + p.token0.address }, sym(p.token0)), " · ", el("a", { href: "#/token/" + p.token1.address }, sym(p.token1))),
      el("div", { class: "tiles" }, tile(`Price of 1 ${sym(p.token0)}`, p.price == null ? "–" : `${num(p.price)} ${sym(p.token1)}`), tile("Change, 24h", pct(p.price_change_24h)), tile("TVL", usd(p.tvl_usd)), tile("Volume, 24h", usd(p.volume_24h_usd)),
        tile(`${sym(p.token0)} reserve`, amount(p.token0.reserve, p.token0.decimals)), tile(`${sym(p.token1)} reserve`, amount(p.token1.reserve, p.token1.decimals))),
      filters(), chart(`Price (${sym(p.token1)} per ${sym(p.token0)})`, c.items, "close", num, "line"),
      el("div", { class: "grid" }, chart("Volume", c.items, "volume_usd", usd, "bars"), chart("TVL", c.items, "tvl_usd", usd, "line")),
      card("Latest swaps", swapTable(swaps.items, [p])),
      card("Liquidity changes", table([["Time", (x) => time(x.timestamp)], ["Action", (x) => (x.kind === "mint" ? "Added" : "Removed")], [sym(p.token0), (x) => amount(x.amount0, p.token0.decimals), true], [sym(p.token1), (x) => amount(x.amount1, p.token1.decimals), true], ["Value", (x) => usd(x.value_usd), true], ["Provider", (x) => ext("address", x.provider)], ["Transaction", (x) => ext("tx", x.tx)]], liq.items))];
  },
  async tokens(search = "") {
    const s = decodeURIComponent(search), r = await api("/tokens?limit=100" + (s ? "&search=" + encodeURIComponent(s) : ""));
    const input = el("input", { type: "search", name: "q", value: s, placeholder: "Name, symbol or address", "aria-label": "Search tokens", maxlength: 60 });
    return [el("h1", {}, "Tokens"), el("p", { class: "sub" }, "Anyone can create a token with any name. Check the address before you rely on one."),
      el("form", { class: "filters", onsubmit: (e) => { e.preventDefault(); location.hash = "#/tokens/" + encodeURIComponent(input.value.trim()); } }, input, el("button", {}, "Search")),
      card("By holders", table([["Token", (t) => el("a", { href: "#/token/" + t.address }, t.symbol || t.name || short(t.address))], ["Name", (t) => t.name], ["Address", (t) => ext("token", t.address)], ["Type", (t) => t.standard.toUpperCase().replace("ERC", "ERC-")], ["Holders", (t) => count(t.holders), true], ["Transfers", (t) => count(t.transfers), true], ["Price", (t) => usd(t.price_usd), true]], r.items, "No token matches that search."))];
  },
  async token(a) {
    const [t, h, x, pools] = await Promise.all([api("/tokens/" + a), api(`/tokens/${a}/holders?limit=20`), api(`/tokens/${a}/transfers?limit=15`), api("/qwap/pools?active=true&limit=20&token=" + a)]);
    const share = (b) => (t.total_supply && t.total_supply !== "0" ? ((Number(b) / Number(t.total_supply)) * 100).toFixed(2) + "%" : "–"), dec = t.decimals ?? 0;
    return [el("h1", {}, t.name || t.symbol || short(t.address)), el("p", { class: "sub" }, `${t.symbol ?? ""} · ${t.standard.toUpperCase().replace("ERC", "ERC-")} · `, ext("token", t.address, t.address)),
      el("div", { class: "tiles" }, tile("Price", usd(t.price?.price_usd)), tile("Holders", count(t.holders)), tile("Transfers", count(t.transfers)), tile("Total supply", amount(t.total_supply, dec))),
      pools.total ? card("QWAP pools", table(poolCols, pools.items)) : null,
      card("Largest holders", table([["Address", (r) => ext("address", r.address, r.address)], ["Balance", (r) => amount(r.balance, dec), true], ["Share", (r) => share(r.balance), true]], h.items, "No holders yet.")),
      card("Latest transfers", table([["Time", (r) => time(r.timestamp)], ["From", (r) => ext("address", r.from)], ["To", (r) => ext("address", r.to)], ["Amount", (r) => amount(r.value, dec), true], ["Transaction", (r) => ext("tx", r.tx)]], x.items))];
  },
};

views.usage = async () => {
  const u = await api("/usage"), m = u.last_30d;
  return [el("h1", {}, "Who uses Quboard"), el("p", { class: "sub" }, u.since ? `Last 30 days. Counting since ${new Date(u.since).toLocaleDateString("en", { dateStyle: "medium", timeZone: "UTC" })}.` : "Counting has just started."),
    el("div", { class: "tiles" }, tile("Active users, 30d", count(m.active_users)), tile("Dashboard visitors, 30d", count(m.dashboard_visitors)), tile("API clients, 30d", count(m.api_clients)), tile("API requests, 30d", count(m.api_requests))),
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
  try { kids = await views[view](arg); } catch (e) { kids = [el("h1", {}, "Couldn't load this page"), el("p", { class: "error" }, e.message), el("button", { type: "button", onclick: render }, "Try again")]; }
  if (id !== run) { if (!plots.length) plots = old; return; }
  main.replaceChildren(...kids.filter(Boolean)); main.classList.remove("loading");
  if (at !== shown) { shown = at; scrollTo(0, 0); }
  draw();
}
async function sync() {
  const s = document.getElementById("sync");
  try {
    const { status: x } = await api("/stats"), stale = Date.now() - Date.parse(x.checked_at) > 180e3;
    const [color, text] = stale ? ["--critical", `Indexer stopped at block ${count(x.indexed)}`] : x.synced ? ["--good", `Synced · block ${count(x.indexed)}`] : ["--warning", `Catching up · block ${count(x.indexed)} of ${count(x.head)}`];
    s.replaceChildren(el("span", { class: "dot", style: `background:var(${color})` }), text);
  } catch { s.textContent = "API unreachable"; }
}
addEventListener("hashchange", render);
let timer; addEventListener("resize", () => { clearTimeout(timer); timer = setTimeout(draw, 150); });
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", draw);
render(); sync(); setInterval(sync, 15000);
