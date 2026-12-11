const STATS = ["hack", "str", "def", "dex", "agi", "cha"];
const NON_EARNING_TASKS = new Set(["Unassigned", "Vigilante Justice", "Ethical Hacking", "Territory Warfare"]);

/**
 * The tasks a member can earn money or respect with: this gang type's tasks, without training, vigilante and warfare.
 * @param {NS} ns
 * @param {boolean} isHacking
 * @returns {GangTaskStats[]}
 */
export function loadEarningTasks(ns, isHacking) {
    return ns.gang.getTaskNames()
        .map(name => ns.gang.getTaskStats(name))
        .filter(task => !NON_EARNING_TASKS.has(task.name) && !task.name.startsWith("Train") && task.baseWanted >= 0 && (isHacking ? task.isHacking : task.isCombat));
}

/**
 * How much each stat matters to this gang's earning tasks: its average weight across them, from 0 to 1. A combat
 * gang's tasks also weigh hack and charisma, so those are not zero even though a combat gang never "uses" them.
 * @param {GangTaskStats[]} tasks
 * @returns {Record<string, number>}
 */
export function statImportance(tasks) {
    const importance = {};

    for (const stat of STATS) {
        const total = tasks.reduce((sum, task) => sum + task[`${stat}Weight`], 0);
        importance[stat] = tasks.length > 0 ? total / tasks.length / 100 : 0;
    }

    return importance;
}
