(() => {
  const versionedMark = "/brand/relnets-mark.png?v=20260907-b";
  let queued = false;

  function apply() {
    queued = false;
    document.querySelectorAll(".brand-mark img, .placeholder-symbol img").forEach((img) => {
      if (img.getAttribute("src") !== versionedMark) img.setAttribute("src", versionedMark);
      if (img.getAttribute("alt") !== "RelNets") img.setAttribute("alt", "RelNets");
    });
  }

  function schedule() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(apply);
  }

  new MutationObserver((records) => {
    if (records.some((record) => record.addedNodes.length) schedule();
  }).observe(document.documentElement, { childList: true, subtree: true });

  document.addEventListener("DOMContentLoaded", schedule, { once: true });
  schedule();
})();
