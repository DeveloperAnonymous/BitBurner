import { optimalBoostUnits } from "/corp/boost-math.js";
import { BOOST_SPACE_SHARE, CONGESTED_WAREHOUSE_FILL, FUND_SHARE, MAX_WAREHOUSE_FILL } from "/corp/config.js";
import { fail, guarded, isGrowthRound, money, plannedDivisions, relay, roundArgument, valueForRound } from "/corp/lib.js";

/** @type {[CorpMaterialName, "aiCoreFactor" | "hardwareFactor" | "realEstateFactor" | "robotFactor"][]} */
const BOOST_FACTORS = [
    ["AI Cores", "aiCoreFactor"],
    ["Hardware", "hardwareFactor"],
    ["Real Estate", "realEstateFactor"],
    ["Robots", "robotFactor"],
];

/**
 * @typedef {import("/corp/config.js").DivisionPlan} DivisionPlan
 * @typedef {import("/corp/boost-math.js").Boost} Boost
 */

/**
 * One-shot task started by /corp/start.js: raises warehouse levels (one level per city per pass), then
 * bulk-buys boost materials up to the optimal mix for the division's share of warehouse space. Bulk purchases
 * are paid up front and never go into debt.
 * args: [round]
 * @param {NS} ns
 */
export async function main(ns) {
    ns.disableLog("ALL");
    const round = roundArgument(ns);
    if (round === null) return;

    const owned = ns.corporation.getCorporation().divisions;
    const boostFundShare = isGrowthRound(round) ? FUND_SHARE.boost : 1;

    for (const plan of plannedDivisions(round)) {
        if (!owned.includes(plan.name)) continue;

        const boosts = boostsFor(ns, plan.industry);

        for (const city of ns.corporation.getDivision(plan.name).cities) {
            if (!ns.corporation.hasWarehouse(plan.name, city)) continue;

            const notes = [raiseLevel(ns, plan, city, round), buyBoosts(ns, plan, city, boosts, boostFundShare)].filter(note => note !== "");
            if (notes.length > 0) relay(ns, `${plan.name} ${city}: ${notes.join("; ")}`);
            reportCongestion(ns, plan.name, city);
        }
    }
}

/**
 * @param {NS} ns
 * @param {CorpIndustryName} industry
 * @returns {Boost[]}
 */
function boostsFor(ns, industry) {
    const data = ns.corporation.getIndustryData(industry);

    return BOOST_FACTORS
        .filter(([, factorKey]) => (data[factorKey] ?? 0) > 0)
        .map(([name, factorKey]) => ({ name, factor: Number(data[factorKey]), size: ns.corporation.getMaterialData(name).size }));
}

/**
 * @param {NS} ns
 * @param {DivisionPlan} plan
 * @param {CityName} city
 * @param {number} round
 * @returns {string} what changed, or "" for nothing
 */
function raiseLevel(ns, plan, city, round) {
    const level = ns.corporation.getWarehouse(plan.name, city).level;
    const belowPlan = level < valueForRound(plan.warehouseLevel, round);
    if (!belowPlan && !isGrowthRound(round)) return "";

    const fundShare = belowPlan ? 1 : FUND_SHARE.warehouse;
    const cost = ns.corporation.getUpgradeWarehouseCost(plan.name, city, 1);
    if (cost > ns.corporation.getCorporation().funds * fundShare) return "";

    const label = `upgradeWarehouse ${plan.name} ${city}`;
    if (!guarded(ns, label, () => ns.corporation.upgradeWarehouse(plan.name, city, 1))) return "";

    if (ns.corporation.getWarehouse(plan.name, city).level === level) {
        fail(ns, `${label} did nothing`);

        return "";
    }

    return `warehouse level ${level + 1} for ${money(ns, cost)}`;
}

/**
 * @param {NS} ns
 * @param {DivisionPlan} plan
 * @param {CityName} city
 * @param {Boost[]} boosts
 * @param {number} fundShare share of current funds one purchase may cost
 * @returns {string} what was bought, or "" for nothing
 */
function buyBoosts(ns, plan, city, boosts, fundShare) {
    const space = ns.corporation.getWarehouse(plan.name, city).size * BOOST_SPACE_SHARE[plan.role];
    const targets = optimalBoostUnits(space, boosts);
    const bought = boosts
        .map(boost => buyBoost(ns, plan.name, city, boost, Number(targets[boost.name]), fundShare))
        .filter(note => note !== "");

    return bought.length > 0 ? `bought ${bought.join(", ")}` : "";
}

/**
 * Buys as much of the missing amount as fits under MAX_WAREHOUSE_FILL and current funds.
 * @param {NS} ns
 * @param {string} divisionName
 * @param {CityName} city
 * @param {Boost} boost
 * @param {number} target
 * @param {number} fundShare
 * @returns {string} what was bought, or "" for nothing
 */
function buyBoost(ns, divisionName, city, boost, target, fundShare) {
    const material = ns.corporation.getMaterial(divisionName, city, boost.name);
    const warehouse = ns.corporation.getWarehouse(divisionName, city);
    const missing = target - material.stored;
    const fits = (warehouse.size * MAX_WAREHOUSE_FILL - warehouse.sizeUsed) / boost.size;
    const affordable = ns.corporation.getCorporation().funds * fundShare / material.marketPrice;
    const amount = Math.floor(Math.min(missing, fits, affordable));
    if (amount < 1) return "";

    const label = `bulkPurchase ${divisionName} ${city} ${amount} ${boost.name}`;
    if (!guarded(ns, label, () => ns.corporation.bulkPurchase(divisionName, city, boost.name, amount))) return "";

    return `${amount} ${boost.name} for ${money(ns, amount * material.marketPrice)}`;
}

/**
 * @param {NS} ns
 * @param {string} divisionName
 * @param {CityName} city
 */
function reportCongestion(ns, divisionName, city) {
    const warehouse = ns.corporation.getWarehouse(divisionName, city);
    if (warehouse.sizeUsed < warehouse.size * CONGESTED_WAREHOUSE_FILL) return;

    fail(ns, `${divisionName} ${city} warehouse is ${Math.round(warehouse.sizeUsed / warehouse.size * 100)}% full; production may stall`);
}
