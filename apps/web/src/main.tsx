import { Buffer } from "buffer";
(globalThis as any).Buffer ??= Buffer;
// UI selection. The new UI is the default. The retired G3 validation UI stays reachable with ?ui=classic (sticky in
// localStorage) and is switched back with ?ui=new. Each UI loads only its own stylesheet.
const q = new URLSearchParams(location.search).get("ui");
if (q === "classic") localStorage.setItem("conviction-ui", "classic");
if (q === "new") localStorage.removeItem("conviction-ui");
const classic = localStorage.getItem("conviction-ui") === "classic";
const { createRoot } = await import("react-dom/client");
await import("@solana/wallet-adapter-react-ui/styles.css");
let App: () => any;
if (classic) {
  App = (await import("./legacy/LegacyApp")).default;
  await import("./legacy/legacy.css");
} else {
  await Promise.all([
    import("@fontsource/dm-sans/400.css"), import("@fontsource/dm-sans/500.css"), import("@fontsource/dm-sans/600.css"), import("@fontsource/dm-sans/700.css"),
    import("@fontsource/space-grotesk/500.css"), import("@fontsource/space-grotesk/600.css"), import("@fontsource/space-grotesk/700.css"),
  ]);
  App = (await import("./app/App")).default;
  await import("./app/globals.css");
}
createRoot(document.getElementById("root")!).render(<App />);
