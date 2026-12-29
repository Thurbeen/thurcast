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
    for (const bar of document.querySelectorAll<HTMLMetaElement>("meta[name=theme-color]")) {
      const ofTheSystem = `(prefers-color-scheme: ${bar.dataset.of})`;
      bar.media = chosen ? (bar.dataset.of === chosen ? "all" : "not all") : ofTheSystem;
    }
  };

  document.addEventListener("scheme-chosen", drawScheme);
  drawScheme();
}
