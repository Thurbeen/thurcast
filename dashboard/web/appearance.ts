const YEAR_IN_SECONDS = 31_536_000;
const CHOICES = [
  { value: "system", label: "As the system", note: "light or dark, and changes with it" },
  { value: "dark", label: "Dark", note: "always" },
  { value: "light", label: "Light", note: "always" },
];

const chosenScheme = () => document.documentElement.dataset.scheme ?? "system";

export function chooseScheme(value: string) {
  const age = value === "system" ? 0 : YEAR_IN_SECONDS;
  // biome-ignore lint/suspicious/noDocumentCookie: cookieStore exists only over https, and the dashboard is also opened over http
  document.cookie = `scheme=${value}; path=/; max-age=${age}; samesite=strict`;
  document.dispatchEvent(new Event("scheme-chosen"));
}

export function appearanceBody(): string {
  const choices = CHOICES.map(
    ({ value, label, note }) =>
      `<label><input type="radio" name="scheme" id="scheme-${value}" value="${value}"${value === chosenScheme() ? " checked" : ""}><b>${label}</b> <span class="dim">${note}</span></label>`,
  ).join("");
  return `<section class="pf-page set-page" data-settings-page="appearance" aria-label="Appearance">
<div class="set-head"><h2>Appearance</h2></div>
<fieldset class="set-panel scheme-choice"><legend class="sr-only">Colours of the page</legend>${choices}</fieldset>
<p class="dim">Kept in this browser, for every project. The ground of a picture and of a model stays the same grey.</p></section>`;
}
