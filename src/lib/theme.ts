export type ThemeMode = "dark" | "light";

/** Must match the literal read by the beforeInteractive script in app/layout.tsx. */
export const THEME_STORAGE_KEY = "archflow.theme.v1";

export function readDocumentTheme(): ThemeMode {
  return document.documentElement.dataset.theme === "light" ? "light" : "dark";
}

/* useSyncExternalStore wiring: the theme lives on <html data-theme>, set
   pre-paint by app/layout.tsx and flipped by applyTheme below. */
export function subscribeTheme(onStoreChange: () => void) {
  const observer = new MutationObserver(onStoreChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => observer.disconnect();
}

export function getThemeSnapshot(): ThemeMode {
  return readDocumentTheme();
}

export function getServerThemeSnapshot(): ThemeMode {
  return "dark";
}

export function applyTheme(mode: ThemeMode) {
  document.documentElement.dataset.theme = mode;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, mode);
  } catch {
    /* storage unavailable: theme still applies for this session */
  }
}
