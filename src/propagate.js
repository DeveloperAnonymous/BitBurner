import { reportFailure } from "/lib/report.js";
import { SHARE_MANAGER_SCRIPT, SHARE_SCRIPT, shareReserve, shareThreads } from "/lib/share-reserve.js";
import { GROW_SAFETY, GROW_SECURITY_PER_THREAD, WEAKEN_PER_THREAD, batchSecurityRise, difficulty, durationFactor, planTargets, stolenFraction } from "/lib/batch-plan.js";

const HACK_SCRIPT = "/batch/hack.js";
const GROW_SCRIPT = "/batch/grow.js";
const WEAKEN_SCRIPT = "/batch/weaken.js";
const BATCH_SCRIPTS = [HACK_SCRIPT, GROW_SCRIPT, WEAKEN_SCRIPT];
const REPORT_PORT = 12;
const EMPTY_PORT = "NULL PORT DATA";

const SPACER_MS = 100;
const TICK_MS = 100;
const LEAD_MS = 300;
const REPLAN_MS = 10000;
const STATUS_MS = 60000;
const IDLE_WAIT_MS = 30000;
const PREP_SETTLE_MS = 1000;
const PACING = { strideMs: 4 * SPACER_MS, leadMs: LEAD_MS + TICK_MS, maxConcurrentBatches: 250 };
const SECURITY_TOLERANCE = 0.05;
const MONEY_TOLERANCE = 0.99;
const DRIFT_MONEY_FRACTION = 0.9;
const DRIFT_SECURITY_SLACK = 1;
const PREP_SHARE = 0.25;
const MIN_PREP_GAIN = 1.25;
const PREP_HORIZON_MS = 2 * 60 * 60 * 1000;
const MIN_MONEY_FOR_GROWTH = 1;
const HOME_RESERVE_FRACTION = 0.25;
const GROWTH_LOG_CAP = 0.00349388925425578;
const GROWTH_BASE_INCREMENT = 0.03;
// scan can list the TOR darkweb node, and the getServer* functions throw on darknet servers.
const DARKNET_HOSTS = new Set(["darkweb"]);

/** @type {[string, (ns: NS, host: string) => boolean][]} */
const CRACKERS = [
    ["BruteSSH.exe", (ns, host) => ns.brutessh(host)],
    ["FTPCrack.exe", (ns, host) => ns.ftpcrack(host)],
    ["relaySMTP.exe", (ns, host) => ns.relaysmtp(host)],
    ["HTTPWorm.exe", (ns, host) => ns.httpworm(host)],
    ["SQLInject.exe", (ns, host) => ns.sqlinject(host)],
];

/**
 * @typedef {import("/lib/batch-plan.js").TargetStats} TargetStats
 * @typedef {import("/lib/batch-plan.js").TargetPlan} TargetPlan
 * @typedef {import("/lib/batch-plan.js").ScriptRam} ScriptRam
 * @typedef {{ cancelled: boolean, started: boolean, jobs: PendingJob[] }} BatchRecord
 * @typedef {{ script: string, ramPerThread: number, threads: number, landAt: number, launchAt: number, target: string, batch: BatchRecord }} PendingJob
 * @typedef {{ mode: "prep" | "batch" | "drain", nextLandAt: number, busyUntil: number, prepRam: number, securityRise: number, stolen: number }} TargetState
 * securityRise and stolen are the largest of any batch queued since batching began
 * @typedef {{ ram: number, endsAt: number }} HeldRam
 * @typedef {{ stolen: number, hacks: number, late: Map<string, number>, cancelled: Map<string, number>, since: number }} Tally
 * @typedef {{
 *   scriptRam: ScriptRam, shareThreadRam: number, homeRamLimit: number, hosts: string[], reserves: Map<string, number>,
 *   plans: Map<string, TargetPlan>, prepTargets: string[], prepBudget: number, states: Map<string, TargetState>,
 *   pending: PendingJob[], held: HeldRam[], tally: Tally, jobCounter: number
 * }} Batcher
 */

/**
 * Usage: run propagate.js [homeRamLimitGb]. homeRamLimitGb caps the RAM the batch jobs hold on home; without it
 * they may fill everything outside HOME_RESERVE_FRACTION.
 * @param {NS} ns
 */
export async function main(ns) {
    ns.disableLog("ALL");

    const [homeRamLimit = Infinity] = ns.args;
    if (typeof homeRamLimit !== "number" || !(homeRamLimit >= 0)) {
        ns.tprint(`propagate.js takes an optional home RAM limit in GB, got ${JSON.stringify(ns.args)}`);

        return;
    }

    let scriptRam = readScriptRam(ns);
    while (scriptRam === null) {
        await ns.sleep(IDLE_WAIT_MS);
        scriptRam = readScriptRam(ns);
    }

    ns.port.clear(REPORT_PORT);
    const batcher = newBatcher({ scriptRam, shareThreadRam: ns.getScriptRam(SHARE_SCRIPT, "home"), homeRamLimit });
    let nextReplanAt = 0;
    let nextStatusAt = Date.now() + STATUS_MS;

    while (true) {
        const now = Date.now();
        drainReports(ns, batcher.tally);

        if (now >= nextReplanAt) {
            replan(ns, batcher);
            nextReplanAt = now + REPLAN_MS;
        }

        advanceTargets(ns, batcher);
        launchDueJobs(ns, batcher);

        if (now >= nextStatusAt) {
            printStatus(ns, batcher);
            nextStatusAt = now + STATUS_MS;
        }

        await ns.sleep(TICK_MS);
    }
}

/**
 * @param {{ scriptRam: ScriptRam, shareThreadRam: number, homeRamLimit: number }} settings
 * @returns {Batcher}
 */
function newBatcher(settings) {
    return {
        ...settings,
        hosts: [],
        reserves: new Map(),
        plans: new Map(),
        prepTargets: [],
        prepBudget: 0,
        states: new Map(),
        pending: [],
        held: [],
        tally: { stolen: 0, hacks: 0, late: new Map(), cancelled: new Map(), since: Date.now() },
        jobCounter: 0,
    };
}

/**
 * @param {NS} ns
 * @returns {ScriptRam | null} null while batch scripts are missing on home
 */
function readScriptRam(ns) {
    const ramByScript = new Map(BATCH_SCRIPTS.map(script => [script, ns.getScriptRam(script, "home")]));
    const missing = BATCH_SCRIPTS.filter(script => ramByScript.get(script) === 0);
    if (missing.length > 0) {
        reportFailure(ns, `Batch scripts missing on home: ${missing.join(", ")}. Sync them; retrying.`);

        return null;
    }

    return {
        hackRam: /** @type {number} */ (ramByScript.get(HACK_SCRIPT)),
        growRam: /** @type {number} */ (ramByScript.get(GROW_SCRIPT)),
        weakenRam: /** @type {number} */ (ramByScript.get(WEAKEN_SCRIPT)),
    };
}

/**
 * @param {NS} ns
 * @param {Tally} tally
 */
function drainReports(ns, tally) {
    for (let entry = ns.port.read(REPORT_PORT); entry !== EMPTY_PORT; entry = ns.port.read(REPORT_PORT)) {
        if (entry.kind === "hack") {
            tally.stolen += entry.money;
            tally.hacks++;
            continue;
        }

        countByScript(tally.late, entry.script);
    }
}

/**
 * @param {Map<string, number>} counts
 * @param {string} script
 */
function countByScript(counts, script) {
    counts.set(script, (counts.get(script) ?? 0) + 1);
}

/**
 * Refreshes the network, measures every target and splits the RAM budget. Batches run only on ready targets.
 * The ideal plan values each unready target by the share of PREP_HORIZON_MS left after prepping it. When it earns
 * MIN_PREP_GAIN times what ready targets alone earn, the targets it wants that still need prepping get PREP_SHARE
 * of the budget, so income from ready targets goes on while the next ones prep. With nothing ready, prepping gets
 * everything.
 * @param {NS} ns
 * @param {Batcher} batcher
 */
function replan(ns, batcher) {
    const now = Date.now();
    const servers = scanNetwork(ns);
    rootAll(ns, servers);
    batcher.hosts = copyBatchScripts(ns, workerHosts(ns, servers));
    batcher.reserves = unclaimedShareReserves(ns, batcher.hosts, batcher.shareThreadRam);
    batcher.held = batcher.held.filter(held => held.endsAt > now);

    const budget = batchBudget(ns, batcher);
    const targets = measureTargets(ns, servers);
    const readyTargets = targets.filter(stats => isReady(ns, batcher, stats.name));
    const costs = { scriptRam: batcher.scriptRam, pacing: PACING };
    const prepRamIfChosen = prepBudget(budget, 1, readyTargets.length);
    const discounted = targets.map(stats => readyTargets.includes(stats) ? stats : discountByPrepTime(ns, costs.scriptRam, stats, prepRamIfChosen));
    const ideal = planTargets(discounted, budget, costs);
    const readyOnly = planTargets(readyTargets, budget - prepRamInUse(batcher), costs);
    const isWorthPrepping = totalIncome(ideal) >= totalIncome(readyOnly) * MIN_PREP_GAIN;
    const unready = ideal.map(plan => plan.target.name).filter(target => !readyTargets.some(stats => stats.name === target));
    batcher.prepTargets = isWorthPrepping ? unready : [];
    batcher.prepBudget = prepBudget(budget, batcher.prepTargets.length, readyTargets.length);

    const plans = batcher.prepBudget === 0 ? readyOnly : planTargets(readyTargets, budget - Math.max(batcher.prepBudget, prepRamInUse(batcher)), costs);
    batcher.plans = new Map(plans.map(plan => [plan.target.name, plan]));
    if (plans.length === 0 && batcher.prepTargets.length === 0) reportFailure(ns, `no target has a batch that fits in ${ns.format.ram(budget)}; waiting for more RAM`);

    for (const [target, state] of batcher.states) {
        if (state.mode === "batch" && (!batcher.plans.has(target) || hasDrifted(ns, target, state))) {
            batcher.states.set(target, { ...state, mode: "drain", busyUntil: state.nextLandAt + PREP_SETTLE_MS });
        }
    }
}

/**
 * The target with its money scaled to the part of PREP_HORIZON_MS left once prepping it with prepRam is done.
 * @param {NS} ns
 * @param {ScriptRam} scriptRam
 * @param {TargetStats} stats
 * @param {number} prepRam
 * @returns {TargetStats}
 */
function discountByPrepTime(ns, scriptRam, stats, prepRam) {
    const prepMs = prepRamMs(ns, scriptRam, stats) / Math.max(prepRam, 1) + stats.weakenMs;
    const horizonLeft = Math.max(0, PREP_HORIZON_MS - prepMs) / PREP_HORIZON_MS;

    return { ...stats, maxMoney: stats.maxMoney * horizonLeft };
}

/**
 * RAM times ms to weaken a target to minimum security and grow it to max money, at minimum-security speed.
 * @param {NS} ns
 * @param {ScriptRam} scriptRam
 * @param {TargetStats} stats
 */
function prepRamMs(ns, scriptRam, stats) {
    const money = Math.max(ns.getServerMoneyAvailable(stats.name), MIN_MONEY_FOR_GROWTH);
    const growThreads = Math.log(Math.max(1, stats.maxMoney / money)) / stats.growLog * GROW_SAFETY;
    const excessSecurity = ns.getServerSecurityLevel(stats.name) - stats.minSecurity;
    const weakenThreads = (excessSecurity + growThreads * GROW_SECURITY_PER_THREAD) / WEAKEN_PER_THREAD;

    return growThreads * scriptRam.growRam * stats.growMs + weakenThreads * scriptRam.weakenRam * stats.weakenMs;
}

/** @param {TargetPlan[]} plans */
function totalIncome(plans) {
    return plans.reduce((total, plan) => total + plan.moneyPerSecond, 0);
}

/**
 * @param {number} budget
 * @param {number} prepCount
 * @param {number} readyCount
 */
function prepBudget(budget, prepCount, readyCount) {
    if (prepCount === 0) return 0;
    if (readyCount === 0) return budget;

    return budget * PREP_SHARE;
}

/**
 * Batching now, or prepped and not still settling from a prep or drain.
 * @param {NS} ns
 * @param {Batcher} batcher
 * @param {string} target
 */
function isReady(ns, batcher, target) {
    const state = batcher.states.get(target);
    if (state !== undefined) return state.mode === "batch";

    return isPrepped(ns, target);
}

/**
 * Security or money outside what the biggest batch in flight can explain: stop and re-prep.
 * @param {NS} ns
 * @param {string} target
 * @param {TargetState} state
 */
function hasDrifted(ns, target, state) {
    const lowestMoney = ns.getServerMaxMoney(target) * (1 - state.stolen) * DRIFT_MONEY_FRACTION;
    const isTooInsecure = ns.getServerSecurityLevel(target) > ns.getServerMinSecurityLevel(target) + state.securityRise + DRIFT_SECURITY_SLACK;
    const isTooPoor = ns.getServerMoneyAvailable(target) < lowestMoney;

    return isTooInsecure || isTooPoor;
}

/**
 * @param {NS} ns
 * @param {Batcher} batcher
 */
function advanceTargets(ns, batcher) {
    const now = Date.now();
    for (const [target, state] of [...batcher.states]) {
        if (state.mode !== "batch" && now >= state.busyUntil) batcher.states.delete(target);
    }

    for (const plan of batcher.plans.values()) {
        const target = plan.target.name;
        const state = batcher.states.get(target);
        if (state?.mode === "batch") {
            scheduleBatches(batcher, plan, state);
            continue;
        }

        if (state === undefined && isPrepped(ns, target)) batcher.states.set(target, { mode: "batch", nextLandAt: 0, busyUntil: 0, prepRam: 0, securityRise: 0, stolen: 0 });
    }

    const waiting = batcher.prepTargets.filter(target => !batcher.states.has(target));
    for (const target of waiting) launchPrep(ns, batcher, target);
}

/** @param {Batcher} batcher */
function unusedPrepBudget(batcher) {
    return Math.max(0, batcher.prepBudget - prepRamInUse(batcher));
}

/** @param {Batcher} batcher */
function prepRamInUse(batcher) {
    return [...batcher.states.values()].reduce((total, state) => total + (state.mode === "prep" ? state.prepRam : 0), 0);
}

/**
 * Queues every batch whose first job must launch before the next tick, one landing every plan interval.
 * @param {Batcher} batcher
 * @param {TargetPlan} plan
 * @param {TargetState} state
 */
function scheduleBatches(batcher, plan, state) {
    state.securityRise = Math.max(state.securityRise, batchSecurityRise(plan.threads));
    state.stolen = Math.max(state.stolen, stolenFraction(plan.target, plan.threads.hackThreads));

    const factor = durationFactor(plan.target, state.securityRise);
    const firstPossibleLanding = Date.now() + plan.target.weakenMs * factor + LEAD_MS;
    if (state.nextLandAt < firstPossibleLanding) state.nextLandAt = firstPossibleLanding;

    while (state.nextLandAt <= firstPossibleLanding + TICK_MS) {
        batcher.pending.push(...batchJobs(batcher.scriptRam, plan, { landAt: state.nextLandAt, factor }));
        state.nextLandAt += plan.intervalMs;
    }

    batcher.pending.sort((a, b) => a.launchAt - b.launchAt);
}

/**
 * Hack, weaken, grow, weaken land SPACER_MS apart from slot.landAt. Each launches LEAD_MS before its start at
 * slot.factor times its minimum-security duration.
 * @param {ScriptRam} scriptRam
 * @param {TargetPlan} plan
 * @param {{ landAt: number, factor: number }} slot
 * @returns {PendingJob[]}
 */
function batchJobs(scriptRam, plan, slot) {
    const { target, threads } = plan;
    /** @type {BatchRecord} */
    const batch = { cancelled: false, started: false, jobs: [] };
    /** @param {{ script: string, ramPerThread: number, threads: number, landAt: number, durationMs: number }} spec */
    const job = spec => ({
        script: spec.script,
        ramPerThread: spec.ramPerThread,
        threads: spec.threads,
        landAt: spec.landAt,
        launchAt: spec.landAt - spec.durationMs * slot.factor - LEAD_MS,
        target: target.name,
        batch,
    });

    batch.jobs = [
        job({ script: HACK_SCRIPT, ramPerThread: scriptRam.hackRam, threads: threads.hackThreads, landAt: slot.landAt, durationMs: target.hackMs }),
        job({ script: WEAKEN_SCRIPT, ramPerThread: scriptRam.weakenRam, threads: threads.hackWeakenThreads, landAt: slot.landAt + SPACER_MS, durationMs: target.weakenMs }),
        job({ script: GROW_SCRIPT, ramPerThread: scriptRam.growRam, threads: threads.growThreads, landAt: slot.landAt + 2 * SPACER_MS, durationMs: target.growMs }),
        job({ script: WEAKEN_SCRIPT, ramPerThread: scriptRam.weakenRam, threads: threads.growWeakenThreads, landAt: slot.landAt + 3 * SPACER_MS, durationMs: target.weakenMs }),
    ];

    return batch.jobs;
}

/**
 * Starts queued jobs that are due. A batch starts only if RAM is expected to be free for each of its jobs when
 * that job launches, and a job that does not fit cancels the rest of its batch, so no hack lands without the grow
 * and weakens that undo it.
 * @param {NS} ns
 * @param {Batcher} batcher
 */
function launchDueJobs(ns, batcher) {
    const now = Date.now();
    const dueCount = batcher.pending.findIndex(job => job.launchAt > now);
    const due = batcher.pending.splice(0, dueCount === -1 ? batcher.pending.length : dueCount);
    const free = freeRamByHost(ns, batcher);

    for (const job of due) {
        if (job.batch.cancelled) continue;

        const parts = job.batch.started || hasRoomLater(batcher, free, job.batch) ? splitAcrossHosts(free, job.threads, job.ramPerThread) : null;
        job.batch.started = true;
        if (parts === null) {
            job.batch.cancelled = true;
            countByScript(batcher.tally.cancelled, job.script);
            continue;
        }

        for (const part of parts) startJob(ns, batcher, { job, ...part });
    }
}

/**
 * Projects free RAM at each launch of the batch: RAM free now, plus RAM our jobs release by then, minus RAM other
 * queued jobs claim by then. Slivers on hosts are ignored, so it errs on the side of starting.
 * @param {Batcher} batcher
 * @param {Map<string, number>} free
 * @param {BatchRecord} batch
 */
function hasRoomLater(batcher, free, batch) {
    const now = Date.now();
    const freeNow = placeableRam(free, largestThreadRam(batcher.scriptRam));
    const ownJobs = [...batch.jobs].sort((a, b) => a.launchAt - b.launchAt);
    let ownClaimed = 0;

    for (const job of ownJobs) {
        ownClaimed += jobRam(job);
        const released = heldRam(batcher.held.filter(held => held.endsAt > now && held.endsAt <= job.launchAt));
        const claimedByOthers = batcher.pending
            .filter(other => other.batch !== batch && !other.batch.cancelled && other.launchAt <= job.launchAt)
            .reduce((total, other) => total + jobRam(other), 0);
        if (freeNow + released - claimedByOthers < ownClaimed) return false;
    }

    return true;
}

/** @param {PendingJob} job */
function jobRam(job) {
    return job.threads * job.ramPerThread;
}

/**
 * @param {NS} ns
 * @param {Batcher} batcher
 * @param {{ job: PendingJob, host: string, threads: number }} placement
 */
function startJob(ns, batcher, placement) {
    const { job, host, threads } = placement;
    const pid = ns.exec(job.script, host, threads, job.target, job.landAt, batcher.jobCounter++);
    if (pid === 0) {
        reportFailure(ns, `${job.script} x${threads} on ${host} did not start`);
        job.batch.cancelled = true;

        return;
    }

    batcher.held.push({ ram: threads * job.ramPerThread, endsAt: job.landAt });
}

/**
 * Weakens to minimum security and grows to max money, landing weaken, grow, weaken, within the unused prep budget.
 * @param {NS} ns
 * @param {Batcher} batcher
 * @param {string} target
 */
function launchPrep(ns, batcher, target) {
    const now = Date.now();
    const free = freeRamByHost(ns, batcher);
    const prepRam = largestThreadRam(batcher.scriptRam);
    const capacity = Math.min(threadCapacity(free, prepRam), Math.floor(unusedPrepBudget(batcher) / prepRam));
    const threads = prepThreads(ns, target, capacity);
    const landAt = now + ns.getWeakenTime(target) + LEAD_MS;
    const jobs = [
        { script: WEAKEN_SCRIPT, threads: threads.securityThreads, landAt },
        { script: GROW_SCRIPT, threads: threads.growThreads, landAt: landAt + SPACER_MS },
        { script: WEAKEN_SCRIPT, threads: threads.growWeakenThreads, landAt: landAt + 2 * SPACER_MS },
    ].filter(job => job.threads > 0);
    if (jobs.length === 0) return;

    /** @type {BatchRecord} */
    const batch = { cancelled: false, started: true, jobs: [] };
    for (const job of jobs) {
        const parts = splitAcrossHosts(free, job.threads, prepRam);
        if (parts === null) {
            reportFailure(ns, `Prep of ${target} did not fit in the ${capacity} threads counted as free; retrying`);

            return;
        }

        const pending = { ...job, ramPerThread: prepRam, launchAt: now, target, batch };
        for (const part of parts) startJob(ns, batcher, { job: pending, ...part });
    }

    const prepRamUsed = jobs.reduce((total, job) => total + job.threads * prepRam, 0);
    batcher.states.set(target, { mode: "prep", nextLandAt: 0, busyUntil: landAt + 2 * SPACER_MS + PREP_SETTLE_MS, prepRam: prepRamUsed, securityRise: 0, stolen: 0 });
}

/**
 * @param {NS} ns
 * @param {string} target
 * @param {number} capacity
 */
function prepThreads(ns, target, capacity) {
    const excessSecurity = ns.getServerSecurityLevel(target) - ns.getServerMinSecurityLevel(target);
    const securityThreads = Math.min(capacity, Math.max(0, Math.ceil(excessSecurity / WEAKEN_PER_THREAD)));

    const money = Math.max(ns.getServerMoneyAvailable(target), MIN_MONEY_FOR_GROWTH);
    const growMultiplier = ns.getServerMaxMoney(target) / money;
    const growNeeded = growMultiplier > 1 ? Math.ceil(ns.growthAnalyze(target, growMultiplier) * GROW_SAFETY) : 0;
    const growWeakenRatio = GROW_SECURITY_PER_THREAD / WEAKEN_PER_THREAD;
    const spareThreads = Math.max(0, capacity - securityThreads - 1);
    const growThreads = Math.min(growNeeded, Math.floor(spareThreads / (1 + growWeakenRatio)));

    return { securityThreads, growThreads, growWeakenThreads: Math.ceil(growThreads * growWeakenRatio) };
}

/**
 * @param {NS} ns
 * @param {Batcher} batcher
 */
function printStatus(ns, batcher) {
    const now = Date.now();
    const tally = batcher.tally;
    const seconds = (now - tally.since) / 1000;
    const planned = totalIncome([...batcher.plans.values()]);
    const late = describeCounts(tally.late);
    const cancelled = describeCounts(tally.cancelled);
    const batching = [...batcher.states].filter(([, state]) => state.mode === "batch").map(([target]) => target);
    const prepping = [...batcher.states].filter(([, state]) => state.mode === "prep").map(([target]) => target);
    const waiting = batcher.prepTargets.filter(target => !batcher.states.has(target));

    ns.print(`Earned ${ns.format.number(tally.stolen / seconds)}/s over ${ns.format.time(now - tally.since)} (${tally.hacks} hacks), planned ${ns.format.number(planned)}/s`);
    ns.print(`  batching: ${batching.join(", ") || "none"} | prepping: ${prepping.join(", ") || "none"} | to prep: ${waiting.join(", ") || "none"} | prep budget ${ns.format.ram(batcher.prepBudget)}`);
    ns.print(`  late: ${late} | batches cancelled at: ${cancelled} | RAM held ${ns.format.ram(heldRam(batcher.held.filter(held => held.endsAt > now)))}`);
    for (const plan of batcher.plans.values()) {
        ns.print(`  ${plan.target.name}: ${plan.threads.hackThreads} hack threads every ${Math.round(plan.intervalMs)}ms, ${ns.format.number(plan.moneyPerSecond)}/s, ${ns.format.ram(plan.averageRam)}`);
    }
}

/** @param {Map<string, number>} counts */
function describeCounts(counts) {
    return [...counts].map(([script, count]) => `${count} ${script}`).join(", ") || "none";
}

/**
 * RAM our batches may use: every host's whole threads, less other scripts and unclaimed share reserves, and on
 * home no more than the home RAM limit.
 * @param {NS} ns
 * @param {Batcher} batcher
 */
function batchBudget(ns, batcher) {
    const threadRam = largestThreadRam(batcher.scriptRam);

    return batcher.hosts.reduce((total, host) => {
        const room = usableRam(ns, host) - (batcher.reserves.get(host) ?? 0) - scriptsRam(ns, host, process => !isBatchScript(process));
        const allowed = Math.min(room, batchRamLimit(batcher, host));

        return total + Math.floor(Math.max(0, allowed) / threadRam) * threadRam;
    }, 0);
}

/**
 * @param {Batcher} batcher
 * @param {string} host
 */
function batchRamLimit(batcher, host) {
    return host === "home" ? batcher.homeRamLimit : Infinity;
}

/**
 * @param {NS} ns
 * @param {string} host
 * @param {(process: ProcessInfo) => boolean} isCounted
 */
function scriptsRam(ns, host, isCounted) {
    return ns.ps(host)
        .filter(isCounted)
        .reduce((total, process) => total + ns.getScriptRam(process.filename, host) * process.threads, 0);
}

/** @param {ProcessInfo} process */
function isBatchScript(process) {
    return BATCH_SCRIPTS.includes(`/${process.filename}`);
}

/**
 * Every hackable server with money, with its values at minimum security.
 * @param {NS} ns
 * @param {string[]} servers
 */
function measureTargets(ns, servers) {
    const hackLevel = ns.getHackingLevel();

    return servers
        .filter(server => isHackable(ns, server, hackLevel))
        .map(server => statsAtMinSecurity(ns, server))
        .filter(stats => stats.hackFraction > 0 && stats.chance > 0 && stats.growLog > 0 && Number.isFinite(stats.growLog));
}

/**
 * @param {NS} ns
 * @param {string} server
 * @param {number} hackLevel
 */
function isHackable(ns, server, hackLevel) {
    if (server === "home" || server.startsWith("hacknet-")) return false;
    if (!ns.hasRootAccess(server)) return false;
    if (ns.getServerRequiredHackingLevel(server) > hackLevel) return false;

    return ns.getServerMaxMoney(server) > 0;
}

/**
 * The analyze functions use current security. Each one scales by a known factor to its value at minimum security.
 * @param {NS} ns
 * @param {string} server
 * @returns {Omit<TargetStats, "weight">}
 */
function statsAtMinSecurity(ns, server) {
    const security = ns.getServerSecurityLevel(server);
    const minSecurity = ns.getServerMinSecurityLevel(server);
    const requiredLevel = ns.getServerRequiredHackingLevel(server);
    const shape = { requiredLevel };
    const easier = (100 - minSecurity) / (100 - security);
    const faster = difficulty(shape, minSecurity) / difficulty(shape, security);

    return {
        name: server,
        maxMoney: ns.getServerMaxMoney(server),
        hackFraction: ns.hackAnalyze(server) * easier,
        chance: Math.min(1, ns.hackAnalyzeChance(server) * easier),
        growLog: Math.log(2) / ns.growthAnalyze(server, 2) * growthPerThread(minSecurity) / growthPerThread(security),
        hackMs: ns.getHackTime(server) * faster,
        growMs: ns.getGrowTime(server) * faster,
        weakenMs: ns.getWeakenTime(server) * faster,
        minSecurity,
        requiredLevel,
    };
}

/** @param {number} security */
function growthPerThread(security) {
    return Math.min(Math.log1p(GROWTH_BASE_INCREMENT / security), GROWTH_LOG_CAP);
}

/**
 * @param {NS} ns
 * @returns {string[]}
 */
function scanNetwork(ns) {
    const visited = new Set(["home"]);
    const queue = ["home"];
    while (queue.length > 0) {
        const current = /** @type {string} */ (queue.shift());
        const unvisited = ns.scan(current).filter(neighbor => !visited.has(neighbor) && !DARKNET_HOSTS.has(neighbor));
        for (const neighbor of unvisited) {
            visited.add(neighbor);
            queue.push(neighbor);
        }
    }

    return [...visited];
}

/**
 * @param {NS} ns
 * @param {string[]} servers
 */
function rootAll(ns, servers) {
    const ownedCrackers = CRACKERS.filter(([program]) => ns.fileExists(program, "home"));
    const unrooted = servers.filter(server => server !== "home" && !ns.hasRootAccess(server));
    const crackable = unrooted.filter(server => ns.getServerNumPortsRequired(server) <= ownedCrackers.length);

    for (const server of crackable) {
        for (const [, crack] of ownedCrackers) crack(ns, server);

        if (!ns.nuke(server)) {
            reportFailure(ns, `nuke ${server} failed with ${ownedCrackers.length} port crackers owned`);
            continue;
        }

        ns.print(`Rooted ${server}`);
    }
}

/**
 * @param {NS} ns
 * @param {string[]} servers
 * @returns {string[]}
 */
function workerHosts(ns, servers) {
    return servers.filter(server =>
        !server.startsWith("hacknet-") &&
        ns.hasRootAccess(server) &&
        ns.getServerMaxRam(server) > 0
    );
}

/**
 * @param {NS} ns
 * @param {string[]} hosts
 * @returns {string[]} the hosts that received the batch scripts
 */
function copyBatchScripts(ns, hosts) {
    return hosts.filter(host => {
        if (host === "home") return true;
        if (ns.scp(BATCH_SCRIPTS, host, "home")) return true;

        reportFailure(ns, `scp of batch scripts to ${host} failed; skipping it this pass`);

        return false;
    });
}

/**
 * @param {NS} ns
 * @param {string} target
 */
function isPrepped(ns, target) {
    const isAtMinSecurity = ns.getServerSecurityLevel(target) <= ns.getServerMinSecurityLevel(target) + SECURITY_TOLERANCE;
    const isAtMaxMoney = ns.getServerMoneyAvailable(target) >= ns.getServerMaxMoney(target) * MONEY_TOLERANCE;

    return isAtMinSecurity && isAtMaxMoney;
}

/**
 * The part of each host's share reserve that share threads have not claimed yet. Share reserves only apply while
 * share-manager.js runs, so no RAM sits idle waiting for it.
 * @param {NS} ns
 * @param {string[]} hosts
 * @param {number} shareThreadRam
 * @returns {Map<string, number>}
 */
function unclaimedShareReserves(ns, hosts, shareThreadRam) {
    const isSharing = ns.isRunning(SHARE_MANAGER_SCRIPT, "home");

    return new Map(hosts.map(host => {
        const reserve = isSharing ? shareReserve(host, ns.getServerMaxRam(host)) : 0;

        return [host, reserve > 0 ? Math.max(0, reserve - shareThreads(ns, host) * shareThreadRam) : 0];
    }));
}

/**
 * @param {NS} ns
 * @param {Batcher} batcher
 * @returns {Map<string, number>}
 */
function freeRamByHost(ns, batcher) {
    return new Map(batcher.hosts.map(host => {
        const unclaimedReserve = batcher.reserves.get(host) ?? 0;
        const free = usableRam(ns, host) - ns.getServerUsedRam(host) - unclaimedReserve;

        return [host, Math.max(0, Math.min(free, unusedBatchRamLimit(ns, batcher, host)))];
    }));
}

/**
 * @param {NS} ns
 * @param {Batcher} batcher
 * @param {string} host
 */
function unusedBatchRamLimit(ns, batcher, host) {
    const limit = batchRamLimit(batcher, host);
    if (limit === Infinity) return Infinity;

    return limit - scriptsRam(ns, host, isBatchScript);
}

/**
 * Max RAM, less HOME_RESERVE_FRACTION of home kept free for other scripts.
 * @param {NS} ns
 * @param {string} host
 */
function usableRam(ns, host) {
    const maxRam = ns.getServerMaxRam(host);
    if (host !== "home") return maxRam;

    return maxRam * (1 - HOME_RESERVE_FRACTION);
}

/**
 * Free RAM that whole threads of ramPerThread can use; the slivers left on each host are not counted.
 * @param {Map<string, number>} pool
 * @param {number} ramPerThread
 */
function placeableRam(pool, ramPerThread) {
    return threadCapacity(pool, ramPerThread) * ramPerThread;
}

/** @param {ScriptRam} scriptRam */
function largestThreadRam(scriptRam) {
    return Math.max(scriptRam.hackRam, scriptRam.growRam, scriptRam.weakenRam);
}

/** @param {HeldRam[]} held */
function heldRam(held) {
    return held.reduce((total, entry) => total + entry.ram, 0);
}

/**
 * @param {Map<string, number>} pool
 * @param {number} ramPerThread
 */
function threadCapacity(pool, ramPerThread) {
    return [...pool.values()].reduce((total, free) => total + Math.floor(free / ramPerThread), 0);
}

/**
 * Takes threads from the pool, host by host. Changes the pool only when every thread fits.
 * @param {Map<string, number>} pool
 * @param {number} threads
 * @param {number} ramPerThread
 * @returns {{ host: string, threads: number }[] | null}
 */
function splitAcrossHosts(pool, threads, ramPerThread) {
    /** @type {{ host: string, threads: number }[]} */
    const parts = [];
    let unplaced = threads;

    for (const [host, free] of pool) {
        const fitting = Math.min(unplaced, Math.floor(free / ramPerThread));
        if (fitting === 0) continue;

        parts.push({ host, threads: fitting });
        unplaced -= fitting;
        if (unplaced === 0) break;
    }

    if (unplaced > 0) return null;

    for (const part of parts) pool.set(part.host, /** @type {number} */ (pool.get(part.host)) - part.threads * ramPerThread);

    return parts;
}
