/** @param {NS} ns
 *  Intelligence farmer using manual hacking. BEST EFFORT: not tested in the game.
 *
 *  Usage:  run int-farm.js [--target <server>] [--until <int level>]
 *   --target  server to hack (default: the highest-level rooted server you can hack)
 *   --until   stop once Intelligence reaches this level
 *
 *  Requirements:
 *   - Intelligence only exists if you own Source-File 5 (or are in BitNode 5).
 *     Without it, no Intelligence experience is gained at all.
 *   - ns.singularity.* needs Source-File 4 (or BitNode 4). Each SF4 level cuts its RAM cost
 *     (level 1 is very expensive, level 3 is cheap), so you may need a big home server.
 *   - You need at least one server with root access that you can hack.
 *
 *  Every hack it logs how much Intelligence exp you gained, so you can see whether it is
 *  working and how fast. That number is the real test of whether this method is worth it.
 */
export async function main(ns) {
  ns.disableLog("ALL");
  const f = ns.flags([["target", ""], ["until", 0]]);

  const reset = ns.getResetInfo();
  const hasSF = (n) => reset.currentNode === n || (reset.ownedSF.get(n) || 0) > 0;
  if (!hasSF(5)) {
    ns.tprint("int-farm.js: you don't have Source-File 5 (and aren't in BitNode 5), so Intelligence is locked and nothing you do will train it. Destroy BitNode-5 first.");
    return;
  }
  if (!hasSF(4)) {
    ns.tprint("int-farm.js: manual hacking from a script needs the Singularity API (Source-File 4 or BitNode 4). You don't have it.");
    return;
  }

  // map the network once: prev[server] = the server you reach it from
  const prev = { home: null };
  const queue = ["home"];
  while (queue.length) {
    const h = queue.shift();
    for (const n of ns.scan(h)) if (!(n in prev)) { prev[n] = h; queue.push(n); }
  }
  const pathTo = (t) => {
    const p = [];
    for (let h = t; h !== null; h = prev[h]) p.unshift(h);
    return p;
  };
  const pick = () => {
    const lvl = ns.getPlayer().skills.hacking;
    let best = null;
    for (const h of Object.keys(prev)) {
      if (h === "home") continue;
      const s = ns.getServer(h);
      if (!s.hasAdminRights || s.purchasedByPlayer || s.requiredHackingSkill > lvl) continue;
      if (!best || s.requiredHackingSkill > best.req) best = { h, req: s.requiredHackingSkill };
    }
    return best && best.h;
  };

  let current = null;
  let count = 0;
  let lastExp = ns.getPlayer().exp.intelligence;
  ns.print(`start: Intelligence level ${ns.getPlayer().skills.intelligence}, exp ${lastExp}`);

  while (true) {
    const target = f.target || pick();
    if (!target || !(target in prev)) {
      ns.print("no rooted, hackable server found; retrying in 10s");
      await ns.sleep(10000);
      continue;
    }
    if (target !== current) {
      ns.singularity.connect("home");
      for (const hop of pathTo(target).slice(1)) {
        if (!ns.singularity.connect(hop)) { ns.print(`couldn't connect to ${hop}`); break; }
      }
      current = target;
      ns.print(`now hacking ${target}`);
    }

    await ns.singularity.manualHack();
    count++;
    const p = ns.getPlayer();
    const gained = p.exp.intelligence - lastExp;
    lastExp = p.exp.intelligence;
    ns.print(`hack #${count} on ${target}: Intelligence level ${p.skills.intelligence}, exp +${gained.toFixed(4)}`);

    if (f.until && p.skills.intelligence >= Number(f.until)) {
      ns.tprint(`int-farm.js: reached Intelligence ${p.skills.intelligence}. Stopping.`);
      return;
    }
    if (count % 20 === 0 && !f.target) current = null; // re-pick: your hacking level has grown
  }
}