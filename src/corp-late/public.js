import { DIVIDEND_RATE, IPO_SHARES, LAST_OFFER_ROUND } from "/corp-late/config.js";
import { fail, guarded, relay, roundArgument } from "/corp-late/lib.js";

/**
 * One-shot task started by /corp/start.js once all four investment rounds are taken: goes public selling
 * IPO_SHARES shares, then keeps the dividend rate at DIVIDEND_RATE. Does nothing before round 4 is accepted.
 * args: [round]
 * @param {NS} ns
 */
export async function main(ns) {
    ns.disableLog("ALL");
    const round = roundArgument(ns);
    if (round === null || round <= LAST_OFFER_ROUND) return;
    if (!ns.corporation.getCorporation().public && !listOnMarket(ns)) return;

    setDividends(ns);
}

/**
 * @param {NS} ns
 * @returns {boolean} whether the corporation is public afterwards
 */
function listOnMarket(ns) {
    let listed = false;
    if (!guarded(ns, `goPublic ${IPO_SHARES}`, () => { listed = ns.corporation.goPublic(IPO_SHARES); })) return false;

    if (!listed) {
        fail(ns, `goPublic ${IPO_SHARES} returned false`);

        return false;
    }

    relay(ns, `went public selling ${IPO_SHARES} shares`);

    return true;
}

/** @param {NS} ns */
function setDividends(ns) {
    if (ns.corporation.getCorporation().dividendRate === DIVIDEND_RATE) return;
    if (!guarded(ns, `issueDividends ${DIVIDEND_RATE}`, () => ns.corporation.issueDividends(DIVIDEND_RATE))) return;

    relay(ns, `dividend rate set to ${DIVIDEND_RATE * 100}%`);
}
