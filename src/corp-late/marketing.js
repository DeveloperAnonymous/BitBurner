import { FUND_SHARE, MAX_PURCHASES_PER_PASS } from "/corp-late/config.js";
import { canAdvertiseMore } from "/corp-late/demand.js";
import { buyLevels, funds } from "/corp-late/levels.js";
import { fail, guarded, isGrowthRound, plannedDivisions, productRevenueShare, relay, roundArgument, valueForRound } from "/corp-late/lib.js";

const WILSON = "Wilson Analytics";

/**
 * One-shot task started by /corp/start.js: hires AdVert up to the round's count, and in the growth round keeps
 * buying Wilson Analytics and AdVert while they cost less than their share of current funds, Wilson first
 * because it only strengthens AdVerts hired after it. Both only raise product sales, so their shares scale with
 * the part of revenue that products bring in. It runs before the office and warehouse tasks: measured with
 * products earning the most, an AdVert pays back in seconds and costs a tiny part of a cycle's income, but the
 * offices would spend that income first.
 * args: [round]
 * @param {NS} ns
 */
export async function main(ns) {
    ns.disableLog("ALL");
    const round = roundArgument(ns);
    if (round === null) return;

    if (!isGrowthRound(round)) {
        buyAdverts(ns, round, 1);

        return;
    }

    const productShare = productRevenueShare(ns);
    if (!isAdvertisingCapped(ns, round)) buyLevels(ns, WILSON, Infinity, FUND_SHARE.wilson * productShare);
    buyAdverts(ns, round, FUND_SHARE.advert * productShare);
}

/**
 * Once a division has reached the cap, money is no limit on AdVerts any more, and a stronger Wilson Analytics
 * only hurts a newer division: it reaches the cap in fewer AdVerts, and popularity gains on awareness a little
 * with every AdVert, which is what raises demand at the cap.
 * @param {NS} ns
 * @param {number} round
 * @returns {boolean} whether any product division can no longer advertise
 */
function isAdvertisingCapped(ns, round) {
    const owned = ns.corporation.getCorporation().divisions;

    return plannedDivisions(round)
        .filter(plan => plan.role === "product" && owned.includes(plan.name))
        .some(plan => !canAdvertiseMore(ns.corporation.getDivision(plan.name)));
}

/**
 * Hires AdVert up to the round's count; product divisions keep hiring in the growth round while it is cheap
 * enough.
 * @param {NS} ns
 * @param {number} round
 * @param {number} growthFundShare share of funds one AdVert may cost once the round's count is reached
 */
function buyAdverts(ns, round, growthFundShare) {
    const owned = ns.corporation.getCorporation().divisions;

    for (const plan of plannedDivisions(round)) {
        if (!owned.includes(plan.name)) continue;

        const keepGrowing = isGrowthRound(round) && plan.role === "product";
        const target = keepGrowing ? Infinity : valueForRound(plan.adverts, round);
        const fundShare = keepGrowing ? growthFundShare : 1;
        buyAdvertsFor(ns, plan.name, target, fundShare);
    }
}

/**
 * @param {NS} ns
 * @param {string} divisionName
 * @param {number} target
 * @param {number} fundShare
 */
function buyAdvertsFor(ns, divisionName, target, fundShare) {
    let bought = 0;
    while (bought < MAX_PURCHASES_PER_PASS && ns.corporation.getHireAdVertCount(divisionName) < target) {
        if (!canAdvertiseMore(ns.corporation.getDivision(divisionName))) break;

        const before = ns.corporation.getHireAdVertCount(divisionName);
        if (ns.corporation.getHireAdVertCost(divisionName) > funds(ns) * fundShare) break;
        if (!guarded(ns, `hireAdVert ${divisionName}`, () => ns.corporation.hireAdVert(divisionName))) break;

        if (ns.corporation.getHireAdVertCount(divisionName) === before) {
            fail(ns, `hireAdVert ${divisionName} did nothing`);
            break;
        }

        bought++;
    }

    if (bought > 0) relay(ns, `${divisionName} AdVert +${bought}, now ${ns.corporation.getHireAdVertCount(divisionName)}`);
}
