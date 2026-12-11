import { reportFailure } from "/lib/report.js";
import { moneyScore, respectScore, wantedGain } from "/gang/formulas.js";
import { loadEarningTasks, statImportance } from "/gang/stats.js";

const CONFIG = {
    minMembersToAscend: 3,
    wantedPenaltyLow: 0.95,
    trainUntilStat: 60,
    minTrainingImportance: 0.08,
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

// Training tasks and the stats each one raises. Train Hacking and Train Charisma put all their exp into one stat, so a
// single stat trains several times faster there than under Train Combat, which splits it across four.
const TRAINING_GROUPS = [
    { task: "Train Combat", stats: ["str", "def", "dex", "agi"] },
    { task: "Train Hacking", stats: ["hack"] },
    { task: "Train Charisma", stats: ["cha"] },
];

/**
 * @typedef {{ name: string, info: GangMemberInfo, bestTask: string | null, train: string, score: number, wanted: number }} Row
 * @typedef {{ task: string, stats: string[] }} TrainingGroup
 * @typedef {{ gang: GangGenInfo, tasks: GangTaskStats[], groups: TrainingGroup[], rosterFull: boolean }} Scoring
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
    let groups = null;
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
        groups ??= relevantTrainingGroups(statImportance(tasks), gang.isHacking);
        vigilanteTask ??= ns.gang.getTaskStats(gang.isHacking ? ETHICAL_HACKING : VIGILANTE);
        const names = recruitAll(ns);
        const rosterFull = names.length >= CONFIG.maxMembers;
        launchHelpers(ns, tick, gang.isHacking, names.length);
        const rows = names.map(name => scoreMember(ns, name, { gang, tasks, groups, rosterFull }));
        const earners = rows.filter(row => row.bestTask).sort((a, b) => a.score - b.score);
        const vigilantes = balancedVigilanteCount(gang, earners, vigilanteTask);
        const warriors = names.length >= CONFIG.warfareFromMembers && gang.territory < 1 ? Math.floor(names.length * CONFIG.warfareFraction) : 0;
        assignTasks(ns, rows, earners, { vigilantes, warriors, vigilanteName: vigilanteTask.name });

        ns.print(`${names.length}/${CONFIG.maxMembers} | penalty ${gang.wantedPenalty.toFixed(3)} | vigilantes ${vigilantes} | warfare ${warriors} | ${rosterFull ? "money" : "respect"} mode`);
    }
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
 * @param {{ vigilantes: number, warriors: number, vigilanteName: string }} plan
 */
function assignTasks(ns, rows, earners, plan) {
    const vigilanteNames = new Set(earners.slice(0, plan.vigilantes).map(row => row.name));
    const warriorNames = new Set(earners.slice(plan.vigilantes).reverse().slice(0, plan.warriors).map(row => row.name));

    for (const row of rows) {
        const task = pickTask(row, { vigilanteNames, warriorNames, vigilanteName: plan.vigilanteName });
        if (row.info.task !== task) ns.gang.setMemberTask(row.name, task);
    }
}

/**
 * @param {Row} row
 * @param {{ vigilanteNames: Set<string>, warriorNames: Set<string>, vigilanteName: string }} roles
 */
function pickTask(row, roles) {
    if (!row.bestTask) return row.train;
    if (roles.vigilanteNames.has(row.name)) return roles.vigilanteName;
    if (roles.warriorNames.has(row.name)) return WARFARE;

    return row.bestTask;
}

/**
 * Best task by money once the roster is full, by respect before that. A member below the training target of any stat
 * the tasks rely on trains the most lacking one, instead of earning almost nothing while raising wanted.
 * @param {NS} ns
 * @param {string} name
 * @param {Scoring} scoring
 * @returns {Row}
 */
function scoreMember(ns, name, scoring) {
    const info = ns.gang.getMemberInformation(name);
    const need = mostNeededTraining(info, scoring.groups);
    const training = { name, info, bestTask: null, train: need.task, score: 0, wanted: 0 };
    if (need.ratio < 1) return training;

    const value = scoring.rosterFull ? moneyScore : respectScore;
    let best = null;
    let score = 0;

    for (const task of scoring.tasks) {
        const taskScore = value(scoring.gang, info, task);
        if (taskScore <= score) continue;

        score = taskScore;
        best = task;
    }

    if (!best) return training;

    return { name, info, bestTask: best.name, train: need.task, score, wanted: wantedGain(scoring.gang, info, best) };
}

/**
 * The training groups worth running: those holding stats the earning tasks put real weight on. A combat gang's tasks
 * also weigh hack and charisma (a member with both near 1 earns a fraction of what the same combat stats could),
 * so those get trained too. A hacking gang with no combat weight in its tasks never trains combat.
 * @param {Record<string, number>} importance
 * @param {boolean} isHacking
 * @returns {TrainingGroup[]}
 */
function relevantTrainingGroups(importance, isHacking) {
    const groups = TRAINING_GROUPS.filter(group => group.stats.reduce((sum, stat) => sum + importance[stat], 0) >= CONFIG.minTrainingImportance);

    return groups.length > 0 ? groups : [TRAINING_GROUPS[isHacking ? 1 : 0]];
}

/**
 * The group furthest below its training target. A ratio under 1 means it still needs training. A stat's target is
 * trainUntilStat times its own ascension multiplier, because multipliers raise stats and speed up training.
 * @param {GangMemberInfo} member
 * @param {TrainingGroup[]} groups
 * @returns {{ task: string, ratio: number }}
 */
function mostNeededTraining(member, groups) {
    let needed = { task: groups[0].task, ratio: Infinity };

    for (const group of groups) {
        const stat = average(group.stats.map(name => member[name]));
        const target = average(group.stats.map(name => CONFIG.trainUntilStat * member[`${name}_asc_mult`]));
        if (stat / target < needed.ratio) needed = { task: group.task, ratio: stat / target };
    }

    return needed;
}

/** @param {number[]} values */
function average(values) {
    return values.reduce((sum, value) => sum + value, 0) / values.length;
}
