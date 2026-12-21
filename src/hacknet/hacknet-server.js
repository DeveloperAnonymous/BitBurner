const CONFIG = {
    loopMs: 2000,
    maxPurchasesPerLoop: 200,
    maxHashSpendsPerLoop: 2000,
    statusEveryMs: 30000,
    cacheFullShare: 0.9,       // buy cache when hashes are this full and nothing is draining them
};

const RAM_BONUS_BASE = 1.07;   // production x1.07 for each doubling of a server's RAM

/**
 * Hacknet Server manager for BitNode 9 (or any run with Hacknet Servers). BEST EFFORT: written from memory of the API,
 * not tested in the game.
 *
 * Every loop it works out what each possible purchase would pay back, and buys the one that pays back fastest, then
 * repeats while it is affordable and pays back within --payback hours:
 *  - an upgrade (one more level, RAM doubling or core on a server) is judged by the extra hashes per second it brings.
 *  - a new server is judged by what an average one of your existing servers produces. Its own base production is tiny,
 *    but its first upgrades are cheap, so it is worth about as much as the servers you already have once upgraded.
 *    Its price is multiplied by --server-overhead to allow for the cost of that catching up.
 * So servers get bought once the best upgrade has become a worse deal than a new server. If a server is the best deal
 * but you can't afford it yet, it waits and saves rather than spending on worse upgrades.
 *
 * Two limits decide how much money it uses:
 *   --budget  how much of your money ONE upgrade may use (0.5 = up to half of it), after keeping --reserve back
 *   --payback anything it buys must pay for itself within this many hours
 * New servers may use all of your money above --reserve. To let it use everything, add --all.
 *
 * run /hacknet-server.js [--sell-only] [--all] [--spend "Sell for Money"] [--target <server>] [--budget 0.5] [--reserve 0]
 *                       [--payback 4] [--server-overhead 2] [--hash-value 250000]
 *   --sell-only     spend no money at all: no servers, upgrades or cache, only hashes go to --spend
 *   --all           shorthand for --budget 1 --reserve 0 --payback no limit: spend money on anything that pays back
 *   --spend         the hash upgrade to spend hashes on (exact name; the script lists the valid ones if you get it wrong)
 *   --target        server for upgrades that need one ("Reduce Minimum Security", "Increase Maximum Money")
 *   --reserve       money never to spend on Hacknet
 *   --server-overhead  what a new server really costs, as a multiple of its price, once you count upgrading it (default 2)
 *   --hash-value    what a hash is worth in money, used only to judge payback and income (Sell for Money gives about $250k)
 * @param {NS} ns
 */
export async function main(ns) {
    ns.disableLog("ALL");
    const flags = ns.flags([["sell-only", false], ["all", false], ["spend", "Sell for Money"], ["target", ""], ["budget", 0.5], ["reserve", 0], ["payback", 4], ["server-overhead", 2], ["hash-value", 250000]]);
    if (flags.all) {
        flags.budget = 1;
        flags.reserve = 0;
        flags.payback = Infinity;
    }

    if (!validSpend(ns, flags)) return;

    const state = { lastStatus: 0, bought: { server: 0, level: 0, ram: 0, core: 0, cache: 0 } };
    while (true) {
        if (!flags["sell-only"]) buyServersAndUpgrades(ns, flags, state);
        spendHashes(ns, flags);
        if (!flags["sell-only"]) ensureCache(ns, flags, state);   // after spending, so full hashes that were about to be spent don't trigger a purchase

        const now = Date.now();
        if (now - state.lastStatus > CONFIG.statusEveryMs) {
            state.lastStatus = now;
            ns.print(statusLine(ns, flags, state));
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
        ns.tprint(`hacknet-server.js: "${flags.spend}" isn't a hash upgrade. Valid names: ${names.join(", ")}`);
        return false;
    }
    if (/minimum security|maximum money/i.test(flags.spend) && !flags.target) {
        ns.tprint(`hacknet-server.js: "${flags.spend}" needs a server. Add --target <server>.`);
        return false;
    }

    return true;
}

/**
 * Money that one upgrade may use: your money above the reserve, times the budget share.
 * @param {NS} ns
 * @param {Record<string, any>} flags
 */
function upgradeBudget(ns, flags) {
    return Math.max(0, ns.getPlayer().money - flags.reserve) * flags.budget;
}

/**
 * Money that a new server may use: everything above the reserve.
 * @param {NS} ns
 * @param {Record<string, any>} flags
 */
function serverBudget(ns, flags) {
    return Math.max(0, ns.getPlayer().money - flags.reserve);
}

/**
 * @typedef {{ kind: string, cost: number, paybackHours: number, budget: number, buy: () => boolean }} Option
 * @typedef {{ lastStatus: number, bought: Record<string, number> }} State
 */

/**
 * Buys the next server or upgrade again and again while it is affordable.
 * @param {NS} ns
 * @param {Record<string, any>} flags
 * @param {State} state
 */
function buyServersAndUpgrades(ns, flags, state) {
    for (let i = 0; i < CONFIG.maxPurchasesPerLoop; i++) {
        const option = nextOption(ns, flags);
        if (!option || option.cost > option.budget) return;
        if (option.paybackHours > flags.payback) return;
        if (!option.buy()) return;

        state.bought[option.kind]++;
        if (option.kind === "server") ns.print(`bought server #${ns.hacknet.numNodes()} for $${Math.round(option.cost).toLocaleString("en-US")}`);
    }
}

/**
 * The server if it pays back faster than the best upgrade (waiting for the money if you don't have it yet), otherwise
 * the best upgrade. With no servers at all, the first one.
 * @param {NS} ns
 * @param {Record<string, any>} flags
 * @returns {Option | null}
 */
function nextOption(ns, flags) {
    const hacknet = ns.hacknet;
    const count = hacknet.numNodes();
    const serverCost = hacknet.getPurchaseNodeCost();
    const canAddServer = count < hacknet.maxNumNodes() && Number.isFinite(serverCost);
    const server = canAddServer ? { kind: "server", cost: serverCost, paybackHours: 0, budget: serverBudget(ns, flags), buy: () => hacknet.purchaseNode() !== -1 } : null;
    if (count === 0) return server;

    const stats = Array.from({ length: count }, (_, node) => hacknet.getNodeStats(node));
    const upgrade = bestUpgrade(ns, flags, stats);
    if (!server) return upgrade;

    server.paybackHours = serverPaybackHours(serverCost, stats, flags);

    return !upgrade || server.paybackHours <= upgrade.paybackHours ? server : upgrade;
}

/**
 * Hours for a new server to pay for itself, assuming it ends up producing what your average server does and that
 * getting it there costs --server-overhead times its price.
 * @param {number} cost
 * @param {HacknetNodeStats[]} stats
 * @param {Record<string, any>} flags
 */
function serverPaybackHours(cost, stats, flags) {
    const averageIncome = incomePerSecond(stats, flags) / stats.length;

    return averageIncome > 0 ? cost * flags["server-overhead"] / averageIncome / 3600 : Infinity;
}

/**
 * The upgrade that pays itself back soonest, or null when none brings any production.
 * @param {NS} ns
 * @param {Record<string, any>} flags
 * @param {HacknetNodeStats[]} stats
 * @returns {Option | null}
 */
function bestUpgrade(ns, flags, stats) {
    const hacknet = ns.hacknet;
    const budget = upgradeBudget(ns, flags);
    const candidates = [];

    stats.forEach((node, index) => {
        candidates.push(
            candidate("level", hacknet.getLevelUpgradeCost(index, 1), node.production / node.level, flags, budget, () => hacknet.upgradeLevel(index, 1)),
            candidate("ram", hacknet.getRamUpgradeCost(index, 1), node.production * (RAM_BONUS_BASE - 1), flags, budget, () => hacknet.upgradeRam(index, 1)),
            candidate("core", hacknet.getCoreUpgradeCost(index, 1), node.production * (coreFactor(node.cores) - 1), flags, budget, () => hacknet.upgradeCore(index, 1)),
        );
    });

    return candidates.filter(option => option !== null).sort((a, b) => a.paybackHours - b.paybackHours)[0] || null;
}

/**
 * @param {string} kind
 * @param {number} cost
 * @param {number} extraHashesPerSecond
 * @param {Record<string, any>} flags
 * @param {number} budget
 * @param {() => boolean} buy
 * @returns {Option | null}
 */
function candidate(kind, cost, extraHashesPerSecond, flags, budget, buy) {
    if (!Number.isFinite(cost) || cost <= 0 || !(extraHashesPerSecond > 0)) return null;

    return { kind, cost, paybackHours: cost / (extraHashesPerSecond * flags["hash-value"]) / 3600, budget, buy };
}

/** @param {number} cores */
function coreFactor(cores) {
    return (1 + cores / 5) / (1 + (cores - 1) / 5);
}

/**
 * What your servers earn per second if every hash is sold at --hash-value.
 * @param {HacknetNodeStats[]} stats
 * @param {Record<string, any>} flags
 */
function incomePerSecond(stats, flags) {
    return stats.reduce((sum, node) => sum + node.production, 0) * flags["hash-value"];
}

/**
 * Hash capacity has to be at least the price of the upgrade being bought, or the hashes can never be spent. When the
 * hashes are nearly full and not being spent, extra capacity stops production being wasted.
 * @param {NS} ns
 * @param {Record<string, any>} flags
 * @param {State} state
 */
function ensureCache(ns, flags, state) {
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

    if (cheapest && cheapest.cost <= upgradeBudget(ns, flags) && hacknet.upgradeCache(cheapest.node, 1)) state.bought.cache++;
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

/**
 * @param {NS} ns
 * @param {Record<string, any>} flags
 * @param {State} state
 */
function statusLine(ns, flags, state) {
    const hacknet = ns.hacknet;
    const stats = Array.from({ length: hacknet.numNodes() }, (_, node) => hacknet.getNodeStats(node));
    const rate = stats.reduce((sum, node) => sum + node.production, 0);
    const nextServer = hacknet.getPurchaseNodeCost();
    const bought = Object.entries(state.bought).filter(([, count]) => count > 0).map(([kind, count]) => `${count} ${kind}`).join(", ") || "nothing";

    return `${stats.length} servers | ${rate.toFixed(3)} hashes/s (about $${Math.round(rate * flags["hash-value"]).toLocaleString("en-US")}/s) | `
        + `hashes ${hacknet.numHashes().toFixed(1)}/${hacknet.hashCapacity().toFixed(0)} | next server $${Number.isFinite(nextServer) ? Math.round(nextServer).toLocaleString("en-US") : "n/a"} | bought so far: ${bought}`;
}
