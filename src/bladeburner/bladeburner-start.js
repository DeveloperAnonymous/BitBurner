/**
 * One-shot helper started by bladeburner.js for stamina and chaos emergencies: starts one named action. It is the only
 * Bladeburner call in here, so it is the cheapest helper to run.
 * args: [type, name, debug (1/0), runId]
 * @param {NS} ns
 */
export async function main(ns) {
    ns.disableLog("ALL");
    const [type, name] = [String(ns.args[0]), String(ns.args[1])];
    let started = false;

    try {
        started = ns.bladeburner.startAction(type, name);
    } catch { /* reported below */ }

    if (ns.args[2]) ns.tprint(started ? `bladeburner: -> ${type}/${name} (emergency)` : `bladeburner: could not start ${type}/${name}`);
}
