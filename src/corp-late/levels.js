import { MAX_PURCHASES_PER_PASS } from "/corp-late/config.js";
import { guarded, relay } from "/corp-late/lib.js";

/**
 * Levels an upgrade while it is below maxLevel and the next level costs at most fundShare of current funds.
 * @param {NS} ns
 * @param {CorpUpgradeName} upgradeName
 * @param {number} maxLevel
 * @param {number} fundShare
 */
export function buyLevels(ns, upgradeName, maxLevel, fundShare) {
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
 * @param {NS} ns
 * @returns {number}
 */
export function funds(ns) {
    return ns.corporation.getCorporation().funds;
}
