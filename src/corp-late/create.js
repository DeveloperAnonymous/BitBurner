import { fail, guarded, relay } from "/corp-late/lib.js";

const SUCCESS = "Success";

/** @type {Record<string, string>} */
const CHECK_MESSAGES = {
    NoSf3OrDisabled: "corporations are locked: you need to be in BitNode 3 or own Source-File 3",
    CorporationExists: "a corporation already exists",
    UseSeedMoneyOutsideBN3: "seed money only works in BitNode 3; start without --seed to self-fund with $150b of your money",
    DisabledBySoftCap: "this BitNode disables corporations",
};

/**
 * One-shot task started by /corp/start.js: creates the corporation with your own $150b when selfFund is 1, or
 * with seed money when it is 0. Seed money gives the government 500m shares that can never be bought back.
 * args: [corporationName, selfFund (1/0)]
 * @param {NS} ns
 */
export async function main(ns) {
    ns.disableLog("ALL");
    const selfFund = ns.args[1] === 1;
    const corporationName = String(ns.args[0] ?? "");
    if (corporationName === "") {
        fail(ns, "missing corporation name; start this script through /corp/start.js");

        return;
    }

    const check = ns.corporation.canCreateCorporation(selfFund);
    if (check !== SUCCESS) {
        fail(ns, `cannot create a corporation: ${CHECK_MESSAGES[check] ?? check}`);

        return;
    }

    let created = false;
    const ran = guarded(ns, "createCorporation", () => { created = ns.corporation.createCorporation(corporationName, selfFund); });
    if (!ran) return;

    if (!created) {
        fail(ns, `createCorporation("${corporationName}", ${selfFund}) returned false; self-funding needs $150b of your own money`);

        return;
    }

    relay(ns, `created ${corporationName} (${selfFund ? "self-funded" : "seed money"})`);
}
