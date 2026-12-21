import { DIVISION_FUND_SHARE, UNLOCK_PLAN } from "/corp/config.js";
import { fail, guarded, money, plannedDivisions, relay, roundArgument } from "/corp/lib.js";

/** @typedef {import("/corp/config.js").DivisionPlan} DivisionPlan */

/**
 * One-shot task started by /corp/start.js: creates the divisions planned for this round once their whole setup
 * is affordable, opens an office in every city and buys a warehouse next to each office.
 * args: [round]
 * @param {NS} ns
 */
export async function main(ns) {
    ns.disableLog("ALL");
    const round = roundArgument(ns);
    if (round === null) return;

    const cities = Object.values(ns.enums.CityName);

    for (const plan of plannedDivisions(round)) {
        if (!ensureDivision(ns, plan)) continue;

        for (const city of cities) {
            ensureOffice(ns, plan.name, city);
            ensureWarehouse(ns, plan.name, city);
        }
    }
}

/**
 * @param {NS} ns
 * @param {DivisionPlan} plan
 * @returns {boolean} whether the division exists afterwards
 */
function ensureDivision(ns, { name, industry }) {
    const { divisions, funds } = ns.corporation.getCorporation();
    if (divisions.includes(name)) return true;

    const cost = ns.corporation.getIndustryData(industry).startingCost;
    const neededFunds = (cost + expansionCost(ns) + unlockCost(ns, name)) / DIVISION_FUND_SHARE;
    if (funds < neededFunds) {
        relay(ns, `${name} waits for funds of ${money(ns, neededFunds)}, now ${money(ns, funds)}`);

        return false;
    }

    if (!guarded(ns, `expandIndustry ${industry}`, () => ns.corporation.expandIndustry(industry, name))) return false;

    relay(ns, `created ${name} (${industry}) for ${money(ns, cost)}`);

    return true;
}

/**
 * @param {NS} ns
 * @returns {number} cost of an office and warehouse in every city but the first, which comes with the division
 */
function expansionCost(ns) {
    const { officeInitialCost, warehouseInitialCost } = ns.corporation.getConstants();
    const addedCities = Object.values(ns.enums.CityName).length - 1;

    return addedCities * (officeInitialCost + warehouseInitialCost);
}

/**
 * @param {NS} ns
 * @param {string} divisionName
 * @returns {number} cost of the unlocks still missing for this division
 */
function unlockCost(ns, divisionName) {
    return UNLOCK_PLAN
        .filter(unlock => unlock.division === divisionName && !ns.corporation.hasUnlock(unlock.name))
        .reduce((sum, unlock) => sum + ns.corporation.getUnlockCost(unlock.name), 0);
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
