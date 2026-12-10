// Reads the live captions Google Meet draws (turn on CC in the call) and sends them to the
// background worker, which posts them to the local Apotheosis server. Nothing is stored unless
// Apotheosis is recording this meeting.
//
// Meet's class names are obfuscated and change often, so the captions area is found by its
// accessibility role and label instead. Set localStorage.apotheosisCaptionsDebug = "1" in the
// Meet tab to log what was found.
(() => {
  const TICK_MS = 700;
  const debug = () => localStorage.getItem("apotheosisCaptionsDebug") === "1";
  const session = Math.random().toString(36).slice(2, 8);
  let nextBlock = 0;
  const blockIds = new WeakMap();
  /** Per block: the sentences last seen and the index of the first one, to survive trimming. */
  const blockState = new Map();
  /** key -> text last sent, so only changes go out. */
  const sent = new Map();
  /** key -> epoch ms first seen. */
  const firstSeen = new Map();
  let loggedRegion = false;

  function findRegion() {
    const candidates = [...document.querySelectorAll('[role="region"][aria-label], [aria-live][aria-label]')];
    return candidates.find((el) => /caption/i.test(el.getAttribute("aria-label") ?? "")) ?? null;
  }

  /** "Name\ncaption text" blocks. A block with one line continues the previous speaker. */
  function readBlocks(region) {
    const blocks = [];
    let lastSpeaker = "";
    for (const el of region.children) {
      const lines = (el.innerText ?? "").split("\n").map((t) => t.trim()).filter(Boolean);
      if (lines.length === 0) continue;
      const hasName = lines.length >= 2;
      const speaker = hasName ? lines[0] : lastSpeaker;
      const text = (hasName ? lines.slice(1) : lines).join(" ");
      if (!speaker || !text) continue;
      lastSpeaker = speaker;
      if (!blockIds.has(el)) blockIds.set(el, `${session}-${nextBlock++}`);
      blocks.push({ id: blockIds.get(el), speaker, text });
    }
    return blocks;
  }

  function sentences(text) {
    return (text.match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g) ?? []).map((s) => s.trim()).filter(Boolean);
  }

  /**
   * Meet drops the oldest lines of a long block. When the first sentence now is one we saw
   * further down before, shift the base index so earlier keys keep their text.
   */
  function keyedSentences(block) {
    const now = sentences(block.text);
    const state = blockState.get(block.id) ?? { base: 0, prev: [] };
    if (now.length && state.prev.length && now[0] !== state.prev[0]) {
      const head = now[0].slice(0, 24);
      const k = state.prev.findIndex((s, i) => i > 0 && s.startsWith(head));
      if (k > 0) state.base += k;
    }
    state.prev = now;
    blockState.set(block.id, state);
    return now.map((text, i) => ({ key: `${block.id}:${state.base + i}`, text }));
  }

  function tick() {
    const region = findRegion();
    if (!region) return;
    if (debug() && !loggedRegion) {
      loggedRegion = true;
      console.log("[apotheosis] captions region", region, region.outerHTML.slice(0, 2000));
    }
    const out = [];
    for (const block of readBlocks(region)) {
      for (const { key, text } of keyedSentences(block)) {
        if (sent.get(key) === text) continue;
        if (!firstSeen.has(key)) firstSeen.set(key, Date.now());
        sent.set(key, text);
        out.push({ key, speaker: block.speaker, text, at: firstSeen.get(key), url: location.href });
      }
    }
    if (out.length === 0) return;
    chrome.runtime.sendMessage({ type: "captions", captions: out }, (reply) => {
      if (debug()) console.log("[apotheosis] sent", out.length, reply);
    });
  }

  setInterval(tick, TICK_MS);
})();
