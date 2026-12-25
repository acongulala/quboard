// Christmas and New Year decorations. They switch themselves off after 7 January 2027 (Jakarta time).
// Loaded in <head> without defer, so the page is drawn with the right look from the start. The look itself is in festive.css.
(() => {
  const NEW_YEAR = Date.parse("2026-12-31T00:00:00+07:00"), END = Date.parse("2027-01-08T00:00:00+07:00");
  const root = document.documentElement;
  const update = () => {
    const now = Date.now();
    root.classList.toggle("festive", now < END);
    root.classList.toggle("christmas", now < NEW_YEAR);
    root.classList.toggle("newyear", now >= NEW_YEAR && now < END);
    // A page left open changes on time too.
    if (now < END) setTimeout(update, Math.min((now < NEW_YEAR ? NEW_YEAR : END) - now + 1000, 3600e3));
  };
  update();
  // app.js rebuilds the blue band on every refresh. Tying the snow to the page clock keeps it from jumping back to the start.
  document.addEventListener("animationstart", (e) => {
    if (e.animationName === "festive-fall") for (const a of e.target.getAnimations({ subtree: true })) if (a.animationName === "festive-fall") a.startTime = 0;
  });
})();
