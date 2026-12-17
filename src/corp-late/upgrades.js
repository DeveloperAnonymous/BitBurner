import { FUND_SHARE, GROWTH_UPGRADES, UNLOCK_PLAN, UPGRADE_LEVELS } from "/corp-late/config.js";
import { buyLevels, funds } from "/corp-late/levels.js";
import { isSavingForMainOffice } from "/corp-late/saving.js";
import { fail, guarded, isGrowthRound, money, relay, roundArgument } from "/corp-late/lib.js";

/**
 * One-shot task started by /corp/start.js: buys one-time unlocks first, then levelled upgrades. Before the
 * growth round it buys up to the fixed caps in config.js; after that it buys whatever costs less than a set
 * share of current funds. Wilson Analytics and AdVert are bought by marketing.js.
 * args: [round]
 * @param {NS} ns
 */
export async function main(ns) {
    ns.disableLog("ALL");
    const round = roundArgument(ns);
    if (round === null) return;
    if (!buyUnlocks(ns, round)) return;

    if (!isGrowthRound(round)) {
        buyCappedUpgrades(ns, round);

        return;
    }

    if (!isSavingForMainOffice(ns, round)) buyGrowthUpgrades(ns);
}

/**
 * Buys planned unlocks in order and stops at the first one funds cannot cover yet, so nothing else is bought
 * before it.
 * @param {NS} ns
 * @param {number} round
 * @returns {boolean} whether every planned unlock is owned
 */
function buyUnlocks(ns, round) {
    const planned = UNLOCK_PLAN.filter(unlock => unlock.firstRound <= round);
    for (const unlock of planned) {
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
