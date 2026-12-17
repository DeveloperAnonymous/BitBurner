import { fail, guarded, money, plannedDivisions, relay, roundArgument } from "/corp-late/lib.js";

/**
 * One-shot task started by /corp/start.js: creates the divisions planned for this round, opens an office in
 * every city and buys a warehouse next to each office, as far as funds allow.
 * args: [round]
 * @param {NS} ns
 */
export async function main(ns) {
    ns.disableLog("ALL");
    const round = roundArgument(ns);
    if (round === null) return;

    const cities = Object.values(ns.enums.CityName);

    for (const plan of plannedDivisions(round)) {
        if (!ensureDivision(ns, plan.name, plan.industry)) continue;

        for (const city of cities) {
            ensureOffice(ns, plan.name, city);
            ensureWarehouse(ns, plan.name, city);
        }
    }
}

/**
 * @param {NS} ns
 * @param {string} divisionName
 * @param {CorpIndustryName} industry
 * @returns {boolean} whether the division exists afterwards
 */
function ensureDivision(ns, divisionName, industry) {
    if (ns.corporation.getCorporation().divisions.includes(divisionName)) return true;

    const cost = ns.corporation.getIndustryData(industry).startingCost;
    if (!canAfford(ns, cost)) return false;

    if (!guarded(ns, `expandIndustry ${industry}`, () => ns.corporation.expandIndustry(industry, divisionName))) return false;

    relay(ns, `created ${divisionName} (${industry}) for ${money(ns, cost)}`);

    return true;
}

/**
 * @param {NS} ns
 * @param {string} divisionName
 * @param {CityName} city
 */
function ensureOffice(ns, divisionName, city) {
    if (hasOffice(ns, divisionName, city)) return;

    const cost = ns.corporation.getConstants().officeInitialCost;
    if (!canAfford(ns, cost)) return;

    if (!guarded(ns, `expandCity ${divisionName} ${city}`, () => ns.corporation.expandCity(divisionName, city))) return;

    relay(ns, `${divisionName} opened an office in ${city} for ${money(ns, cost)}`);
}

/**
 * @param {NS} ns
 * @param {string} divisionName
 * @param {CityName} city
 */
function ensureWarehouse(ns, divisionName, city) {
    if (!hasOffice(ns, divisionName, city) || ns.corporation.hasWarehouse(divisionName, city)) return;

    const cost = ns.corporation.getConstants().warehouseInitialCost;
    if (!canAfford(ns, cost)) return;

    const label = `purchaseWarehouse ${divisionName} ${city}`;
    if (!guarded(ns, label, () => ns.corporation.purchaseWarehouse(divisionName, city))) return;

    if (!ns.corporation.hasWarehouse(divisionName, city)) {
        fail(ns, `${label} did nothing`);

        return;
    }

    relay(ns, `${divisionName} bought a warehouse in ${city} for ${money(ns, cost)}`);
}

/**
 * @param {NS} ns
 * @param {string} divisionName
 * @param {CityName} city
 * @returns {boolean}
 */
function hasOffice(ns, divisionName, city) {
    return ns.corporation.getDivision(divisionName).cities.includes(city);
}

/**
 * @param {NS} ns
 * @param {number} cost
 * @returns {boolean}
 */
function canAfford(ns, cost) {
    return ns.corporation.getCorporation().funds >= cost;
}
