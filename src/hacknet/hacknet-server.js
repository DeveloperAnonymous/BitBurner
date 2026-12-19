const CONFIG = {
    loopMs: 2000,
    maxPurchasesPerLoop: 200,
    maxHashSpendsPerLoop: 2000,
    statusEveryMs: 30000,
    cacheFullShare: 0.9,       // buy cache when hashes are this full and nothing is draining them
};

// Production per level, before multipliers (the game's HacknetServerConstants.HashesPerLevel).
const HASHES_PER_LEVEL = 0.001;
const RAM_BONUS_BASE = 1.07;   // production x1.07 for each doubling of a server's RAM

/**
 * Hacknet Server manager for BitNode 9 (or any run with Hacknet Servers). BEST EFFORT: written from memory of the API,
 * not tested in the game.
 *
 * Every loop it prices each possible purchase (a new server, or one more level, RAM doubling or core on any server)
 * against how many extra hashes per second it brings, buys the one that pays back fastest, and repeats while it is
 * affordable and pays back within --payback hours. It also keeps hash capacity big enough for the upgrade you are
 * spending hashes on, and spends hashes on that upgrade as soon as it can.
 *
 * run /hacknet-server.js [--spend "Sell for Money"] [--target <server>] [--budget 0.5] [--reserve 0] [--payback 4]
 *                 [--hash-value 250000]
 *   --spend       the hash upgrade to spend hashes on (exact name; the script lists the valid ones if you get it wrong)
 *   --target      server for upgrades that need one ("Reduce Minimum Security", "Increase Maximum Money")
 *   --budget      share of your money (above --reserve) one purchase may use
 *   --reserve     money never to spend on Hacknet
 *   --payback     only buy upgrades that pay for themselves within this many hours
 *   --hash-value  what a hash is worth in money, used only to judge payback (Sell for Money gives about $250k per hash)
 * @param {NS} ns
 */
export async function main(ns) {
    ns.disableLog("ALL");
    const flags = ns.flags([["spend", "Sell for Money"], ["target", ""], ["budget", 0.5], ["reserve", 0], ["payback", 4], ["hash-value", 250000]]);

    if (!validSpend(ns, flags)) return;

    let lastStatus = 0;
    while (true) {
        buyUpgrades(ns, flags);
        spendHashes(ns, flags);
        ensureCache(ns, flags);   // after spending, so full hashes that were about to be spent don't trigger a purchase

        const now = Date.now();
        if (now - lastStatus > CONFIG.statusEveryMs) {
            lastStatus = now;
            ns.print(statusLine(ns));
        }

        await ns.sleep(CONFIG.loopMs);
    }
}

/**
 * Checks the --spend name against the game's own list, and that upgrades needing a target have one.
 * @param {NS} ns
 * @param {Record<string, any>} flags
 */
function validSpend(ns, flags) {
    let names = null;
    try {
        names = ns.hacknet.getHashUpgrades();
    } catch { /* can't validate; the game will refuse a wrong name itself */ }

    if (names && !names.includes(flags.spend)) {
        ns.tprint(`hacknet.js: "${flags.spend}" isn't a hash upgrade. Valid names: ${names.join(", ")}`);
        return false;
    }
    if (/minimum security|maximum money/i.test(flags.spend) && !flags.target) {
        ns.tprint(`hacknet.js: "${flags.spend}" needs a server. Add --target <server>.`);
        return false;
    }

    return true;
}

/**
 * Money that may go into Hacknet right now.
 * @param {NS} ns
 * @param {Record<string, any>} flags
 */
function available(ns, flags) {
    return Math.max(0, ns.getPlayer().money - flags.reserve) * flags.budget;
}

/**
 * Buys the fastest-paying upgrade again and again while it is affordable and within the payback limit.
 * @param {NS} ns
 * @param {Record<string, any>} flags
 */
function buyUpgrades(ns, flags) {
    for (let i = 0; i < CONFIG.maxPurchasesPerLoop; i++) {
        const option = bestOption(ns, flags);
        if (!option || option.cost > available(ns, flags)) return;
        if (option.paybackHours > flags.payback && option.kind !== "first") return;
        if (!option.buy()) return;
    }
}

/**
 * @typedef {{ kind: string, cost: number, paybackHours: number, buy: () => boolean }} Option
 */

/**
 * The purchase that pays itself back soonest, or the first server when you have none.
 * @param {NS} ns
 * @param {Record<string, any>} flags
 * @returns {Option | null}
 */
function bestOption(ns, flags) {
    const hacknet = ns.hacknet;
    const count = hacknet.numNodes();
    const newNodeCost = hacknet.getPurchaseNodeCost();
    if (count === 0) return Number.isFinite(newNodeCost) ? { kind: "first", cost: newNodeCost, paybackHours: 0, buy: () => hacknet.purchaseNode() !== -1 } : null;

    const stats = Array.from({ length: count }, (_, node) => hacknet.getNodeStats(node));
    const multiplier = productionMultiplier(stats);
    const candidates = [];

    stats.forEach((node, index) => {
        candidates.push(
            candidate("level", hacknet.getLevelUpgradeCost(index, 1), node.production / node.level, flags, () => hacknet.upgradeLevel(index, 1)),
            candidate("ram", hacknet.getRamUpgradeCost(index, 1), node.production * (RAM_BONUS_BASE - 1), flags, () => hacknet.upgradeRam(index, 1)),
            candidate("core", hacknet.getCoreUpgradeCost(index, 1), node.production * (coreFactor(node.cores) - 1), flags, () => hacknet.upgradeCore(index, 1)),
        );
    });

    if (count < hacknet.maxNumNodes() && multiplier > 0) {
        candidates.push(candidate("server", newNodeCost, HASHES_PER_LEVEL * multiplier, flags, () => hacknet.purchaseNode() !== -1));
    }

    return candidates.filter(option => option !== null).sort((a, b) => a.paybackHours - b.paybackHours)[0] || null;
}

/**
 * @param {string} kind
 * @param {number} cost
 * @param {number} extraHashesPerSecond
 * @param {Record<string, any>} flags
 * @param {() => boolean} buy
 * @returns {Option | null}
 */
function candidate(kind, cost, extraHashesPerSecond, flags, buy) {
    if (!Number.isFinite(cost) || cost <= 0 || !(extraHashesPerSecond > 0)) return null;

    return { kind, cost, paybackHours: cost / (extraHashesPerSecond * flags["hash-value"]) / 3600, buy };
}

/** @param {number} cores */
function coreFactor(cores) {
    return (1 + cores / 5) / (1 + (cores - 1) / 5);
}

/**
 * What the game multiplies base production by (your Hacknet multipliers), worked out from a server's real output.
 * Needed to price a brand new server.
 * @param {HacknetNodeStats[]} stats
 */
function productionMultiplier(stats) {
    for (const node of stats) {
        const idle = 1 - node.ramUsed / node.ram;
        const base = HASHES_PER_LEVEL * node.level * Math.pow(RAM_BONUS_BASE, Math.log2(node.ram)) * (1 + (node.cores - 1) / 5) * idle;
        if (base > 0 && node.production > 0) return node.production / base;
    }

    return 0;
}

/**
 * Hash capacity has to be at least the price of the upgrade being bought, or the hashes can never be spent. When the
 * hashes are nearly full and not being spent, extra capacity stops production being wasted.
 * @param {NS} ns
 * @param {Record<string, any>} flags
 */
function ensureCache(ns, flags) {
    const hacknet = ns.hacknet;
    if (hacknet.numNodes() === 0) return;

    const tooSmall = hacknet.hashCapacity() < hacknet.hashCost(flags.spend);
    const nearlyFull = hacknet.numHashes() >= hacknet.hashCapacity() * CONFIG.cacheFullShare;
    if (!tooSmall && !nearlyFull) return;

    let cheapest = null;
    for (let node = 0; node < hacknet.numNodes(); node++) {
        const cost = hacknet.getCacheUpgradeCost(node, 1);
        if (Number.isFinite(cost) && (!cheapest || cost < cheapest.cost)) cheapest = { node, cost };
    }

    if (cheapest && cheapest.cost <= available(ns, flags)) hacknet.upgradeCache(cheapest.node, 1);
}

/**
 * Spends hashes on the chosen upgrade whenever it is affordable.
 * @param {NS} ns
 * @param {Record<string, any>} flags
 */
function spendHashes(ns, flags) {
    const hacknet = ns.hacknet;
    const target = flags.target || "home";

    for (let i = 0; i < CONFIG.maxHashSpendsPerLoop; i++) {
        if (hacknet.numHashes() < hacknet.hashCost(flags.spend)) return;
        if (!hacknet.spendHashes(flags.spend, target)) return;
    }
}

/** @param {NS} ns */
function statusLine(ns) {
    const hacknet = ns.hacknet;
    let rate = 0;
    for (let node = 0; node < hacknet.numNodes(); node++) rate += hacknet.getNodeStats(node).production;

    return `${hacknet.numNodes()} servers | ${rate.toFixed(3)} hashes/s | hashes ${hacknet.numHashes().toFixed(1)}/${hacknet.hashCapacity().toFixed(0)}`;
}
