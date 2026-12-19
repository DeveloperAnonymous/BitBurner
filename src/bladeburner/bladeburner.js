import { countableType, loadNames } from "/bladeburner/names.js";

const CONFIG = {
    staminaLow: 0.55,         // start regenerating below this share of max stamina
    staminaOk: 0.9,           // ...and stop at this
    chaosRelease: 0.4,        // stop Diplomacy once chaos falls to this share of the --chaos limit
    minDwellMs: 3000,         // least time on a general action before planning again
    recheckMs: 5000,          // how often to plan again while on a general action (Training etc.)
    fieldHoldMs: 30000,       // let Field Analysis finish before planning again
    planThrottleMs: 3000,     // least time between plans
    emergencyRetryMs: 2000,   // how soon to retry a stamina or chaos action that didn't start
    blackOpEveryMs: 20000,    // how often a plan tries black ops before the earning planner
    skillsEveryMs: 30000,
    skillsRetryMs: 5000,      // how soon to retry the skills helper if it couldn't start (usually not enough free RAM)
    daedalusCheckMs: 60000,
    loopMs: 400,
};

const HELPERS = {
    join: "/bladeburner/bladeburner-join.js",
    skills: "/bladeburner/bladeburner-skills.js",
    start: "/bladeburner/bladeburner-start.js",
    blackOp: "/bladeburner/bladeburner-blackop.js",
    earn: "/bladeburner/bladeburner-earn.js",
};

const IDLE = "Idle";

/**
 * @typedef {{ name: string, lastCount: number | null, pending: boolean, switchedAt: number, lastPlanAt: number, lastBlackOpAt: number,
 *   lastEmergencyAt: number, plan: { stage: string, pid: number } | null, lastSkills: number, lastDaedalus: number,
 *   daedalusNoted: boolean, lastStatus: number }} State
 */

/**
 * Bladeburner conductor. BEST EFFORT: written from memory of the API, not tested in the game.
 * This loop only watches what you're doing, your stamina and your city's chaos, and decides WHEN something has to
 * change. The work of choosing and starting actions is done by short-lived helpers under /bladeburner/, so the heavy
 * calls (odds, action times, reputation, rank, skills) only cost RAM while they run:
 *   bladeburner-start.js    starts one named action (stamina and chaos emergencies)
 *   bladeburner-blackop.js  starts the next Black Op if rank and odds allow
 *   bladeburner-earn.js     picks the best contract/operation, or Field Analysis, or training
 *   bladeburner-skills.js   buys skills, joins the Bladeburner faction
 *   bladeburner-join.js     joins the division at startup
 * Contracts, operations and black ops are only left once a run completes, except for emergencies.
 * Keep every file on home, including names.js.
 *
 * run /bladeburner/bladeburner.js [--daedalus] [--chaos 50] [--min-contract 0.7] [--min-op 0.8] [--min-blackop 0.9] [--debug]
 *   --daedalus  also run the final Black Op (Operation Daedalus), which ENDS THE BITNODE. Off by default.
 *   --debug     the helpers print each action they start to the terminal
 * Needs Bladeburner API access (Source-File 6 or 7, or BitNode 6 or 7) and 100 in each combat stat to join.
 * @param {NS} ns
 */
export async function main(ns) {
    ns.disableLog("ALL");
    const flags = ns.flags([["daedalus", false], ["chaos", 50], ["min-contract", 0.7], ["min-op", 0.8], ["min-blackop", 0.9], ["debug", false]]);

    const names = loadNames(ns);
    if (!names) {
        ns.tprint("bladeburner.js: this version doesn't expose the Bladeburner enums under ns.enums. Use the single-file bladeburner.js instead.");
        return;
    }

    ns.run(HELPERS.join, 1, 0);
    await ns.sleep(1500);
    if (!inBladeburner(ns)) {
        ns.tprint("bladeburner.js: the Bladeburner API isn't usable. Check the output of bladeburner-join.js (needs Source-File 6/7 and 100 in each combat stat).");
        return;
    }

    await run(ns, flags, names);
}

/**
 * @param {NS} ns
 * @param {Record<string, any>} flags
 * @param {import("/bladeburner/names.js").Names} names
 */
async function run(ns, flags, names) {
    const mode = { regen: false, chaos: false };
    /** @type {State} */
    const state = { name: "", lastCount: null, pending: false, switchedAt: 0, lastPlanAt: 0, lastBlackOpAt: 0, lastEmergencyAt: 0, plan: null, lastSkills: 0, lastDaedalus: 0, daedalusNoted: false, lastStatus: 0 };
    let tick = 0;

    while (true) {
        const now = Date.now();
        tick++;

        if (now - state.lastSkills > CONFIG.skillsEveryMs) {
            const started = ns.run(HELPERS.skills, 1, tick) !== 0;
            state.lastSkills = started ? now : now - CONFIG.skillsEveryMs + CONFIG.skillsRetryMs;
        }

        updateModes(ns, flags, mode);
        const currentName = currentActionName(ns);
        observe(ns, names, state, currentName, now);

        if (!advancePlan(ns, flags, names, state, now, tick)) {
            const emergency = emergencyAction(names, mode);
            if (emergency) handleEmergency(ns, flags, names, state, emergency, currentName, now, tick);
            else if (shouldPlan(names, state, currentName, now)) startPlan(ns, flags, names, state, currentName, now, tick);
        }

        noteDaedalus(ns, flags, names, state, now);
        printStatus(ns, state, currentName, now);

        await ns.sleep(CONFIG.loopMs);
    }
}

/** @param {NS} ns */
function inBladeburner(ns) {
    try {
        ns.bladeburner.getStamina();

        return true;
    } catch {
        return false;
    }
}

/**
 * Stamina and chaos each have a switch-on and a lower switch-off level, so we don't flip back and forth around one.
 * @param {NS} ns
 * @param {Record<string, any>} flags
 * @param {{ regen: boolean, chaos: boolean }} mode
 */
function updateModes(ns, flags, mode) {
    const bladeburner = ns.bladeburner;
    const [stamina, maxStamina] = bladeburner.getStamina();
    const staminaRatio = maxStamina > 0 ? stamina / maxStamina : 1;
    const chaos = bladeburner.getCityChaos(bladeburner.getCity());

    if (staminaRatio < CONFIG.staminaLow) mode.regen = true;
    else if (staminaRatio >= CONFIG.staminaOk) mode.regen = false;
    if (chaos > flags.chaos) mode.chaos = true;
    else if (chaos <= flags.chaos * CONFIG.chaosRelease) mode.chaos = false;
}

/**
 * @param {import("/bladeburner/names.js").Names} names
 * @param {{ regen: boolean, chaos: boolean }} mode
 * @returns {string | null}
 */
function emergencyAction(names, mode) {
    if (mode.regen) return names.regen || names.train;
    if (mode.chaos && names.diplomacy) return names.diplomacy;

    return null;
}

/**
 * @param {NS} ns
 * @returns {string | null} null when idle
 */
function currentActionName(ns) {
    const current = ns.bladeburner.getCurrentAction();

    return current && current.name && current.name !== IDLE && current.type !== IDLE ? current.name : null;
}

/**
 * Tracks when the current action changed and whether a contract, operation or black op just completed (its remaining
 * count dropped) or ran out. Those are the only moments one can be left without losing progress, so a completion is
 * remembered until a plan has been started.
 * @param {NS} ns
 * @param {import("/bladeburner/names.js").Names} names
 * @param {State} state
 * @param {string | null} currentName
 * @param {number} now
 */
function observe(ns, names, state, currentName, now) {
    if ((currentName || "") !== state.name) {
        state.name = currentName || "";
        state.switchedAt = now;
        state.lastCount = null;
        state.pending = false;
    }

    const type = currentName && countableType(names, currentName);
    if (!type) return;

    const count = ns.bladeburner.getActionCountRemaining(type, currentName);
    if ((state.lastCount !== null && count < state.lastCount) || count < 1) state.pending = true;
    state.lastCount = count;
}

/**
 * @param {NS} ns
 * @param {Record<string, any>} flags
 * @param {import("/bladeburner/names.js").Names} names
 * @param {State} state
 * @param {string} emergency
 * @param {string | null} currentName
 * @param {number} now
 * @param {number} tick
 */
function handleEmergency(ns, flags, names, state, emergency, currentName, now, tick) {
    if (currentName === emergency || now - state.lastEmergencyAt < CONFIG.emergencyRetryMs) return;

    state.lastEmergencyAt = now;
    ns.run(HELPERS.start, 1, names.types.general, emergency, flags.debug ? 1 : 0, tick);
}

/**
 * Free to pick a new action? Yes when idle, or when a contract/operation/black op has just completed or run out, or
 * (for general actions such as Training) after a short dwell and every few seconds, except while Field Analysis runs.
 * @param {import("/bladeburner/names.js").Names} names
 * @param {State} state
 * @param {string | null} currentName
 * @param {number} now
 */
function shouldPlan(names, state, currentName, now) {
    if (now - state.lastPlanAt < CONFIG.planThrottleMs) return false;
    if (!currentName) return true;
    if (countableType(names, currentName)) return state.pending;

    const onAction = now - state.switchedAt;
    if (currentName === names.field && onAction < CONFIG.fieldHoldMs) return false;

    return onAction >= CONFIG.minDwellMs && now - state.lastPlanAt >= CONFIG.recheckMs;
}

/**
 * Plans in up to two stages, run one after the other so they never overlap in RAM: black ops first (only every so
 * often), then the earning planner if no black op was started.
 * @param {NS} ns
 * @param {Record<string, any>} flags
 * @param {import("/bladeburner/names.js").Names} names
 * @param {State} state
 * @param {string | null} currentName
 * @param {number} now
 * @param {number} tick
 */
function startPlan(ns, flags, names, state, currentName, now, tick) {
    state.lastPlanAt = now;
    state.pending = false;

    if (now - state.lastBlackOpAt >= CONFIG.blackOpEveryMs) {
        state.lastBlackOpAt = now;
        launchStage(ns, state, "blackop", HELPERS.blackOp, [flags.daedalus ? 1 : 0, flags["min-blackop"], flags.debug ? 1 : 0, tick]);

        return;
    }

    launchEarn(ns, flags, state, currentName, tick);
}

/**
 * @param {NS} ns
 * @param {Record<string, any>} flags
 * @param {State} state
 * @param {string | null} currentName
 * @param {number} tick
 */
function launchEarn(ns, flags, state, currentName, tick) {
    launchStage(ns, state, "earn", HELPERS.earn, [flags["min-contract"], flags["min-op"], currentName || "-", flags.debug ? 1 : 0, tick]);
}

/**
 * @param {NS} ns
 * @param {State} state
 * @param {string} stage
 * @param {string} script
 * @param {(string | number)[]} args
 */
function launchStage(ns, state, stage, script, args) {
    const pid = ns.run(script, 1, ...args);
    state.plan = pid === 0 ? null : { stage, pid };
    if (pid === 0) ns.print(`could not start ${script} (not enough free RAM, or the file is missing)`);
}

/**
 * Waits for a running planning stage, and moves from the black-op stage to the earning stage when no black op was
 * started. Returns true while a stage is still in progress.
 * @param {NS} ns
 * @param {Record<string, any>} flags
 * @param {import("/bladeburner/names.js").Names} names
 * @param {State} state
 * @param {number} now
 * @param {number} tick
 */
function advancePlan(ns, flags, names, state, now, tick) {
    const plan = state.plan;
    if (!plan) return false;
    if (ns.isRunning(plan.pid)) return true;

    state.plan = null;
    if (plan.stage !== "blackop") return false;

    const afterwards = currentActionName(ns);
    if (afterwards && names.blackOps.includes(afterwards)) return false;   // a black op was started

    state.lastPlanAt = now;
    launchEarn(ns, flags, state, afterwards, tick);

    return state.plan !== null;
}

/**
 * @param {NS} ns
 * @param {Record<string, any>} flags
 * @param {import("/bladeburner/names.js").Names} names
 * @param {State} state
 * @param {number} now
 */
function noteDaedalus(ns, flags, names, state, now) {
    if (flags.daedalus || state.daedalusNoted || now - state.lastDaedalus < CONFIG.daedalusCheckMs) return;

    state.lastDaedalus = now;
    const next = names.blackOps.find(name => ns.bladeburner.getActionCountRemaining(names.types.blackOp, name) > 0);
    if (!next || !/daedalus/i.test(next)) return;

    state.daedalusNoted = true;
    ns.tprint("bladeburner.js: only Operation Daedalus (ends the BitNode) is left. Rerun with --daedalus to allow it.");
}

/**
 * @param {NS} ns
 * @param {State} state
 * @param {string | null} currentName
 * @param {number} now
 */
function printStatus(ns, state, currentName, now) {
    if (now - state.lastStatus < 60000) return;

    state.lastStatus = now;
    ns.print(`now: ${currentName || "idle"}`);
}
