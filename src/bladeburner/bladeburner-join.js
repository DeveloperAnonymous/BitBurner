/**
 * One-shot helper started by bladeburner.js at startup. Joins the Bladeburner division if you aren't in it yet.
 * Kept separate so the main loop doesn't carry these two calls' RAM all the time.
 * args: [runId]
 * @param {NS} ns
 */
export async function main(ns) {
    ns.disableLog("ALL");

    try {
        if (!ns.bladeburner.inBladeburner() && !ns.bladeburner.joinBladeburnerDivision()) {
            ns.tprint("bladeburner-join.js: not in the Bladeburner division and couldn't join (needs 100 in each of Str, Def, Dex and Agi).");
        }
    } catch (error) {
        ns.tprint(`bladeburner-join.js: no Bladeburner API access (needs Source-File 6 or 7, or BitNode 6 or 7). ${error}`);
    }
}
