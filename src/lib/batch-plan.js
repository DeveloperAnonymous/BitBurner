/**
 * Pure batch planning math for propagate.js. No ns calls, so it adds no RAM and runs in node for checks.
 *
 * @typedef {{
 *   name: string, maxMoney: number, hackFraction: number, chance: number, growLog: number,
 *   hackMs: number, growMs: number, weakenMs: number, minSecurity: number, requiredLevel: number
 * }} TargetStats values at minimum security; hackFraction and growLog are per thread
 * @typedef {{ hackRam: number, growRam: number, weakenRam: number }} ScriptRam
 * @typedef {{ hackThreads: number, hackWeakenThreads: number, growThreads: number, growWeakenThreads: number }} BatchThreads
 * @typedef {{ target: TargetStats, threads: BatchThreads, intervalMs: number, moneyPerSecond: number, averageRam: number }} TargetPlan
 * @typedef {{ strideMs: number, leadMs: number, maxConcurrentBatches: number }} Pacing
 * @typedef {{ scriptRam: ScriptRam, pacing: Pacing }} Costs
 */

export const MAX_STOLEN_FRACTION = 0.9;
export const GROW_SAFETY = 1.1;
export const HACK_SECURITY_PER_THREAD = 0.002;
export const GROW_SECURITY_PER_THREAD = 0.004;
export const WEAKEN_PER_THREAD = 0.05;

const HACK_STEP_GROWTH = 1.05;
const BISECTION_STEPS = 60;
const DIFFICULTY_PER_LEVEL_SECURITY = 2.5;
const DIFFICULTY_BASE = 500;

/**
 * @param {TargetStats} target
 * @param {number} hackThreads
 * @returns {BatchThreads}
 */
export function batchThreads(target, hackThreads) {
    const growThreads = Math.ceil(Math.log(1 / (1 - stolenFraction(target, hackThreads))) / target.growLog * GROW_SAFETY);

    return {
        hackThreads,
        hackWeakenThreads: Math.ceil(hackThreads * HACK_SECURITY_PER_THREAD / WEAKEN_PER_THREAD),
        growThreads,
        growWeakenThreads: Math.ceil(growThreads * GROW_SECURITY_PER_THREAD / WEAKEN_PER_THREAD),
    };
}

/**
 * @param {TargetStats} target
 * @param {number} hackThreads
 */
export function stolenFraction(target, hackThreads) {
    return Math.min(target.hackFraction * hackThreads, MAX_STOLEN_FRACTION);
}

/**
 * Hack threads that steal at most MAX_STOLEN_FRACTION, at least one.
 * @param {number} hackFraction
 */
export function maxHackThreads(hackFraction) {
    return Math.max(1, Math.floor(MAX_STOLEN_FRACTION / hackFraction));
}

/**
 * Security a batch adds before its weakens land.
 * @param {BatchThreads} threads
 */
export function batchSecurityRise(threads) {
    return threads.hackThreads * HACK_SECURITY_PER_THREAD + threads.growThreads * GROW_SECURITY_PER_THREAD;
}

/**
 * How much longer a job takes when it starts at securityRise above minimum security.
 * @param {TargetStats} target
 * @param {number} securityRise
 */
export function durationFactor(target, securityRise) {
    return difficulty(target, target.minSecurity + securityRise) / difficulty(target, target.minSecurity);
}

/**
 * Hack, grow and weaken times scale with this.
 * @param {{ requiredLevel: number }} target
 * @param {number} security
 */
export function difficulty(target, security) {
    return DIFFICULTY_PER_LEVEL_SECURITY * target.requiredLevel * security + DIFFICULTY_BASE;
}

/**
 * RAM held by one batch over its life, in GB times ms. Each job runs from its launch, the pacing lead plus its
 * worst-case slowdown before it is needed, until it lands.
 * @param {TargetStats} target
 * @param {BatchThreads} threads
 * @param {Costs} costs
 */
export function batchRamMs(target, threads, costs) {
    const { scriptRam, pacing } = costs;
    const factor = durationFactor(target, batchSecurityRise(threads));
    const held = (/** @type {number} */ ms) => ms * factor + pacing.leadMs;
    const weakenThreads = threads.hackWeakenThreads + threads.growWeakenThreads;

    return threads.hackThreads * scriptRam.hackRam * held(target.hackMs)
        + threads.growThreads * scriptRam.growRam * held(target.growMs)
        + weakenThreads * scriptRam.weakenRam * held(target.weakenMs);
}

/**
 * RAM held just before a batch lands, when all four of its jobs run.
 * @param {BatchThreads} threads
 * @param {ScriptRam} scriptRam
 */
function batchPeakRam(threads, scriptRam) {
    const weakenThreads = threads.hackWeakenThreads + threads.growWeakenThreads;

    return threads.hackThreads * scriptRam.hackRam + threads.growThreads * scriptRam.growRam + weakenThreads * scriptRam.weakenRam;
}

/**
 * @param {TargetStats} target
 * @param {number} hackThreads
 */
export function expectedMoneyPerBatch(target, hackThreads) {
    return target.maxMoney * stolenFraction(target, hackThreads) * target.chance;
}

/**
 * Splits ramBudget across targets to earn the most money per second. Each target lands one batch every intervalMs,
 * no faster than its pacing allows. Solved with a Lagrange multiplier on RAM: every target picks the batch size
 * worth most at that RAM price, and the price is bisected until the plan fits. Batch sizes whose four jobs do not
 * fit in ramBudget together are left out: stretching the interval lowers their average RAM, never their peak.
 * @param {TargetStats[]} targets
 * @param {number} ramBudget
 * @param {Costs} costs
 * @returns {TargetPlan[]} best earners first
 */
export function planTargets(targets, ramBudget, costs) {
    const options = targets.map(target => batchOptions(target, costs).filter(option => option.peakRam <= ramBudget));
    let cheap = 0;
    let dear = Math.max(...options.flat().map(option => option.money / option.ramMs), 0);
    if (dear === 0) return [];

    for (let step = 0; step < BISECTION_STEPS; step++) {
        const price = (cheap + dear) / 2;
        if (totalRam(pickAll(options, price)) > ramBudget) cheap = price;
        else dear = price;
    }

    const picks = withLeftoverSpent(pickAll(options, dear), pickAll(options, cheap), ramBudget - totalRam(pickAll(options, dear)));

    return picks
        .map(pick => toPlan(pick))
        .sort((a, b) => b.moneyPerSecond - a.moneyPerSecond);
}

/**
 * @typedef {{ target: TargetStats, threads: BatchThreads, money: number, ramMs: number, peakRam: number, intervalMs: number }} BatchOption
 */

/**
 * @param {TargetStats} target
 * @param {Costs} costs
 * @returns {BatchOption[]}
 */
function batchOptions(target, costs) {
    const intervalMs = Math.max(costs.pacing.strideMs, target.weakenMs / costs.pacing.maxConcurrentBatches);
    const largest = maxHackThreads(target.hackFraction);
    /** @type {BatchOption[]} */
    const options = [];

    for (let hackThreads = 1; hackThreads <= largest; hackThreads = nextHackThreads(hackThreads, largest)) {
        const threads = batchThreads(target, hackThreads);
        options.push({
            target,
            threads,
            money: expectedMoneyPerBatch(target, hackThreads),
            ramMs: batchRamMs(target, threads, costs),
            peakRam: batchPeakRam(threads, costs.scriptRam),
            intervalMs,
        });
    }

    return options;
}

/**
 * @param {number} hackThreads
 * @param {number} largest
 */
function nextHackThreads(hackThreads, largest) {
    const next = Math.max(hackThreads + 1, Math.floor(hackThreads * HACK_STEP_GROWTH));
    if (hackThreads < largest && next > largest) return largest;

    return next;
}

/**
 * For each target, the batch size that earns most above its RAM cost at this price, if any earns more than it costs.
 * @param {BatchOption[][]} options
 * @param {number} price money per GB ms
 * @returns {BatchOption[]}
 */
function pickAll(options, price) {
    return options.map(targetOptions => bestAtPrice(targetOptions, price)).filter(pick => pick !== null);
}

/**
 * @param {BatchOption[]} targetOptions
 * @param {number} price
 * @returns {BatchOption | null}
 */
function bestAtPrice(targetOptions, price) {
    let best = null;
    let bestSurplus = 0;

    for (const option of targetOptions) {
        const surplus = option.money - price * option.ramMs;
        if (surplus > bestSurplus) {
            best = option;
            bestSurplus = surplus;
        }
    }

    return best;
}

/**
 * The bisection leaves RAM unspent where one target sits between two batch sizes. Moves the single target that
 * gains most to its next batch size, landing it only as often as the leftover RAM pays for.
 * @param {BatchOption[]} picks plan that fits
 * @param {BatchOption[]} biggerPicks plan just over budget
 * @param {number} leftover
 * @returns {BatchOption[]}
 */
function withLeftoverSpent(picks, biggerPicks, leftover) {
    const current = new Map(picks.map(pick => [pick.target.name, pick]));
    let best = null;
    let bestGain = 0;

    for (const bigger of biggerPicks) {
        const now = current.get(bigger.target.name);
        const ram = (now === undefined ? 0 : now.ramMs / now.intervalMs) + leftover;
        const upgraded = { ...bigger, intervalMs: Math.max(bigger.intervalMs, bigger.ramMs / ram) };
        const gain = upgraded.money / upgraded.intervalMs - (now === undefined ? 0 : now.money / now.intervalMs);
        if (gain > bestGain) {
            best = upgraded;
            bestGain = gain;
        }
    }

    if (best === null) return picks;

    const upgradedName = best.target.name;

    return [...picks.filter(pick => pick.target.name !== upgradedName), best];
}

/** @param {BatchOption[]} picks */
function totalRam(picks) {
    return picks.reduce((total, pick) => total + pick.ramMs / pick.intervalMs, 0);
}

/**
 * @param {BatchOption} pick
 * @returns {TargetPlan}
 */
function toPlan(pick) {
    return {
        target: pick.target,
        threads: pick.threads,
        intervalMs: pick.intervalMs,
        moneyPerSecond: pick.money / pick.intervalMs * 1000,
        averageRam: pick.ramMs / pick.intervalMs,
    };
}
