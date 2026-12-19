// [skill, level cap], bought strictly in this order; edit to taste.
const SKILLS = [
    ["Overclock", 90], ["Blade's Intuition", 100], ["Cloak", 100], ["Short-Circuit", 100],
    ["Digital Observer", 100], ["Reaper", 100], ["Evasive System", 100], ["Tracer", 50],
    ["Hyperdrive", 50], ["Cyber's Edge", 25], ["Hands of Midas", 25], ["Datamancer", 25],
];

/**
 * One-shot helper started by bladeburner.js every so often. Joins the Bladeburner faction once your rank allows it
 * and spends skill points in the order above. It saves up for the first skill that isn't at its cap rather than
 * spending on later ones, so the order is a real priority.
 * args: [runId]
 * @param {NS} ns
 */
export async function main(ns) {
    ns.disableLog("ALL");
    const bladeburner = ns.bladeburner;
    const known = new Set(bladeburner.getSkillNames());

    bladeburner.joinBladeburnerFaction();

    for (const [name, cap] of SKILLS) {
        if (!known.has(name) || bladeburner.getSkillLevel(name) >= cap) continue;

        while (bladeburner.getSkillLevel(name) < cap && bladeburner.getSkillUpgradeCost(name) <= bladeburner.getSkillPoints()) {
            if (!bladeburner.upgradeSkill(name)) return;

            ns.print(`${name} -> ${bladeburner.getSkillLevel(name)}`);
        }

        if (bladeburner.getSkillLevel(name) < cap) return;
    }
}
