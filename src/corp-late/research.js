import { RESEARCH_PLAN } from "/corp-late/config.js";
import { guarded, plannedDivisions, relay, roundArgument } from "/corp-late/lib.js";

/**
 * One-shot task started by /corp/start.js: buys research in the priority order of config.js. A group is bought
 * only when it costs at most its share of the division's RP, and nothing later is bought before it, so the RP
 * pool that drives product and material quality is never drained.
 * args: [round]
 * @param {NS} ns
 */
export async function main(ns) {
    ns.disableLog("ALL");
    const round = roundArgument(ns);
    if (round === null) return;

    const owned = ns.corporation.getCorporation().divisions;
    const corpConstants = ns.corporation.getConstants();

    for (const plan of plannedDivisions(round)) {
        if (!owned.includes(plan.name)) continue;

        const makesProducts = ns.corporation.getDivision(plan.name).makesProducts;
        const available = makesProducts ? corpConstants.researchNames : corpConstants.researchNamesBase;
        const groups = RESEARCH_PLAN.map(group => ({ names: group.names, rpShare: makesProducts ? group.productRpShare : group.rpShare }));
        buyResearchInOrder(ns, plan.name, groups, available);
    }
}

/**
 * @param {NS} ns
 * @param {string} divisionName
 * @param {{ names: CorpResearchName[], rpShare: number }[]} groups in priority order, with the share for this division
 * @param {CorpResearchName[]} available research names this division's industry offers
 */
function buyResearchInOrder(ns, divisionName, groups, available) {
    for (const group of groups) {
        const missing = group.names.filter(name => available.includes(name) && !ns.corporation.hasResearched(divisionName, name));
        if (missing.length === 0) continue;

        const cost = missing.reduce((sum, name) => sum + ns.corporation.getResearchCost(divisionName, name), 0);
        if (cost > ns.corporation.getDivision(divisionName).researchPoints * group.rpShare) return;

        for (const name of missing) {
            if (!guarded(ns, `research ${divisionName} ${name}`, () => ns.corporation.research(divisionName, name))) return;

            relay(ns, `${divisionName} researched ${name}`);
        }
    }
}
