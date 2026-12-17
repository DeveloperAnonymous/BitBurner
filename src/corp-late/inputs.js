import { guarded, plannedDivisions, roundArgument } from "/corp-late/lib.js";

const SMART_SUPPLY = "Smart Supply";
const SMART_FACTORIES = "Smart Factories";
const SMART_FACTORIES_BONUS = 0.03;
/** @type {[CorpResearchName, number][]} */
const PRODUCTION_RESEARCH = [["Drones - Assembly", 1.2], ["Self-Correcting Assemblers", 1.1]];
const OFFICE_BALANCE = 0.05;
const CYCLE_SECONDS = 10;

/**
 * One-shot task started by /corp/start.js: stands in for the Smart Supply unlock in material divisions until it
 * is bought, ordering what the coming cycle's production needs beyond what is already stored.
 * args: [round]
 * @param {NS} ns
 */
export async function main(ns) {
    ns.disableLog("ALL");
    const round = roundArgument(ns);
    if (round === null || ns.corporation.hasUnlock(SMART_SUPPLY)) return;

    const owned = ns.corporation.getCorporation().divisions;

    for (const plan of plannedDivisions(round)) {
        if (plan.role !== "material" || !owned.includes(plan.name)) continue;

        const requiredMaterials = ns.corporation.getIndustryData(plan.industry).requiredMaterials;

        for (const city of ns.corporation.getDivision(plan.name).cities) {
            if (ns.corporation.hasWarehouse(plan.name, city)) buyInputs(ns, plan.name, city, requiredMaterials);
        }
    }
}

/**
 * @param {NS} ns
 * @param {string} divisionName
 * @param {CityName} city
 * @param {Record<string, number>} requiredMaterials input units used per unit of production
 */
function buyInputs(ns, divisionName, city, requiredMaterials) {
    const production = rawProduction(ns, divisionName, city);

    for (const [input, perUnit] of Object.entries(requiredMaterials)) {
        const inputName = /** @type {CorpMaterialName} */ (input);
        const stored = ns.corporation.getMaterial(divisionName, city, inputName).stored;
        const perSecond = Math.max(0, production * perUnit - stored / CYCLE_SECONDS);
        guarded(ns, `buyMaterial ${divisionName} ${city} ${input}`, () => ns.corporation.buyMaterial(divisionName, city, inputName, perSecond));
    }
}

/**
 * Units per second the office can make, by the formula in the corporation docs (division-raw-production.md).
 * @param {NS} ns
 * @param {string} divisionName
 * @param {CityName} city
 * @returns {number}
 */
function rawProduction(ns, divisionName, city) {
    const byJob = ns.corporation.getOffice(divisionName, city).employeeProductionByJob;
    const workers = byJob.Operations + byJob.Engineer + byJob.Management;
    if (workers <= 0) return 0;

    const office = OFFICE_BALANCE * (byJob.Operations ** 0.4 + byJob.Engineer ** 0.3) * (1 + byJob.Management / (1.2 * workers));
    const factories = 1 + SMART_FACTORIES_BONUS * ns.corporation.getUpgradeLevel(SMART_FACTORIES);
    const research = PRODUCTION_RESEARCH
        .filter(([name]) => ns.corporation.hasResearched(divisionName, name))
        .reduce((product, [, multiplier]) => product * multiplier, 1);

    return office * ns.corporation.getDivision(divisionName).productionMult * factories * research;
}
