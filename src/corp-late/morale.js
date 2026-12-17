import { MORALE_MARGIN } from "/corp-late/config.js";
import { fail, plannedDivisions, roundArgument } from "/corp-late/lib.js";

/** A party adds costPerEmployee * MORALE_PER_DOLLAR morale, then multiplies morale by 1 + costPerEmployee * PARTY_MULT_PER_DOLLAR. */
const MORALE_PER_DOLLAR = 1e-6;
const PARTY_MULT_PER_DOLLAR = 1e-7;
/** The docs call this much per employee enough; a low-morale office catches up over a few cycles. */
const MAX_PARTY_COST_PER_EMPLOYEE = 500e3;

/**
 * One-shot task started by /corp/start.js: buys tea when energy and throws a party when morale is below max,
 * spending just enough on the party to reach max morale, up to MAX_PARTY_COST_PER_EMPLOYEE.
 * args: [round]
 * @param {NS} ns
 */
export async function main(ns) {
    ns.disableLog("ALL");
    const round = roundArgument(ns);
    if (round === null) return;

    const owned = ns.corporation.getCorporation().divisions;

    for (const plan of plannedDivisions(round)) {
        if (!owned.includes(plan.name)) continue;

        for (const city of ns.corporation.getDivision(plan.name).cities) {
            refreshOffice(ns, plan.name, city);
        }
    }
}

/**
 * @param {NS} ns
 * @param {string} divisionName
 * @param {CityName} city
 */
function refreshOffice(ns, divisionName, city) {
    const office = ns.corporation.getOffice(divisionName, city);
    if (office.numEmployees === 0) return;

    if (office.avgEnergy < office.maxEnergy - MORALE_MARGIN && !ns.corporation.buyTea(divisionName, city)) {
        fail(ns, `buyTea ${divisionName} ${city} failed (low funds or tea already pending)`);
    }

    if (office.avgMorale >= office.maxMorale - MORALE_MARGIN) return;

    const costPerEmployee = Math.min(partyCostToReach(office.avgMorale, office.maxMorale), MAX_PARTY_COST_PER_EMPLOYEE);
    if (ns.corporation.throwParty(divisionName, city, costPerEmployee) === 0) {
        fail(ns, `throwParty ${divisionName} ${city} at $${Math.round(costPerEmployee)} each failed (low funds or party pending)`);
    }
}

/**
 * Solves (morale + MORALE_PER_DOLLAR * x) * (1 + PARTY_MULT_PER_DOLLAR * x) = maxMorale for the cost x.
 * @param {number} morale
 * @param {number} maxMorale
 * @returns {number} cost per employee
 */
function partyCostToReach(morale, maxMorale) {
    const quadratic = MORALE_PER_DOLLAR * PARTY_MULT_PER_DOLLAR;
    const linear = MORALE_PER_DOLLAR + morale * PARTY_MULT_PER_DOLLAR;
    const constant = morale - maxMorale;

    return (-linear + Math.sqrt(linear * linear - 4 * quadratic * constant)) / (2 * quadratic);
}
