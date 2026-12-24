import { readFileSync } from "node:fs";

const icon = readFileSync(new URL("../../web/favicon.ico", import.meta.url));

/** Gives the API reference the site's header, so there is always a way back. */
export const docsUi = {
  routePrefix: "/docs",
  // Deep links add a history entry for every section opened, which traps the browser's back button here.
  uiConfig: { deepLinking: false },
  theme: {
    title: "Quboard API",
    favicon: [{ filename: "favicon.ico", rel: "icon", sizes: "32x32", type: "image/x-icon", content: icon }],
    css: [{ filename: "quboard.css", content: `
@font-face { font-family:"Funnel Sans"; src:url(/fonts/funnel-sans.woff2) format("woff2"); font-weight:300 800; font-display:swap; }
body { margin:0; }
.swagger-ui .topbar { display:none; }
.site { background:#1f5eff; font:16px/1.5 "Funnel Sans",system-ui,sans-serif; }
.site div { max-width:1460px; margin:0 auto; padding:14px 20px; box-sizing:border-box; display:flex; flex-wrap:wrap; align-items:center; gap:8px 28px; }
.site img { display:block; height:34px; width:auto; }
.site a { color:#fff; text-decoration:none; padding:8px 0; } .site a:hover { text-decoration:underline; }
.site a:focus-visible { outline:3px solid #fff; outline-offset:2px; } .site a[aria-current] { box-shadow:inset 0 -3px #ffc933; }
@media (max-width:600px) { .site div { gap:4px 18px; } .site a:first-child { flex-basis:100%; } .site img { height:29px; } }` }],
    js: [{ filename: "quboard.js", content: `
const bar = document.createElement("header"); bar.className = "site";
bar.innerHTML = '<div><a href="/"><img src="/brand/logo-dark.svg" alt="Quboard home"></a><a href="/">Overview</a><a href="/#/pools">Pools</a><a href="/#/tokens">Tokens</a><a href="/#/wallet">Wallet</a><a href="/#/about">Guide</a><a href="/docs" aria-current="page">API</a></div>';
document.body.prepend(bar);` }],
  },
};
