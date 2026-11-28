/** @param {NS} ns
 *  Casino blackjack bot. BEST EFFORT: written from memory of the game's UI and not tested
 *  against the live game, so expect to tune the selectors (use --debug and send me the log).
 *
 *  Usage:  run casino.js [--bet 100000000] [--target 1e10] [--scum] [--debug] [--delay 150]
 *   --bet     bet per hand (default 100m, the casino's max bet as far as I know)
 *   --target  stop once this much profit has been made this session
 *   --scum    SAVE-SCUM MODE (see warnings below)
 *   --debug   log what the script sees to the script log (tail casino.js)
 *   --delay   ms between checks of the table (default 40; lower = faster)
 *   --settle  ms with no Hit/Stay showing before a hand counts as over (default 400;
 *             raise it if hands get scored before the dealer has finished)
 *
 *  Press "p" (with the game focused, not a text box) to stop after the current hand.
 *
 *  Be on the Blackjack table in the Iker Molina Casino (Aevum) before starting.
 *
 *  Without --scum this is just basic-strategy blackjack: it plays correctly but the house
 *  has an edge, so it loses money over time. Try it with a small bet (--bet 1000) first to
 *  check that it reads the cards and buttons properly.
 *
 *  --scum: saves after every win, and reloads the page after every loss to roll the game
 *  back to the last save. It only works if the game does NOT autosave in between, so
 *  turn autosave off in Options first, and export a backup save before you start.
 *  After a reload the game restarts this script (it was running when the save was made);
 *  the script then tries to click its way back to the blackjack table.
 */
export async function main(ns) {
  ns.disableLog("ALL");
  const f = ns.flags([["bet", 1e8], ["target", 1e10], ["scum", false], ["debug", false], ["delay", 40], ["settle", 400]]);
  const doc = globalThis["document"];
  const loc = globalThis["location"];
  const log = (...a) => { if (f.debug) ns.print(...a); };
  const money = () => ns.getServerMoneyAvailable("home");
  const txt = (e) => (e.textContent || "").trim();
  // tiny local number formatter, so we don't depend on ns.formatNumber
  const fmt = (n) => {
    const a = Math.abs(n);
    return (a >= 1e12 ? (n / 1e12).toFixed(2) + "t" : a >= 1e9 ? (n / 1e9).toFixed(2) + "b"
      : a >= 1e6 ? (n / 1e6).toFixed(2) + "m" : a >= 1e3 ? (n / 1e3).toFixed(2) + "k" : n.toFixed(0));
  };

  // ---------- page helpers ----------
  const textItems = () => {
    const w = doc.createTreeWalker(doc.body, 4); // 4 = NodeFilter.SHOW_TEXT
    const items = [];
    for (let n; (n = w.nextNode()); ) {
      const s = (n.nodeValue || "").trim();
      if (s) items.push({ s, el: n.parentElement });
    }
    return items;
  };
  const buttons = () => [...doc.querySelectorAll("button, [role='button']")].filter((b) => !b.disabled);
  // a button's name: its visible text, else aria-label / title / icon name (icon-only buttons)
  const btnLabel = (b) => txt(b) || b.getAttribute("aria-label") || b.getAttribute("title")
    || (b.querySelector("svg") && b.querySelector("svg").getAttribute("data-testid")) || "";
  const findBtn = (re) => buttons().find((b) => re.test(btnLabel(b)));
  // The casino ignores clicks that aren't "trusted" (real mouse clicks), and el.click() from a
  // script isn't. So call the button's own React onClick handler directly with a trusted-looking
  // event. Falls back to a plain click if the handler can't be found.
  const realClick = (el) => {
    const key = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
    const props = key ? el[key] : null;
    if (props && typeof props.onClick === "function") {
      props.onClick({ isTrusted: true, type: "click", target: el, currentTarget: el,
        preventDefault() {}, stopPropagation() {}, persist() {} });
      return true;
    }
    el.click();
    return false;
  };
  const clickable = (e) => e.closest("button, a, li, [role='button']") || e;
  // click the nearest button/link around the first piece of text matching re
  // (matches raw text nodes, so buttons made of several pieces, like "Play blackjack (5 decks)", work)
  const clickText = (re) => {
    const it = textItems().find((i) => i.el && re.test(i.s));
    if (it) clickable(it.el).click();
    return !!it;
  };
  // compact debug dump focused on the casino area (everything after the casino heading)
  const dump = () => {
    const anchor = [...doc.querySelectorAll("h4")].find((h) => /casino/i.test(txt(h)));
    const after = (e) => !anchor || (e && !anchor.contains(e) && !!(anchor.compareDocumentPosition(e) & 4));
    ns.print("  casino texts: " + textItems().filter((i) => after(i.el)).slice(0, 100).map((i) => i.s).join(" | "));
    ns.print("  casino buttons:");
    for (const b of [...doc.querySelectorAll("button, [role='button']")].filter(after))
      ns.print("    " + (b.disabled ? "(disabled) " : "") + b.outerHTML.replace(/ class="[^"]*"/g, "").slice(0, 220));
  };
  const setInput = (el, v) => {
    const set = Object.getOwnPropertyDescriptor(globalThis["HTMLInputElement"].prototype, "value").set;
    set.call(el, String(v));
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };

  // ---------- cards and strategy ----------
  const cardsIn = (slice) =>
    [...slice.map((i) => i.s).join(" ").matchAll(/(10|[2-9]|[JQKA])\s*[♠♥♦♣]/g)].map((m) => m[1]);
  const readHands = () => {
    const items = textItems();
    const di = items.findIndex((i) => /^dealer/i.test(i.s));
    const pi = items.findIndex((i) => /^player/i.test(i.s));
    if (di < 0 || pi < 0) return { dealer: [], player: [] };
    return di < pi
      ? { dealer: cardsIn(items.slice(di + 1, pi)), player: cardsIn(items.slice(pi + 1)) }
      : { player: cardsIn(items.slice(pi + 1, di)), dealer: cardsIn(items.slice(di + 1)) };
  };
  const val = (r) => (r === "A" ? 11 : "JQK".includes(r) || r === "10" ? 10 : Number(r));
  const handValue = (cards) => {
    let total = cards.reduce((s, r) => s + val(r), 0);
    let aces = cards.filter((r) => r === "A").length;
    while (total > 21 && aces) { total -= 10; aces--; }
    return { total, soft: aces > 0 };
  };
  // basic strategy for hit/stand only (no split or double)
  const decide = (player, up) => {
    const { total, soft } = handValue(player);
    const u = val(up);
    if (soft) {
      if (total >= 19) return "stay";
      if (total === 18) return u <= 8 ? "stay" : "hit";
      return "hit";
    }
    if (total >= 17) return "stay";
    if (total >= 13) return u <= 6 ? "stay" : "hit";
    if (total === 12) return u >= 4 && u <= 6 ? "stay" : "hit";
    return "hit";
  };

  // ---------- save / reload / navigation ----------
  const saveBtn = () =>
    [...doc.querySelectorAll("[aria-label]")].find((e) => /save/i.test(e.getAttribute("aria-label")));
  const saveGame = async () => {
    const b = saveBtn();
    if (!b) return false;
    b.click();
    await ns.sleep(500);
    return true;
  };
  const onTable = () => !!findBtn(/^start$/i) || (!!findBtn(/^hit$/i) && !!findBtn(/^(stay|stand)$/i));
  const goToTable = async () => {
    for (let attempt = 0; attempt < 4 && !onTable(); attempt++) {
      log("navigating to the blackjack table, attempt", attempt + 1);
      // 1) the casino's own page: "Play blackjack"
      if (clickText(/blackjack/i)) { await ns.sleep(800); if (onTable()) return true; }
      // 2) city map -> casino
      clickText(/^City$/i);
      await ns.sleep(800);
      const casino = [...doc.querySelectorAll("[aria-label]")].find((e) => /iker molina/i.test(e.getAttribute("aria-label")))
        || (textItems().find((i) => i.el && /iker molina/i.test(i.s)) || {}).el;
      if (casino) { clickable(casino).click(); await ns.sleep(800); }
      if (clickText(/blackjack/i)) await ns.sleep(800);
    }
    return onTable();
  };

  // ---------- one hand ----------
  // "Total earnings this session: $1.34m" -> number (null if not found)
  const parseMoney = (str) => {
    const m = String(str).replace(/,/g, "").match(/(-)?\s*\$?\s*(-)?(\d+(?:\.\d+)?)\s*([kmbtq])?/i);
    if (!m) return null;
    const mult = { k: 1e3, m: 1e6, b: 1e9, t: 1e12, q: 1e15 }[(m[4] || "").toLowerCase()] || 1;
    return (m[1] || m[2] ? -1 : 1) * Number(m[3]) * mult;
  };
  const sessionEarnings = () => {
    const items = textItems();
    const k = items.findIndex((i) => /total earnings this session/i.test(i.s));
    return k < 0 || !items[k + 1] ? null : parseMoney(items[k + 1].s);
  };
  // the wager field is the input tied to the "Wager (Max: ...)" label
  const wagerInput = () => {
    const lab = [...doc.querySelectorAll("label")].find((l) => /wager/i.test(txt(l)));
    const viaLabel = lab && (lab.control || (lab.parentElement && lab.parentElement.querySelector("input")));
    return viaLabel || [...doc.querySelectorAll("input")].find((i) => i.offsetParent !== null);
  };
  const typeWager = async (input, v) => {
    input.focus();
    setInput(input, v);
    await ns.sleep(40);
    if (input.value !== String(v)) {
      // fallback: behave like real typing
      input.focus();
      input.select();
      doc.execCommand("insertText", false, String(v));
      await ns.sleep(60);
    }
    return input.value === String(v);
  };

  let hands = 0;
  const playHand = async (bet) => {
    hands++;
    const input = wagerInput();
    if (!input || !findBtn(/^start$/i)) { log("no wager box / Start button found"); if (f.debug) dump(); return "unknown"; }
    const ok = await typeWager(input, bet);
    if (f.debug && hands <= 2) log("wager box:", input.outerHTML.slice(0, 240), "| value now:", input.value, ok ? "(accepted)" : "(NOT accepted)");
    const start = findBtn(/^start$/i);   // look it up again: the page may have re-rendered
    if (!start) { log("Start button vanished after typing the wager"); return "unknown"; }
    if (f.debug && hands <= 2) log("Start button:", start.outerHTML.slice(0, 240));
    const m0 = money();
    const e0 = sessionEarnings();
    const direct = realClick(start);
    log("clicked Start via", direct ? "React onClick handler" : "plain click (no React handler found)");
    const t0 = Date.now();
    let dumped = false;
    let progressed = false;   // did the table ever leave the "Start" state?
    let idleSince = 0;        // since when has no Hit/Stay been showing?
    if (f.debug && hands <= 2) { await ns.sleep(700); log("screen 700ms after clicking Start:"); dump(); }
    while (Date.now() - t0 < 60000) {
      await ns.sleep(Number(f.delay));
      const hit = findBtn(/^hit$/i);
      const stay = findBtn(/^(stay|stand)$/i);
      const startNow = findBtn(/^start$/i);
      if (!startNow) progressed = true;
      if (hit && stay) {
        progressed = true;
        idleSince = 0;
        const { dealer, player } = readHands();
        if (!dealer.length || !player.length) {
          if (!dumped && f.debug) { dumped = true; log("could not read the cards, screen contains:"); dump(); }
          continue;
        }
        const act = decide(player, dealer[0]);
        log(`player ${player.join(",")} (${handValue(player).total}) vs dealer ${dealer[0]} -> ${act}`);
        realClick(act === "hit" ? hit : stay);
        await ns.sleep(60);
      } else {
        // No Hit/Stay while Start is showing: the hand is over once that has held for a moment.
        // Before we've seen any action, wait longer in case the cards are still being dealt.
        if (!idleSince) idleSince = Date.now();
        const grace = progressed ? Number(f.settle) : 1500;
        if (startNow && Date.now() - idleSince >= grace) break;
      }
    }
    await ns.sleep(150);
    if (f.debug && hands <= 2) { log("screen after the hand:"); dump(); }
    if (!progressed) { log("the table never left the Start state, so no hand was played"); return "unknown"; }
    // Prefer the game's own "Total earnings this session" figure (unaffected by other income);
    // fall back to the change in your money if it can't be read.
    const e1 = sessionEarnings();
    const d = e0 !== null && e1 !== null ? e1 - e0 : money() - m0;
    log(`result: change ${d} (session earnings ${e0} -> ${e1}, money change ${money() - m0})`);
    return d >= bet * 0.5 ? "win" : d <= -bet * 0.5 ? "loss" : "tie";
  };

  // ---------- main ----------
  // Press "p" to stop: the script finishes the hand in progress, then exits.
  // (Ignored while typing in text boxes or the code editor.)
  let stopRequested = false;
  const onKey = (e) => {
    if (e.key !== "p" && e.key !== "P") return;
    const t = e.target;
    const tag = ((t && t.tagName) || "").toLowerCase();
    if (tag === "textarea" || (tag === "input" && t.type !== "number") || (t && t.isContentEditable)) return;
    stopRequested = true;
    ns.print("p pressed: stopping after this hand");
  };
  doc.addEventListener("keydown", onKey);
  ns.atExit(() => doc.removeEventListener("keydown", onKey));

  if (f.scum) {
    if (!saveBtn()) {
      ns.tprint("casino.js: --scum needs the game's save button and I couldn't find it. Not starting.");
      return;
    }
    ns.tprint("casino.js: SAVE-SCUM mode. Make sure autosave is OFF and you have a backup export.");
  }
  if (!(await goToTable())) {
    ns.tprint("casino.js: couldn't reach the blackjack table. Open it manually (Aevum -> Iker Molina Casino -> blackjack) and rerun.");
    if (f.debug) dump();
    return;
  }
  const startMoney = money();
  if (f.scum) await saveGame();
  const stats = { win: 0, loss: 0, tie: 0 };
  let unknownStreak = 0;
  const betSize = () => Math.max(0, Math.min(Number(f.bet) || 1e8, Math.floor(money())));

  while (true) {
    if (stopRequested) {
      ns.tprint(`casino.js: stopped with "p". W${stats.win} L${stats.loss} T${stats.tie}.` +
        (f.scum ? " (Scum mode: save the game yourself now, since the last auto-save was made while this script was running.)" : ""));
      return;
    }
    if (money() - startMoney >= Number(f.target)) { ns.tprint(`casino.js: target reached (+${fmt(money() - startMoney)}). Stopping.`); return; }
    if (!onTable() && !(await goToTable())) {
      ns.tprint("casino.js: lost the blackjack table (kicked out of the casino, or the page changed). Stopping.");
      if (f.debug) dump();
      return;
    }
    const bet = betSize();
    if (bet < 1) { ns.tprint("casino.js: out of money."); return; }
    const res = await playHand(bet);
    if (res === "unknown") {
      if (++unknownStreak >= 3) {
        ns.tprint("casino.js: three hands in a row didn't start. Run with --debug and send me the log.");
        if (f.debug) dump();
        return;
      }
      await ns.sleep(1000);
      continue;
    }
    unknownStreak = 0;
    stats[res]++;
    ns.print(`${res} | W${stats.win} L${stats.loss} T${stats.tie} | money ${fmt(money())}`);

    if (f.scum) {
      if (res === "loss") {
        ns.print("loss -> reloading to the last save");
        loc.reload();
        await ns.sleep(60000);
      } else if (res === "win") {
        if (!(await saveGame())) { ns.tprint("casino.js: couldn't click save after a win. Stopping."); return; }
      }
    }
  }
}
