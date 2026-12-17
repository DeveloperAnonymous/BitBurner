import { optimalBoostUnits } from "/corp-late/boost-math.js";
import { BOOST_SPACE_SHARE, CONGESTED_WAREHOUSE_FILL, FUND_SHARE, MAX_PURCHASES_PER_PASS, MAX_WAREHOUSE_FILL } from "/corp-late/config.js";
import { isSavingForMainOffice } from "/corp-late/saving.js";
import { fail, guarded, isGrowthRound, money, plannedDivisions, productRevenueShare, relay, roundArgument, valueForRound } from "/corp-late/lib.js";

const CYCLE_SECONDS = 10;
const EXCESS_TOLERANCE = 0.05;
/** Far below market price, where the game multiplies sales by market price / price, so the excess goes in one cycle. */
const CLEARANCE_PRICE = "MP*0.000000001";
/** @type {[CorpMaterialName, "aiCoreFactor" | "hardwareFactor" | "realEstateFactor" | "robotFactor"][]} */
const BOOST_FACTORS = [
    ["AI Cores", "aiCoreFactor"],
    ["Hardware", "hardwareFactor"],
    ["Real Estate", "realEstateFactor"],
    ["Robots", "robotFactor"],
];

/**
 * @typedef {import("/corp-late/config.js").DivisionPlan} DivisionPlan
 * @typedef {import("/corp-late/boost-math.js").Boost} Boost
 * @typedef {{ left: number }} BoostBudget money the whole pass may still spend on boost materials
 * @typedef {{ round: number, productShare: number, saving: boolean }} Stage productShare is the part of revenue
 *   products bring in; saving is true while growth money is held back for the product main office
 */

/**
 * One-shot task started by /corp/start.js: raises warehouse levels, then brings boost materials to the optimal
 * mix for the division's share of warehouse space, selling any excess. Bulk purchases are paid up front and
 * never go into debt.
 * args: [round]
 * @param {NS} ns
 */
export async function main(ns) {
    ns.disableLog("ALL");
    const round = roundArgument(ns);
    if (round === null) return;

    const corporation = ns.corporation.getCorporation();
    const owned = corporation.divisions;
    const saving = isSavingForMainOffice(ns, round);
    const boostBudget = { left: saving ? 0 : corporation.funds * (isGrowthRound(round) ? FUND_SHARE.boost : 1) };
    const productShare = productRevenueShare(ns);

    for (const plan of plannedDivisions(round)) {
        if (!owned.includes(plan.name)) continue;

        const boosts = boostsFor(ns, plan.industry);

        for (const city of ns.corporation.getDivision(plan.name).cities) {
            if (!ns.corporation.hasWarehouse(plan.name, city)) continue;

            const notes = [raiseLevels(ns, plan, city, { round, productShare, saving }), buyBoosts(ns, plan, city, { boosts, spaceShare: valueForRound(BOOST_SPACE_SHARE[plan.role], round) }, boostBudget)].filter(note => note !== "");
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
 * Raises the level to the round's plan, then in the growth round while the next level stays within its share
 * of funds.
 * @param {NS} ns
 * @param {DivisionPlan} plan
 * @param {CityName} city
 * @param {Stage} stage
 * @returns {string} what changed, or "" for nothing
 */
function raiseLevels(ns, plan, city, stage) {
    const before = ns.corporation.getWarehouse(plan.name, city).level;
    let level = before;

    for (let bought = 0; bought < MAX_PURCHASES_PER_PASS; bought++) {
        const fundShare = levelFundShare(plan, level, stage);
        const cost = ns.corporation.getUpgradeWarehouseCost(plan.name, city, 1);
        if (cost > ns.corporation.getCorporation().funds * fundShare) break;
        if (!guarded(ns, `upgradeWarehouse ${plan.name} ${city}`, () => ns.corporation.upgradeWarehouse(plan.name, city, 1))) break;

        level++;
    }

    return level > before ? `warehouse level ${level}` : "";
}

/**
 * In the growth round the share follows the money: a division's warehouses get the part of their share that
 * matches what divisions of their role bring in.
 * @param {DivisionPlan} plan
 * @param {number} level
 * @param {Stage} stage
 * @returns {number} share of funds the next level may cost, 0 when it should not be bought
 */
function levelFundShare(plan, level, { round, productShare, saving }) {
    if (level < valueForRound(plan.warehouseLevel, round)) return 1;
    if (!isGrowthRound(round) || saving) return 0;

    if (plan.role === "product") return FUND_SHARE.productWarehouse * productShare;

    return Math.max(FUND_SHARE.materialWarehouse * (1 - productShare), FUND_SHARE.inputSupplyWarehouse);
}

/**
 * @param {NS} ns
 * @param {DivisionPlan} plan
 * @param {CityName} city
 * @param {{ boosts: Boost[], spaceShare: number }} mix spaceShare is the part of the warehouse the boosts may fill
 * @param {BoostBudget} budget
 * @returns {string} what was bought or put up for sale, or "" for nothing
 */
function buyBoosts(ns, plan, city, { boosts, spaceShare }, budget) {
    const space = ns.corporation.getWarehouse(plan.name, city).size * spaceShare;
    const targets = optimalBoostUnits(space, boosts);
    const notes = boosts
        .map(boost => matchBoost(ns, plan.name, city, boost, Number(targets[boost.name]), budget))
        .filter(note => note !== "");

    return notes.join(", ");
}

/**
 * Brings one boost material to its target: sells what is above it, buys what is missing.
 * @param {NS} ns
 * @param {string} divisionName
 * @param {CityName} city
 * @param {Boost} boost
 * @param {number} target
 * @param {BoostBudget} budget
 * @returns {string} what was done, or "" for nothing
 */
function matchBoost(ns, divisionName, city, boost, target, budget) {
    const material = ns.corporation.getMaterial(divisionName, city, boost.name);
    const excess = material.stored - target * (1 + EXCESS_TOLERANCE);
    const perSecond = excess > 0 ? (material.stored - target) / CYCLE_SECONDS : 0;
    if (perSecond > 0 || Number(material.desiredSellAmount) !== 0) {
        const label = `sellMaterial ${divisionName} ${city} ${boost.name} ${perSecond}`;
        guarded(ns, label, () => ns.corporation.sellMaterial(divisionName, city, boost.name, String(perSecond), CLEARANCE_PRICE));
    }

    if (perSecond > 0) return `selling ${Math.round(perSecond * CYCLE_SECONDS)} ${boost.name}`;

    const bought = buyBoost(ns, divisionName, city, boost, target, budget);

    return bought === "" ? "" : `bought ${bought}`;
}

/**
 * Buys as much of the missing amount as fits under MAX_WAREHOUSE_FILL and what is left of the pass's budget.
 * @param {NS} ns
 * @param {string} divisionName
 * @param {CityName} city
 * @param {Boost} boost
 * @param {number} target
 * @param {BoostBudget} budget
 * @returns {string} what was bought, or "" for nothing
 */
function buyBoost(ns, divisionName, city, boost, target, budget) {
    const material = ns.corporation.getMaterial(divisionName, city, boost.name);
    const warehouse = ns.corporation.getWarehouse(divisionName, city);
    const missing = target - material.stored;
    const fits = (warehouse.size * MAX_WAREHOUSE_FILL - warehouse.sizeUsed) / boost.size;
    const affordable = Math.min(budget.left, ns.corporation.getCorporation().funds) / material.marketPrice;
    const amount = Math.floor(Math.min(missing, fits, affordable));
    if (amount < 1) return "";

    const label = `bulkPurchase ${divisionName} ${city} ${amount} ${boost.name}`;
    if (!guarded(ns, label, () => ns.corporation.bulkPurchase(divisionName, city, boost.name, amount))) return "";

    budget.left -= amount * material.marketPrice;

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
