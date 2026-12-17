import { FIRST_ROUND_RP, FUND_SHARE, JOB_LAYOUTS, LAST_OFFER_ROUND, MAIN_PRODUCT_CITY, MAX_PURCHASES_PER_PASS, OFFICE_GROWTH_STEP } from "/corp-late/config.js";
import { isSavingForMainOffice } from "/corp-late/saving.js";
import { fail, guarded, isGrowthRound, money, plannedDivisions, productRevenueShare, relay, roundArgument, valueForRound } from "/corp-late/lib.js";

const UNASSIGNED = "Unassigned";

/**
 * @typedef {import("/corp-late/config.js").DivisionPlan} DivisionPlan
 * @typedef {import("/corp-late/config.js").JobWeights} JobWeights
 * @typedef {Exclude<CorpEmployeePosition, "Unassigned">} Job
 */

/**
 * One-shot task started by /corp/start.js: grows offices to the round's size (and beyond in the growth round
 * while cheap enough), hires up to the office size and sets the job split from config.js.
 * Job changes apply at the next START state.
 * args: [round]
 * @param {NS} ns
 */
export async function main(ns) {
    ns.disableLog("ALL");
    const round = roundArgument(ns);
    if (round === null) return;

    const owned = ns.corporation.getCorporation().divisions;
    const jobs = /** @type {Job[]} */ (ns.corporation.getConstants().employeePositions.filter(job => job !== UNASSIGNED));

    for (const plan of plannedDivisions(round)) {
        if (!owned.includes(plan.name)) continue;

        for (const city of ns.corporation.getDivision(plan.name).cities) {
            const notes = [
                growOffice(ns, plan, city, round),
                hireToSize(ns, plan.name, city),
                assignJobs(ns, plan.name, city, jobs, layoutFor(ns, plan, city, round)),
            ].filter(note => note !== "");
            if (notes.length > 0) relay(ns, `${plan.name} ${city}: ${notes.join("; ")}`);
        }
    }
}

/**
 * @param {NS} ns
 * @param {DivisionPlan} plan
 * @param {CityName} city
 * @param {number} round
 * @returns {string} what changed, or "" for nothing
 */
function growOffice(ns, plan, city, round) {
    const size = ns.corporation.getOffice(plan.name, city).size;
    const minimumSize = valueForRound(minimumSizes(plan, city), round);
    if (size < minimumSize) return upgradeOffice(ns, plan.name, city, minimumSize - size, 1);
    if (!isGrowthRound(round)) return "";
    if (city !== MAIN_PRODUCT_CITY && isSavingForMainOffice(ns, round)) return "";

    return growWhileCheap(ns, plan, city);
}

/**
 * @param {DivisionPlan} plan
 * @param {CityName} city
 * @returns {import("/corp-late/config.js").RoundTable}
 */
function minimumSizes(plan, city) {
    return city === MAIN_PRODUCT_CITY && plan.mainOfficeSize ? plan.mainOfficeSize : plan.officeSize;
}

/**
 * Takes growth steps until the next one costs more than its share of funds, so an investment round's money
 * reaches the offices in the pass it arrives.
 * @param {NS} ns
 * @param {DivisionPlan} plan
 * @param {CityName} city
 * @returns {string} the last step taken, or "" for none
 */
function growWhileCheap(ns, plan, city) {
    let lastStep = "";

    for (let steps = 0; steps < MAX_PURCHASES_PER_PASS; steps++) {
        const growth = growthFor(ns, plan, city, ns.corporation.getOffice(plan.name, city).size);
        const step = growth ? upgradeOffice(ns, plan.name, city, growth.step, growth.fundShare) : "";
        if (step === "") break;

        lastStep = step;
    }

    return lastStep;
}

/**
 * How an office may grow in the growth round. Product support offices never outgrow the main office.
 * @param {NS} ns
 * @param {DivisionPlan} plan
 * @param {CityName} city
 * @param {number} size
 * @returns {{ step: number, fundShare: number } | null}
 */
function growthFor(ns, plan, city, size) {
    if (plan.role === "material") {
        const fundShare = Math.max(FUND_SHARE.materialOffice, FUND_SHARE.supplyOffice * productRevenueShare(ns));

        return { step: OFFICE_GROWTH_STEP.material, fundShare };
    }

    if (city === MAIN_PRODUCT_CITY) return { step: OFFICE_GROWTH_STEP.main, fundShare: FUND_SHARE.mainOffice };
    if (!ns.corporation.getDivision(plan.name).cities.includes(MAIN_PRODUCT_CITY)) return null;

    const mainSize = ns.corporation.getOffice(plan.name, MAIN_PRODUCT_CITY).size;
    if (size + OFFICE_GROWTH_STEP.support > mainSize) return null;

    return { step: OFFICE_GROWTH_STEP.support, fundShare: FUND_SHARE.supportOffice };
}

/**
 * @param {NS} ns
 * @param {string} divisionName
 * @param {CityName} city
 * @param {number} increase
 * @param {number} fundShare
 * @returns {string} what changed, or "" for nothing
 */
function upgradeOffice(ns, divisionName, city, increase, fundShare) {
    const cost = ns.corporation.getOfficeSizeUpgradeCost(divisionName, city, increase);
    if (cost > ns.corporation.getCorporation().funds * fundShare) return "";

    const before = ns.corporation.getOffice(divisionName, city).size;
    const label = `upgradeOfficeSize ${divisionName} ${city} +${increase}`;
    if (!guarded(ns, label, () => ns.corporation.upgradeOfficeSize(divisionName, city, increase))) return "";

    if (ns.corporation.getOffice(divisionName, city).size === before) {
        fail(ns, `${label} did nothing`);

        return "";
    }

    return `office ${before + increase} seats for ${money(ns, cost)}`;
}

/**
 * @param {NS} ns
 * @param {string} divisionName
 * @param {CityName} city
 * @returns {string} what changed, or "" for nothing
 */
function hireToSize(ns, divisionName, city) {
    const office = ns.corporation.getOffice(divisionName, city);
    const openSeats = office.size - office.numEmployees;
    let hired = 0;

    while (hired < openSeats) {
        if (!ns.corporation.hireEmployee(divisionName, city, UNASSIGNED)) {
            fail(ns, `hireEmployee ${divisionName} ${city} returned false`);
            break;
        }

        hired++;
    }

    return hired > 0 ? `hired ${hired}` : "";
}

/**
 * @param {NS} ns
 * @param {DivisionPlan} plan
 * @param {CityName} city
 * @param {number} round
 * @returns {JobWeights}
 */
function layoutFor(ns, plan, city, round) {
    if (plan.role === "product" && city === MAIN_PRODUCT_CITY) return JOB_LAYOUTS.productMain;
    if (plan.role === "product") return round > LAST_OFFER_ROUND ? JOB_LAYOUTS.rationedSupport : JOB_LAYOUTS.productSupport;
    if (round > LAST_OFFER_ROUND) return JOB_LAYOUTS.qualitySupply;
    if (isGrowthRound(round)) return JOB_LAYOUTS.engineerHeavy;
    if (round > 1) return JOB_LAYOUTS.materialWithResearch;

    const needsResearch = ns.corporation.getDivision(plan.name).researchPoints < FIRST_ROUND_RP;

    return needsResearch ? JOB_LAYOUTS.researchOnly : JOB_LAYOUTS.balanced;
}

/**
 * Sets the office's jobs to the layout when they differ. Every job goes to 0 first, because the game only moves
 * employees out of "Unassigned".
 * @param {NS} ns
 * @param {string} divisionName
 * @param {CityName} city
 * @param {Job[]} jobs
 * @param {JobWeights} weights
 * @returns {string} what changed, or "" for nothing
 */
function assignJobs(ns, divisionName, city, jobs, weights) {
    const office = ns.corporation.getOffice(divisionName, city);
    const seats = seatsByJob(office.numEmployees, weights);
    if (jobs.every(job => office.employeeJobs[job] === (seats[job] ?? 0))) return "";

    for (const job of jobs) {
        if (!setJob(ns, divisionName, city, job, 0)) return "";
    }

    for (const job of jobs) {
        const count = seats[job] ?? 0;
        if (count > 0 && !setJob(ns, divisionName, city, job, count)) return "";
    }

    return `jobs ${jobs.filter(job => seats[job]).map(job => `${job} ${seats[job]}`).join(", ")}`;
}

/**
 * @param {NS} ns
 * @param {string} divisionName
 * @param {CityName} city
 * @param {Job} job
 * @param {number} count
 * @returns {boolean}
 */
function setJob(ns, divisionName, city, job, count) {
    const label = `setJobAssignment ${divisionName} ${city} ${job} ${count}`;
    let reached = false;
    if (!guarded(ns, label, () => { reached = ns.corporation.setJobAssignment(divisionName, city, job, count); })) return false;
    if (reached) return true;

    fail(ns, `${label} did not reach the target`);

    return false;
}

/**
 * Splits seats by weight; leftover seats go to the largest remainders, earlier jobs first on ties.
 * Jobs missing from the weights get no seats.
 * @param {number} seats
 * @param {JobWeights} weights
 * @returns {JobWeights}
 */
function seatsByJob(seats, weights) {
    const entries = /** @type {[Job, number][]} */ (Object.entries(weights));
    const totalWeight = entries.reduce((sum, [, weight]) => sum + weight, 0);
    const shares = entries.map(([job, weight]) => ({ job, exact: seats * weight / totalWeight }));
    const leftover = seats - shares.reduce((sum, part) => sum + Math.floor(part.exact), 0);
    const getsLeftover = new Set([...shares].sort((a, b) => (b.exact % 1) - (a.exact % 1)).slice(0, leftover));

    return Object.fromEntries(shares.map(part => [part.job, Math.floor(part.exact) + (getsLeftover.has(part) ? 1 : 0)]));
}
