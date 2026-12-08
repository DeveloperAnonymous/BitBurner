/** @param {NS} ns
 *  Intelligence farmer: join every pending faction invite (7.5 int exp each), soft reset, repeat.
 *
 *  Usage:  run /int-farm.js --until <int level>
 *   The goal is saved to /int-farm-until.txt, because softReset restarts this script without args.
 *
 *  Each soft reset wipes money, servers and progress since the last install, so a manual start is
 *  refused past FRESH_RESET_MS after an install or soft reset, or with purchased augs not installed.
 *  Needs Source-File 4 (Singularity) and Source-File 5 (Intelligence).
 */
const SCRIPT = "/int-farm.js";
const GOAL_FILE = "/int-farm-until.txt";
const FRESH_RESET_MS = 5 * 60 * 1000;

/** @param {NS} ns */
export async function main(ns) {
  ns.disableLog("ALL");
  const startGoal = Number(ns.flags([["until", 0]]).until);
  if (startGoal > 0) {
    const startBlocker = findStartBlocker(ns);
    if (startBlocker) {
      stop(ns, startBlocker);

      return;
    }

    ns.write(GOAL_FILE, String(startGoal), "w");
  }

  const goal = Number(ns.read(GOAL_FILE));
  const intelligence = ns.getPlayer().skills.intelligence;
  if (!(goal > 0)) {
    stop(ns, `no goal. Start with: run ${SCRIPT} --until <int level>`);

    return;
  }

  if (intelligence >= goal) {
    stop(ns, `reached Intelligence ${intelligence} (goal ${goal}).`);

    return;
  }

  const invites = ns.singularity.checkFactionInvitations();
  if (invites.length === 0) {
    stop(ns, `no faction invites to join (Intelligence ${intelligence}).`);

    return;
  }

  joinAll(ns, invites);
  ns.singularity.softReset(SCRIPT);
}

/** @param {NS} ns */
function findStartBlocker(ns) {
  const reset = ns.getResetInfo();
  const hasSourceFile = (/** @type {number} */ n) => reset.currentNode === n || (reset.ownedSF.get(n) ?? 0) > 0;
  if (!hasSourceFile(5)) return "no Source-File 5: Intelligence is locked.";
  if (!hasSourceFile(4)) return "no Source-File 4: Singularity is locked.";

  const sinceReset = Date.now() - reset.lastAugReset;
  if (sinceReset > FRESH_RESET_MS) return "last reset is over 5 minutes old; install augs or soft reset first, or that progress is lost.";

  const queuedAugs = ns.singularity.getOwnedAugmentations(true).length - ns.singularity.getOwnedAugmentations(false).length;
  if (queuedAugs > 0) return `${queuedAugs} purchased augs not installed; a soft reset would lose them.`;

  return "";
}

/**
 * @param {NS} ns
 * @param {FactionName[]} factions
 */
function joinAll(ns, factions) {
  for (const faction of factions) {
    if (!ns.singularity.joinFaction(faction)) ns.tprint(`int-farm.js: could not join ${faction}`);
  }
}

/**
 * @param {NS} ns
 * @param {string} reason
 */
function stop(ns, reason) {
  ns.rm(GOAL_FILE);
  ns.tprint(`int-farm.js stopped: ${reason}`);
}
