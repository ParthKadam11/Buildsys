export const UMAMI_SCRIPT_URL = "https://analytics.buildsys.xyz/script.js";
export const UMAMI_WEBSITE_ID = "906f1ade-5b40-4694-a5c2-7c8ef7fe2a30";
/** Only production counts; beta and localhost load the script but send nothing. */
export const UMAMI_DOMAINS = "buildsys.xyz";

type EventData = Record<string, string | number | boolean>;

declare global {
  interface Window {
    umami?: { track: (name: string, data?: EventData) => void };
  }
}

/**
 * Anonymous product event. Event data must never carry design content,
 * names, or file names: only registry types, lesson ids, and counts.
 */
export function track(name: string, data?: EventData): void {
  if (typeof window === "undefined") return;
  try {
    window.umami?.track(name, data);
  } catch {
    /* Blocked or not loaded yet; analytics never breaks the app. */
  }
}
