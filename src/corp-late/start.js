import { reportFailure } from "/lib/report.js";
import { DEFAULT_CORP_NAME, LAST_OFFER_ROUND, OFFER_HISTORY_FILE, STATUS_PORT } from "/corp-late/config.js";

const CREATE_TASK = "/corp-late/create.js";
/**
 * One pass per corporation cycle, in this order; each is a one-shot script so only one heavy script is loaded.
 * Morale goes first: the buying tasks after it spend every dollar the cycle earned. Marketing and offices come
 * before the other purchases: AdVerts are cheap and pay back fastest, and the product main office needs first
 * claim on an investment round's money.
 */
const CYCLE_TASKS = [
    "/corp-late/morale.js",
    "/corp-late/divisions.js",
    "/corp-late/develop.js",
    "/corp-late/marketing.js",
    "/corp-late/staff.js",
    "/corp-late/warehouse.js",
    "/corp-late/upgrades.js",
    "/corp-late/inputs.js",
    "/corp-late/supply.js",
    "/corp-late/exports.js",
    "/corp-late/ration.js",
    "/corp-late/research.js",
    "/corp-late/products.js",
];
/**
 * The game's numbers end near 1.8e308; past that, funds and revenue turn into Infinity and their difference into
 * NaN, which would reach the player's money through dividends. From this much revenue per second on, only the
 * tasks that buy nothing new keep running, so the corporation stops growing well short of the limit.
 */
const REVENUE_HOLD = 1e290;
const HOLDING_TASKS = ["/corp-late/morale.js"];
/** Runs last, and only after a pass where every cycle task started, so a half-run pass never drives an offer. */
const INVEST_TASK = "/corp-late/invest.js";
/** Started only once every investment round is taken, so the IPO can never come early. */
const PUBLIC_TASK = "/corp-late/public.js";
/** @type {CorpUnlockName[]} granted for free in BitNode 3 or with Source-File 3.3 */
const REQUIRED_APIS = ["Warehouse API", "Office API"];
const CYCLE_START_STATE = "START";
const TASK_POLL_MS = 20;
const RETRY_MS = 60000;
const EMPTY_PORT = "NULL PORT DATA";
const USAGE = `run /corp-late/start.js [--name ${DEFAULT_CORP_NAME}] [--seed]`;

/**
 * Corporation automation until killed: creates the corporation if needed, then once per corporation cycle runs
 * the task scripts in /corp/ one after another and prints their reports here. Keep every /corp-late/ file on home.
 * Home needs free RAM for this script plus the largest task (about 185 GB).
 * The corporation is created with $150b of your own money; --seed uses seed money instead, which only works in
 * BitNode 3 and gives the government 500m shares that can never be bought back. After investment round 4 is
 * accepted it goes public and pays dividends (see public.js).
 * run /corp-late/start.js [--name BitCorp] [--seed]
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
        if (ns.corporation.getCorporation().revenue >= REVENUE_HOLD) {
            ns.print("holding: revenue is close to the game's number limit, so nothing new is bought");
            await runCycleTasks(ns, round, HOLDING_TASKS);
            continue;
        }

        if (await runCycleTasks(ns, round, CYCLE_TASKS)) await runTask(ns, INVEST_TASK, [round]);
        if (round > LAST_OFFER_ROUND) await runTask(ns, PUBLIC_TASK, [round]);
    }
}

/**
 * @param {NS} ns
 * @param {number} round
 * @param {string[]} tasks
 * @returns {Promise<boolean>} whether every task started
 */
async function runCycleTasks(ns, round, tasks) {
    let allStarted = true;

    for (const task of tasks) {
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
