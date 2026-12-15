/** Registers the offline cache in production builds only, so development always sees fresh files. */
export function registerOffline() {
  if (import.meta.env.PROD && "serviceWorker" in navigator) {
    window.addEventListener("load", () => void navigator.serviceWorker.register("/sw.js"));
  }
}
