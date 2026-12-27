// Enable only after AdSense site review, H5 Games approval and consent setup.
export const betweenDeliveries = createBreaks("", "off");

export function createBreaks(publisher, mode, host = globalThis) {
  if (!/^ca-pub-\d{16}$/.test(publisher) || !["test", "live"].includes(mode)) {
    return async () => {};
  }

  let ready = false;
  const script = host.document.createElement("script");
  script.async = true;
  script.crossOrigin = "anonymous";
  if (mode === "test") script.dataset.adbreakTest = "on";
  script.src = "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=" + publisher;
  const placements = host.adsbygoogle = host.adsbygoogle || [];
  placements.push({ sound: "off", preloadAdBreaks: "auto", onReady: () => { ready = true; } });
  host.document.head.append(script);

  // The results screen already has the game paused. adBreakDone also covers
  // skipped, frequency-capped and unfilled placements.
  return function next() {
    if (!ready) return Promise.resolve();
    return new Promise(resolve => {
      try {
        host.adsbygoogle.push({
          type: "next",
          name: "helsinki-delivery-complete",
          adBreakDone: () => resolve(),
        });
      } catch {
        ready = false;
        resolve();
      }
    });
  };
}
