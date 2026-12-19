import { loadNames } from "/bladeburner/names.js";

/**
 * One-shot planning helper started by bladeburner.js whenever it is free to pick a new action. Starts the contract or
 * operation with the best expected reputation per second among those with good enough odds. If the odds are too
 * uncertain to tell it runs Field Analysis, and if nothing is worth running it trains. It never restarts the action you
 * are already on, since that would reset its progress.
 * args: [minContractChance, minOperationChance, currentAction ("-" if idle), debug (1/0), runId]
 * @param {NS} ns
 */
export async function main(ns) {
    ns.disableLog("ALL");
    const [minContract, minOperation] = [Number(ns.args[0]), Number(ns.args[1])];
    const current = String(ns.args[2]);
    const debug = Boolean(ns.args[3]);
    const names = loadNames(ns);
    if (!names) return;

    const wanted = choose(ns, names, minContract, minOperation);
    if (wanted.name === current) return;

    let started = false;
    try {
        started = ns.bladeburner.startAction(wanted.type, wanted.name);
    } catch { /* treated as not started */ }

    if (debug) ns.tprint(started ? `bladeburner: -> ${wanted.type}/${wanted.name} (${wanted.why})` : `bladeburner: could not start ${wanted.type}/${wanted.name}`);
}

/**
 * @param {NS} ns
 * @param {import("/bladeburner/names.js").Names} names
 * @param {number} minContract
 * @param {number} minOperation
 * @returns {{ type: string, name: string, why: string }}
 */
function choose(ns, names, minContract, minOperation) {
    const bladeburner = ns.bladeburner;
    const groups = [
        { type: names.types.contract, list: names.contracts, minChance: minContract },
        { type: names.types.operation, list: names.operations, minChance: minOperation },
    ];
    let best = null;
    let bestScore = 0;
    let uncertain = false;

    for (const { type, list, minChance } of groups) {
        for (const name of list) {
            if (bladeburner.getActionCountRemaining(type, name) < 1) continue;

            const chance = successRange(ns, type, name);
            if (chance[0] < minChance) {
                if (chance[1] >= minChance) uncertain = true;   // could be fine, we just can't tell yet
                continue;
            }

            const seconds = bladeburner.getActionTime(type, name) / 1000;
            const score = ((chance[0] + chance[1]) / 2) * bladeburner.getActionRepGain(type, name) / seconds;
            if (score <= bestScore) continue;

            bestScore = score;
            best = { type, name, why: `chance ${percent(chance)}` };
        }
    }

    if (best) return best;
    if (uncertain && names.field) return { type: names.types.general, name: names.field, why: "estimates too uncertain" };

    return { type: names.types.general, name: names.train, why: "nothing worth running" };
}

/**
 * @param {NS} ns
 * @param {string} type
 * @param {string} name
 * @returns {number[]}
 */
function successRange(ns, type, name) {
    const chance = ns.bladeburner.getActionEstimatedSuccessChance(type, name);

    return Array.isArray(chance) ? chance : [chance, chance];
}

/** @param {number[]} range */
function percent(range) {
    return `${(range[0] * 100).toFixed(0)}-${(range[1] * 100).toFixed(0)}%`;
}
