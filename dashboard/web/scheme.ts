{
  const SCHEMES = ["dark", "light"];

  const keptScheme = () => {
    const kept = /(?:^|; )scheme=(\w+)/.exec(document.cookie)?.[1] ?? "";
    return SCHEMES.includes(kept) ? kept : undefined;
  };

  const drawScheme = () => {
    const chosen = keptScheme();
    if (chosen) document.documentElement.dataset.scheme = chosen;
    else delete document.documentElement.dataset.scheme;
    for (const part of document.querySelectorAll<HTMLMetaElement | HTMLSourceElement>("[data-of]")) {
      const ofTheSystem = `(prefers-color-scheme: ${part.dataset.of})`;
      part.media = chosen ? (part.dataset.of === chosen ? "all" : "not all") : ofTheSystem;
    }
  };

  document.addEventListener("scheme-chosen", drawScheme);
  document.addEventListener("DOMContentLoaded", drawScheme);
  window.addEventListener("focus", drawScheme);
  drawScheme();
}
