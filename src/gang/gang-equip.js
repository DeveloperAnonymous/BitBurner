import { ascendThreshold, ascensionGain } from "/gang/ascension.js";
import { loadEarningTasks, statImportance } from "/gang/stats.js";

const STATS = ["hack", "str", "def", "dex", "agi", "cha"];
const PERMANENT_TYPE = "Augmentation";
// A member counts as ascending soon once their gain is this fraction of the way from 1 (no change) to the threshold.
const ASCEND_SOON_FRACTION = 0.85;
// Keep equal to MAX_RESPECT_SHARE in gang-ascend.js: members above it are never ascended, so their gear is safe to buy.
const MAX_RESPECT_SHARE = 0.25;
// Stats the earning tasks weigh less than this (share of total weight) are ignored when valuing gear.
// Raise it (e.g. 0.15) if you never want a combat gang to buy hacking gear at all.
const MIN_STAT_IMPORTANCE = 0.05;

/**
 * @typedef {{ name: string, type: string, cost: number, benefit: number }} Item
 * @typedef {{ name: string, keepsGear: boolean }} Buyer
 */

/**
 * One-shot helper started by gang.js. Buys gear best value first within a share of home money. An item's value is
 * how much it raises the stats the earning tasks use: each stat counts for how much the tasks weigh it times how
 * high your members' stat currently is, so a boost to a stat that is low and barely used is worth little.
 * Members close to ascending only get augmentations, since ascending strips every other upgrade.
 * args: [isHacking (1/0), budgetFraction, runId]
 * @param {NS} ns
 */
export async function main(ns) {
    ns.disableLog("ALL");
    const isHacking = Boolean(ns.args[0]);
    const budgetFraction = Number(ns.args[1]);

    const names = ns.gang.getMemberNames();
    const members = names.map(name => ns.gang.getMemberInformation(name));
    const items = listItems(ns, statValues(statImportance(loadEarningTasks(ns, isHacking)), members));
    const gangRespect = ns.gang.getGangInformation().respect;
    const buyers = names.map(name => ({ name, keepsGear: !ascendsSoon(ns, name, isHacking, gangRespect) }));
    let budget = ns.getServerMoneyAvailable("home") * budgetFraction;

    for (const item of items) {
        // Sorted by value, not price, so a cheaper item further down may still be affordable.
        if (item.cost > budget) continue;

        budget -= buyForAll(ns, item, buyers, budget);
    }
}

/**
 * What a point of boost to each stat is worth: how much the tasks weigh it times the gang's average level in it.
 * @param {Record<string, number>} importance
 * @param {GangMemberInfo[]} members
 * @returns {Record<string, number>}
 */
function statValues(importance, members) {
    const values = {};

    for (const stat of STATS) {
        const level = members.reduce((sum, member) => sum + member[stat], 0) / Math.max(1, members.length);
        values[stat] = importance[stat] >= MIN_STAT_IMPORTANCE ? importance[stat] * level : 0;
    }

    return values;
}

/**
 * Judged by what each item actually boosts, not by its type: "Augmentation" covers hacking and combat items alike.
 * @param {NS} ns
 * @param {Record<string, number>} values
 * @returns {Item[]}
 */
function listItems(ns, values) {
    return ns.gang.getEquipmentNames()
        .map(name => ({
            name,
            type: ns.gang.getEquipmentType(name),
            cost: ns.gang.getEquipmentCost(name),
            benefit: usefulBenefit(ns.gang.getEquipmentStats(name), values),
        }))
        .filter(item => item.benefit > 0)
        .sort((a, b) => a.cost / a.benefit - b.cost / b.benefit);
}

/**
 * Sum of each stat's boost times its value. A multiplier of 1.04 and a bonus of 0.04 both count as 0.04.
 * @param {Record<string, number>} equipmentStats
 * @param {Record<string, number>} values
 */
function usefulBenefit(equipmentStats, values) {
    return STATS.reduce((sum, stat) => {
        const boost = equipmentStats[stat] ?? 0;

        return sum + values[stat] * (boost >= 1 ? boost - 1 : boost);
    }, 0);
}

/**
 * Whether gang-ascend.js is about to ascend this member. A member it will never ascend (too large a share of the
 * gang's respect) keeps their gear, so it does not count as ascending soon however high their gain is.
 * @param {NS} ns
 * @param {string} name
 * @param {boolean} isHacking
 * @param {number} gangRespect
 */
function ascendsSoon(ns, name, isHacking, gangRespect) {
    const result = ns.gang.getAscensionResult(name);
    if (!result || result.respect > gangRespect * MAX_RESPECT_SHARE) return false;

    // Measured above 1, not as a fraction of the threshold: gains are never below about 1, and once multipliers are high the
    // threshold is only about 1.07, so threshold * 0.85 is below every gain and every member would always count as ascending.
    const threshold = ascendThreshold(ns.gang.getMemberInformation(name), isHacking);

    return ascensionGain(result, isHacking) - 1 >= (threshold - 1) * ASCEND_SOON_FRACTION;
}

/**
 * Buys the item for every member who lacks it and should get it. purchaseEquipment returns false for owned items.
 * @param {NS} ns
 * @param {Item} item
 * @param {Buyer[]} buyers
 * @param {number} budget
 * @returns {number} money spent
 */
function buyForAll(ns, item, buyers, budget) {
    let spent = 0;

    const eligible = buyers.filter(buyer => buyer.keepsGear || item.type === PERMANENT_TYPE);
    for (const buyer of eligible) {
        if (spent + item.cost > budget) break;
        if (!ns.gang.purchaseEquipment(buyer.name, item.name)) continue;

        spent += item.cost;
        ns.print(`Bought ${item.name} for ${buyer.name}`);
    }

    return spent;
}
