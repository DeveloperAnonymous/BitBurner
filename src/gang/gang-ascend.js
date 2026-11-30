import { reportFailure } from "/lib/report.js";
import { ascendThreshold, ascensionGain } from "/gang/ascension.js";

const MAX_RESPECT_SHARE = 0.25;

/**
 * One-shot helper started by gang.js. Ascends every member whose gain reaches their threshold, unless it would cost
 * the gang more than MAX_RESPECT_SHARE of its respect (ascending removes the member's earned respect).
 * args: [isHacking (1/0), runId]
 * @param {NS} ns
 */
export async function main(ns) {
    ns.disableLog("ALL");
    const isHacking = Boolean(ns.args[0]);
    const gangRespect = ns.gang.getGangInformation().respect;

    for (const name of ns.gang.getMemberNames()) {
        const result = ns.gang.getAscensionResult(name);
        if (!result || result.respect > gangRespect * MAX_RESPECT_SHARE) continue;
        if (ascensionGain(result, isHacking) < ascendThreshold(ns.gang.getMemberInformation(name), isHacking)) continue;
        if (!ns.gang.ascendMember(name)) reportFailure(ns, `ascendMember ${name} returned nothing`);
    }
}
