import { FUND_SHARE, MAIN_OFFICE_SAVING_CYCLES, MAIN_PRODUCT_CITY, OFFICE_GROWTH_STEP } from "/corp-late/config.js";
import { isGrowthRound, plannedDivisions } from "/corp-late/lib.js";

const CYCLE_SECONDS = 10;
const CYCLE_MS = CYCLE_SECONDS * 1000;
/** With several product divisions some main office is always within reach, so the wait only holds every second cycle. */
const SAVING_PERIOD_CYCLES = 2;

/**
 * True, on every second cycle, while a product division's main office cannot pay for its next growth step yet
 * but a few cycles of profit will cover it. The other growth purchases wait meanwhile: they would spend the
 * money as fast as it comes in, and the step would never be bought.
 * @param {NS} ns
 * @param {number} round
 * @returns {boolean}
 */
export function isSavingForMainOffice(ns, round) {
    if (!isGrowthRound(round) || Math.floor(Date.now() / CYCLE_MS) % SAVING_PERIOD_CYCLES === 0) return false;

    const corporation = ns.corporation.getCorporation();
    const reachable = (corporation.revenue - corporation.expenses) * CYCLE_SECONDS * MAIN_OFFICE_SAVING_CYCLES;

    return plannedDivisions(round)
        .filter(plan => plan.role === "product" && corporation.divisions.includes(plan.name))
        .filter(plan => ns.corporation.getDivision(plan.name).cities.includes(MAIN_PRODUCT_CITY))
        .map(plan => ns.corporation.getOfficeSizeUpgradeCost(plan.name, MAIN_PRODUCT_CITY, OFFICE_GROWTH_STEP.main))
        .some(cost => cost > corporation.funds * FUND_SHARE.mainOffice && cost <= reachable);
}
