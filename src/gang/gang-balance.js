import { moneyScore, respectScore } from "/gang/formulas.js";

const SKIPPED_TASKS = new Set(["Unassigned", "Vigilante Justice", "Ethical Hacking", "Territory Warfare"]);

/**
 * Read-only diagnostic. For each member, shows how much better their best task would be if their hack and charisma
 * were raised to the level of their main stat (the average combat stat for a combat gang, hack for a hacking gang),
 * using the same formulas as gang.js. Big percentages mean those stats are holding the gang back and training them
 * is worth it. Changes nothing.
 * run /gang/gang-balance.js
 * @param {NS} ns
 */
export async function main(ns) {
    const gang = ns.gang.getGangInformation();
    const tasks = ns.gang.getTaskNames()
        .map(name => ns.gang.getTaskStats(name))
        .filter(task => !SKIPPED_TASKS.has(task.name) && !task.name.startsWith("Train") && task.baseWanted >= 0 && (gang.isHacking ? task.isHacking : task.isCombat));

    const totals = { money: [0, 0, 0, 0], respect: [0, 0, 0, 0] };

    for (const name of ns.gang.getMemberNames()) {
        const member = ns.gang.getMemberInformation(name);
        const reference = mainStat(member, gang.isHacking);
        const variants = [
            member,
            { ...member, cha: Math.max(member.cha, reference) },
            { ...member, hack: Math.max(member.hack, reference) },
            { ...member, hack: Math.max(member.hack, reference), cha: Math.max(member.cha, reference) },
        ];
        const money = variants.map(variant => best(gang, variant, tasks, moneyScore));
        const respect = variants.map(variant => best(gang, variant, tasks, respectScore));
        money.forEach((result, i) => { totals.money[i] += result.score; });
        respect.forEach((result, i) => { totals.respect[i] += result.score; });

        ns.tprint(`${name}: main ${reference.toFixed(0)}, hack ${member.hack}, cha ${member.cha} | best money task ${money[0].task} | `
            + `money if cha raised ${uplift(money[0], money[1])}, if hack raised ${uplift(money[0], money[2])}, both ${uplift(money[0], money[3])}`);
    }

    ns.tprint(`GANG TOTAL money: cha raised ${uplift({ score: totals.money[0] }, { score: totals.money[1] })}, hack raised ${uplift({ score: totals.money[0] }, { score: totals.money[2] })}, both ${uplift({ score: totals.money[0] }, { score: totals.money[3] })}`);
    ns.tprint(`GANG TOTAL respect: cha raised ${uplift({ score: totals.respect[0] }, { score: totals.respect[1] })}, hack raised ${uplift({ score: totals.respect[0] }, { score: totals.respect[2] })}, both ${uplift({ score: totals.respect[0] }, { score: totals.respect[3] })}`);
}

/**
 * @param {GangGenInfo} gang
 * @param {GangMemberInfo} member
 * @param {GangTaskStats[]} tasks
 * @param {(gang: GangGenInfo, member: GangMemberInfo, task: GangTaskStats) => number} value
 */
function best(gang, member, tasks, value) {
    let result = { task: "none", score: 0 };

    for (const task of tasks) {
        const score = value(gang, member, task);
        if (score > result.score) result = { task: task.name, score };
    }

    return result;
}

/**
 * @param {{ score: number }} before
 * @param {{ score: number }} after
 */
function uplift(before, after) {
    if (before.score <= 0) return after.score > 0 ? "from nothing" : "+0%";

    return `+${((after.score / before.score - 1) * 100).toFixed(0)}%`;
}

/**
 * @param {GangMemberInfo} member
 * @param {boolean} isHacking
 */
function mainStat(member, isHacking) {
    return isHacking ? member.hack : (member.str + member.def + member.dex + member.agi) / 4;
}