import { loadNames } from "/bladeburner/names.js";

/**
 * One-shot planning helper started by bladeburner.js every so often, before the earning planner. Starts the next Black
 * Op if your rank allows it and the odds are good. Black ops must be done in order, so only the first one with a run
 * remaining is considered. Does nothing otherwise; bladeburner.js then runs the earning planner.
 * args: [daedalus (1/0), minChance, debug (1/0), runId]
 * @param {NS} ns
 */
export async function main(ns) {
    ns.disableLog("ALL");
    const [allowDaedalus, minChance, debug] = [Boolean(ns.args[0]), Number(ns.args[1]), Boolean(ns.args[2])];
    const names = loadNames(ns);
    if (!names) return;

    const bladeburner = ns.bladeburner;
    const type = names.types.blackOp;
    const next = names.blackOps.find(name => bladeburner.getActionCountRemaining(type, name) > 0);
    if (!next || (!allowDaedalus && /daedalus/i.test(next))) return;
    if (bladeburner.getRank() < bladeburner.getBlackOpRank(next)) return;

    const chance = bladeburner.getActionEstimatedSuccessChance(type, next);
    const lowest = Array.isArray(chance) ? chance[0] : chance;
    if (lowest < minChance) return;

    let started = false;
    try {
        started = bladeburner.startAction(type, next);
    } catch { /* treated as not started */ }

    if (debug) ns.tprint(started ? `bladeburner: -> ${type}/${next} (chance ${(lowest * 100).toFixed(0)}%+)` : `bladeburner: could not start ${type}/${next}`);
}
