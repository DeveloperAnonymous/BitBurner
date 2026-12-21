import { FUND_SHARE, GROWTH_UPGRADES, MAX_PURCHASES_PER_PASS, UNLOCK_PLAN, UPGRADE_LEVELS } from "/corp/config.js";
import { fail, guarded, isGrowthRound, money, plannedDivisions, relay, roundArgument, valueForRound } from "/corp/lib.js";

const WILSON = "Wilson Analytics";

/**
 * One-shot task started by /corp/start.js: buys one-time unlocks first, then levelled upgrades and AdVert.
 * Before the growth round it buys up to the fixed caps in config.js; after that it buys whatever costs less than
 * a set share of current funds, Wilson Analytics first.
 * args: [round]
 * @param {NS} ns
 */
export async function main(ns) {
    ns.disableLog("ALL");
    const round = roundArgument(ns);
    if (round === null) return;
    if (!buyUnlocks(ns, round)) return;

    if (isGrowthRound(round)) {
        buyLevels(ns, WILSON, Infinity, FUND_SHARE.wilson);
        buyAdverts(ns, round);
        buyGrowthUpgrades(ns);

        return;
    }

    buyCappedUpgrades(ns, round);
    buyAdverts(ns, round);
}

/**
 * Buys planned unlocks in order and stops at the first one funds cannot cover yet, so nothing else is bought
 * before it. Unlocks for a division that does not exist yet are not due.
 * @param {NS} ns
 * @param {number} round
 * @returns {boolean} whether every unlock that is due is owned
 */
function buyUnlocks(ns, round) {
    const owned = ns.corporation.getCorporation().divisions;

    const due = UNLOCK_PLAN.filter(unlock => unlock.firstRound <= round && owned.includes(unlock.division));
    for (const unlock of due) {
        if (ns.corporation.hasUnlock(unlock.name)) continue;

        const cost = ns.corporation.getUnlockCost(unlock.name);
        if (cost > funds(ns)) return false;
        if (!guarded(ns, `purchaseUnlock ${unlock.name}`, () => ns.corporation.purchaseUnlock(unlock.name))) return false;

        relay(ns, `unlocked ${unlock.name} for ${money(ns, cost)}`);
    }

    return true;
}

/**
 * @param {NS} ns
 * @param {number} round
 */
function buyCappedUpgrades(ns, round) {
    const caps = UPGRADE_LEVELS[round];
    if (!caps) {
        fail(ns, `UPGRADE_LEVELS has no entry for round ${round}`);

        return;
    }

    for (const [upgradeName, cap] of Object.entries(caps)) {
        buyLevels(ns, /** @type {CorpUpgradeName} */ (upgradeName), cap, 1);
    }
}

/** @param {NS} ns */
function buyGrowthUpgrades(ns) {
    for (const upgradeName of GROWTH_UPGRADES) {
        buyLevels(ns, upgradeName, Infinity, FUND_SHARE.upgrade);
    }
}

/**
 * Levels an upgrade while it is below maxLevel and the next level costs at most fundShare of current funds.
 * @param {NS} ns
 * @param {CorpUpgradeName} upgradeName
 * @param {number} maxLevel
 * @param {number} fundShare
 */
function buyLevels(ns, upgradeName, maxLevel, fundShare) {
    let bought = 0;
    while (bought < MAX_PURCHASES_PER_PASS && ns.corporation.getUpgradeLevel(upgradeName) < maxLevel) {
        const cost = ns.corporation.getUpgradeLevelCost(upgradeName);
        if (cost > funds(ns) * fundShare) break;
        if (!guarded(ns, `levelUpgrade ${upgradeName}`, () => ns.corporation.levelUpgrade(upgradeName))) break;

        bought++;
    }

    if (bought > 0) relay(ns, `${upgradeName} +${bought}, now level ${ns.corporation.getUpgradeLevel(upgradeName)}`);
}

/**
 * Hires AdVert up to the round's count; product divisions keep hiring in the growth round while it is cheap
 * enough.
 * @param {NS} ns
 * @param {number} round
 */
function buyAdverts(ns, round) {
    const owned = ns.corporation.getCorporation().divisions;

    for (const plan of plannedDivisions(round)) {
        if (!owned.includes(plan.name)) continue;

        const keepGrowing = isGrowthRound(round) && plan.role === "product";
        const target = keepGrowing ? Infinity : valueForRound(plan.adverts, round);
        const fundShare = keepGrowing ? FUND_SHARE.advert : 1;
        buyAdvertsFor(ns, plan.name, target, fundShare);
    }
}

/**
 * At the game's number limit an AdVert adds nothing, and the awareness it adds once popularity is capped lowers
 * sales through the popularity / awareness ratio.
 * @param {Division} division
 * @returns {boolean}
 */
function isAdvertisingCapped({ awareness, popularity }) {
    return awareness >= Number.MAX_VALUE || popularity >= Number.MAX_VALUE;
}

/**
 * @param {NS} ns
 * @param {string} divisionName
 * @param {number} target
 * @param {number} fundShare
 */
function buyAdvertsFor(ns, divisionName, target, fundShare) {
    let bought = 0;
    while (bought < MAX_PURCHASES_PER_PASS && ns.corporation.getHireAdVertCount(divisionName) < target) {
        if (isAdvertisingCapped(ns.corporation.getDivision(divisionName))) break;

        const before = ns.corporation.getHireAdVertCount(divisionName);
        if (ns.corporation.getHireAdVertCost(divisionName) > funds(ns) * fundShare) break;
        if (!guarded(ns, `hireAdVert ${divisionName}`, () => ns.corporation.hireAdVert(divisionName))) break;

        if (ns.corporation.getHireAdVertCount(divisionName) === before) {
            fail(ns, `hireAdVert ${divisionName} did nothing`);
            break;
        }

        bought++;
    }

    if (bought > 0) relay(ns, `${divisionName} AdVert +${bought}, now ${ns.corporation.getHireAdVertCount(divisionName)}`);
}

/**
 * @param {NS} ns
 * @returns {number}
 */
function funds(ns) {
    return ns.corporation.getCorporation().funds;
}
