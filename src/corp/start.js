import { reportFailure } from "/lib/report.js";
import { DEFAULT_CORP_NAME, LAST_OFFER_ROUND, LATE_GAME_PROFIT, OFFER_HISTORY_FILE, STATUS_PORT } from "/corp/config.js";

const CREATE_TASK = "/corp/create.js";
/** One pass per corporation cycle, in this order; each is a one-shot script so only one heavy script is loaded. */
const CYCLE_TASKS = [
    "/corp/morale.js",
    "/corp/divisions.js",
    "/corp/upgrades.js",
    "/corp/staff.js",
    "/corp/warehouse.js",
    "/corp/supply.js",
    "/corp/exports.js",
    "/corp/research.js",
    "/corp/products.js",
];
/** Runs last, and only after a pass where every cycle task started, so a half-run pass never drives an offer. */
const INVEST_TASK = "/corp/invest.js";
/** Started only once every investment round is taken, so the IPO can never come early. */
const PUBLIC_TASK = "/corp/public.js";
/** Takes over once the corporation is public and earns LATE_GAME_PROFIT, then runs until killed. */
const LATE_GAME_START = "/corp-late/start.js";
/** @type {CorpUnlockName[]} granted for free in BitNode 3 or with Source-File 3.3 */
const REQUIRED_APIS = ["Warehouse API", "Office API"];
const CYCLE_START_STATE = "START";
const TASK_POLL_MS = 20;
const RETRY_MS = 60000;
const EMPTY_PORT = "NULL PORT DATA";
const USAGE = `run /corp/start.js [--name ${DEFAULT_CORP_NAME}] [--seed]`;

/**
 * Corporation automation until killed: creates the corporation if needed, then once per corporation cycle runs
 * the task scripts in /corp/ one after another and prints their reports here. Keep every /corp/ file on home.
 * Home needs free RAM for this script plus the largest task (about 155 GB).
 * The corporation is created with $150b of your own money; --seed uses seed money instead, which only works in
 * BitNode 3 and gives the government 500m shares that can never be bought back. After investment round 4 is
 * accepted it goes public and pays dividends (see public.js).
 * run /corp/start.js [--name BitCorp] [--seed]
 * @param {NS} ns
 */
export async function main(ns) {
    ns.disableLog("ALL");
    const flags = ns.flags([["name", DEFAULT_CORP_NAME], ["seed", false]]);
    const selfFund = flags.seed !== true;
    const corporationName = String(flags.name);
    if (corporationName === "") {
        reportFailure(ns, `empty --name. Usage: ${USAGE}`);

        return;
    }

    ns.port.clear(STATUS_PORT);
    ns.write(OFFER_HISTORY_FILE, "", "w");

    while (true) {
        if (!await ensureCorporation(ns, corporationName, selfFund) || !hasRequiredApis(ns)) {
            await ns.sleep(RETRY_MS);
            continue;
        }

        await waitForCycleStart(ns);
        const round = ns.corporation.getInvestmentOffer().round;

        if (await runCycleTasks(ns, round)) await runTask(ns, INVEST_TASK, [round]);
        if (round > LAST_OFFER_ROUND) await runTask(ns, PUBLIC_TASK, [round]);
        if (isReadyForLateGame(ns) && handOverToLateGame(ns, corporationName)) return;
    }
}

/**
 * @param {NS} ns
 * @returns {boolean}
 */
function isReadyForLateGame(ns) {
    const corporation = ns.corporation.getCorporation();

    return corporation.public && corporation.revenue - corporation.expenses >= LATE_GAME_PROFIT;
}

/**
 * @param {NS} ns
 * @param {string} corporationName
 * @returns {boolean} whether the late-game script started
 */
function handOverToLateGame(ns, corporationName) {
    if (ns.run(LATE_GAME_START, 1, "--name", corporationName) !== 0) return true;

    reportNotStarted(ns, LATE_GAME_START);

    return false;
}

/**
 * @param {NS} ns
 * @param {number} round
 * @returns {Promise<boolean>} whether every task started
 */
async function runCycleTasks(ns, round) {
    let allStarted = true;

    for (const task of CYCLE_TASKS) {
        allStarted = await runTask(ns, task, [round]) && allStarted;
    }

    return allStarted;
}

/**
 * @param {NS} ns
 * @param {string} corporationName
 * @param {boolean} selfFund
 * @returns {Promise<boolean>} whether a corporation exists afterwards
 */
async function ensureCorporation(ns, corporationName, selfFund) {
    if (ns.corporation.hasCorporation()) return true;

    await runTask(ns, CREATE_TASK, [corporationName, selfFund ? 1 : 0]);

    return ns.corporation.hasCorporation();
}

/**
 * @param {NS} ns
 * @returns {boolean}
 */
function hasRequiredApis(ns) {
    const missing = REQUIRED_APIS.filter(api => !ns.corporation.hasUnlock(api));
    if (missing.length === 0) return true;

    reportFailure(ns, `missing ${missing.join(" and ")}; they are free only in BitNode 3 or with Source-File 3.3`);

    return false;
}

/**
 * Waits until the corporation has just processed its START state, when job changes and energy/morale apply.
 * @param {NS} ns
 */
async function waitForCycleStart(ns) {
    let state = await ns.corporation.nextUpdate();
    while (state !== CYCLE_START_STATE) {
        state = await ns.corporation.nextUpdate();
    }
}

/**
 * Starts a task script on this host, waits for it to finish and prints what it reported.
 * @param {NS} ns
 * @param {string} script
 * @param {(string | number)[]} args
 * @returns {Promise<boolean>} whether the script started
 */
async function runTask(ns, script, args) {
    const pid = ns.run(script, 1, ...args);
    if (pid === 0) {
        reportNotStarted(ns, script);

        return false;
    }

    while (ns.isRunning(pid)) {
        await ns.sleep(TASK_POLL_MS);
    }

    printTaskReports(ns);

    return true;
}

/**
 * @param {NS} ns
 * @param {string} script
 */
function reportNotStarted(ns, script) {
    const host = ns.getHostname();
    const free = ns.getServerMaxRam(host) - ns.getServerUsedRam(host);
    reportFailure(ns, `could not start ${script}: needs ${ns.getScriptRam(script, host)} GB, ${host} has ${free.toFixed(2)} GB free`);
}

/** @param {NS} ns */
function printTaskReports(ns) {
    for (let line = ns.port.read(STATUS_PORT); line !== EMPTY_PORT; line = ns.port.read(STATUS_PORT)) {
        ns.print(line);
    }
}
