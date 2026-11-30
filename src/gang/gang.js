import { reportFailure } from "/lib/report.js";
import { moneyScore, respectScore, wantedGain } from "/gang/formulas.js";

const CONFIG = {
    minMembersToAscend: 3,
    wantedPenaltyLow: 0.95,
    trainUntilStat: 60,
    equipBudget: 0.5,
    clashChance: 0.6,
    warfareFraction: 0.34,
    warfareFromMembers: 8,
    maxMembers: 12,
    notInGangSleepMs: 5000,
};

const HELPERS = {
    equip: { script: "/gang/gang-equip.js", every: 5, offset: 2 },
    ascend: { script: "/gang/gang-ascend.js", every: 15, offset: 7 },
    war: { script: "/gang/gang-war.js", every: 20, offset: 12 },
};

const VIGILANTE = "Vigilante Justice";
const ETHICAL_HACKING = "Ethical Hacking";
const WARFARE = "Territory Warfare";
const NON_EARNING_TASKS = new Set(["Unassigned", VIGILANTE, ETHICAL_HACKING, WARFARE]);

/**
 * @typedef {{ name: string, info: GangMemberInfo, bestTask: string | null, score: number, wanted: number }} Row
 * @typedef {{ gang: GangGenInfo, tasks: GangTaskStats[], rosterFull: boolean }} Scoring
 */

/**
 * Main gang loop, one pass per gang update. Each member takes the task with the highest gain by the game's own
 * formulas (/gang/formulas.js), and while the wanted penalty is too high just enough of the weakest earners go
 * vigilante to stop wanted rising. The costly calls (ascend, equipment, clash odds) live in one-shot helpers under
 * /gang/. Keep every file on home.
 * run /gang/gang.js
 * @param {NS} ns
 */
export async function main(ns) {
    ns.disableLog("ALL");
    let tasks = null;
    let vigilanteTask = null;
    let tick = 0;

    while (true) {
        if (!ns.gang.inGang()) {
            await ns.sleep(CONFIG.notInGangSleepMs);
            continue;
        }

        await ns.gang.nextUpdate();
        tick++;

        const gang = ns.gang.getGangInformation();
        tasks ??= loadEarningTasks(ns, gang.isHacking);
        vigilanteTask ??= ns.gang.getTaskStats(gang.isHacking ? ETHICAL_HACKING : VIGILANTE);
        const names = recruitAll(ns);
        const rosterFull = names.length >= CONFIG.maxMembers;
        launchHelpers(ns, tick, gang.isHacking, names.length);
        const rows = names.map(name => scoreMember(ns, name, { gang, tasks, rosterFull }));
        const earners = rows.filter(row => row.bestTask).sort((a, b) => a.score - b.score);
        const vigilantes = balancedVigilanteCount(gang, earners, vigilanteTask);
        const warriors = names.length >= CONFIG.warfareFromMembers && gang.territory < 1 ? Math.floor(names.length * CONFIG.warfareFraction) : 0;
        assignTasks(ns, rows, earners, { vigilantes, warriors, isHacking: gang.isHacking, vigilanteName: vigilanteTask.name });

        ns.print(`${names.length}/${CONFIG.maxMembers} | penalty ${gang.wantedPenalty.toFixed(3)} | vigilantes ${vigilantes} | warfare ${warriors} | ${rosterFull ? "money" : "respect"} mode`);
    }
}

/**
 * @param {NS} ns
 * @param {boolean} isHacking
 * @returns {GangTaskStats[]}
 */
function loadEarningTasks(ns, isHacking) {
    return ns.gang.getTaskNames()
        .map(name => ns.gang.getTaskStats(name))
        .filter(task => !NON_EARNING_TASKS.has(task.name) && !task.name.startsWith("Train") && task.baseWanted >= 0 && (isHacking ? task.isHacking : task.isCombat));
}

/**
 * @param {NS} ns
 * @returns {string[]}
 */
function recruitAll(ns) {
    const names = ns.gang.getMemberNames();

    while (names.length < CONFIG.maxMembers) {
        const name = freeMemberName(names);
        if (!ns.gang.recruitMember(name)) break;

        names.push(name);
    }

    return names;
}

/** @param {string[]} names */
function freeMemberName(names) {
    let index = names.length + 1;
    while (names.includes(`g-${index}`)) index++;

    return `g-${index}`;
}

/**
 * @param {NS} ns
 * @param {number} tick
 * @param {boolean} isHacking
 * @param {number} memberCount
 */
function launchHelpers(ns, tick, isHacking, memberCount) {
    const hackingFlag = isHacking ? 1 : 0;
    const rosterFlag = memberCount >= CONFIG.maxMembers ? 1 : 0;

    launchOnTick(ns, tick, HELPERS.equip, [hackingFlag, CONFIG.equipBudget]);
    if (memberCount >= CONFIG.minMembersToAscend) launchOnTick(ns, tick, HELPERS.ascend, [hackingFlag]);
    launchOnTick(ns, tick, HELPERS.war, [CONFIG.clashChance, rosterFlag]);
}

/**
 * @param {NS} ns
 * @param {number} tick
 * @param {{ script: string, every: number, offset: number }} helper
 * @param {(string | number)[]} args
 */
function launchOnTick(ns, tick, helper, args) {
    if (tick % helper.every !== helper.offset) return;

    // The tick is passed as a last arg so a still-running copy never blocks the launch as a duplicate.
    if (ns.run(helper.script, 1, ...args, tick) !== 0) return;

    const needed = ns.getScriptRam(helper.script, "home");
    const free = ns.getServerMaxRam("home") - ns.getServerUsedRam("home");
    reportFailure(ns, `could not start ${helper.script}: needs ${needed.toFixed(2)} GB, home has ${free.toFixed(2)} GB free`);
}

/**
 * While the penalty is too high, moves the weakest earners to vigilante until the gang's total wanted gain is no
 * longer positive. A new gang starts at penalty 0.5 (respect and wanted both 1), so this holds wanted steady while
 * the others build respect instead of sending everyone to vigilante.
 * @param {GangGenInfo} gang
 * @param {Row[]} earners weakest first
 * @param {GangTaskStats} vigilanteTask
 */
function balancedVigilanteCount(gang, earners, vigilanteTask) {
    if (gang.wantedPenalty >= CONFIG.wantedPenaltyLow) return 0;

    let total = earners.reduce((sum, row) => sum + row.wanted, 0);
    let count = 0;

    for (const row of earners) {
        if (total <= 0) break;

        total += wantedGain(gang, row.info, vigilanteTask) - row.wanted;
        count++;
    }

    return count;
}

/**
 * Weakest earners go vigilante, strongest build territory power, the rest take their best task, untrained members train.
 * @param {NS} ns
 * @param {Row[]} rows
 * @param {Row[]} earners weakest first
 * @param {{ vigilantes: number, warriors: number, isHacking: boolean, vigilanteName: string }} plan
 */
function assignTasks(ns, rows, earners, plan) {
    const vigilanteNames = new Set(earners.slice(0, plan.vigilantes).map(row => row.name));
    const warriorNames = new Set(earners.slice(plan.vigilantes).reverse().slice(0, plan.warriors).map(row => row.name));
    const trainTask = plan.isHacking ? "Train Hacking" : "Train Combat";

    for (const row of rows) {
        const task = pickTask(row, { vigilanteNames, warriorNames, trainTask, vigilanteName: plan.vigilanteName });
        if (row.info.task !== task) ns.gang.setMemberTask(row.name, task);
    }
}

/**
 * @param {Row} row
 * @param {{ vigilanteNames: Set<string>, warriorNames: Set<string>, trainTask: string, vigilanteName: string }} roles
 */
function pickTask(row, roles) {
    if (!row.bestTask) return roles.trainTask;
    if (roles.vigilanteNames.has(row.name)) return roles.vigilanteName;
    if (roles.warriorNames.has(row.name)) return WARFARE;

    return row.bestTask;
}

/**
 * Best task by money once the roster is full, by respect before that. Members below their training target get no
 * task, so they train instead of earning almost nothing while raising wanted.
 * @param {NS} ns
 * @param {string} name
 * @param {Scoring} scoring
 * @returns {Row}
 */
function scoreMember(ns, name, scoring) {
    const info = ns.gang.getMemberInformation(name);
    const untrained = { name, info, bestTask: null, score: 0, wanted: 0 };
    if (mainStat(info, scoring.gang.isHacking) < trainingTarget(info, scoring.gang.isHacking)) return untrained;

    const value = scoring.rosterFull ? moneyScore : respectScore;
    let best = null;
    let score = 0;

    for (const task of scoring.tasks) {
        const taskScore = value(scoring.gang, info, task);
        if (taskScore <= score) continue;

        score = taskScore;
        best = task;
    }

    if (!best) return untrained;

    return { name, info, bestTask: best.name, score, wanted: wantedGain(scoring.gang, info, best) };
}

/**
 * Ascension multipliers make training faster and raise what a member can do, so the target scales with them.
 * @param {GangMemberInfo} member
 * @param {boolean} isHacking
 */
function trainingTarget(member, isHacking) {
    const multiplier = isHacking ? member.hack_asc_mult : (member.str_asc_mult + member.def_asc_mult + member.dex_asc_mult + member.agi_asc_mult) / 4;

    return CONFIG.trainUntilStat * multiplier;
}

/**
 * Hack for a hacking gang, the average combat stat otherwise.
 * @param {GangMemberInfo} member
 * @param {boolean} isHacking
 */
function mainStat(member, isHacking) {
    return isHacking ? member.hack : (member.str + member.def + member.dex + member.agi) / 4;
}
