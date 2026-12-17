import {
    FINISHED_PRODUCTS_TO_ACCEPT,
    FIRST_ROUND_RP,
    LAST_OFFER_ROUND,
    MAIN_PRODUCT_CITY,
    OFFER_HISTORY_FILE,
    OFFER_TARGET,
    PLATEAU_TOLERANCE,
    PLATEAU_WINDOW_CYCLES,
    SECOND_ROUND_RP,
    UPGRADE_LEVELS,
} from "/corp-late/config.js";
import { fail, isGrowthRound, money, plannedDivisions, relay, roundArgument, valueForRound } from "/corp-late/lib.js";

const FINISHED_PROGRESS = 100;
const PRODUCT_ROUND = 3;

/**
 * @typedef {{ round: number, offers: number[] }} OfferHistory
 * @typedef {import("/corp-late/config.js").DivisionPlan} DivisionPlan
 */

/**
 * One-shot task started by /corp/start.js after a pass where every other task ran: prints the cycle's status
 * line and accepts the investment offer once the round's setup is ready and the offer reaches OFFER_TARGET, or
 * has held steady (neither growing nor falling by more than PLATEAU_TOLERANCE) over PLATEAU_WINDOW_CYCLES.
 * Offers seen this round are kept in OFFER_HISTORY_FILE on home. Never goes public.
 * args: [round]
 * @param {NS} ns
 */
export async function main(ns) {
    ns.disableLog("ALL");
    const round = roundArgument(ns);
    if (round === null) return;

    const corporation = ns.corporation.getCorporation();
    const profit = money(ns, corporation.revenue - corporation.expenses);

    if (round > LAST_OFFER_ROUND || corporation.public) {
        relay(ns, `all offers taken | funds ${money(ns, corporation.funds)} | profit ${profit}/s`);

        return;
    }

    const offer = ns.corporation.getInvestmentOffer().funds;
    const target = OFFER_TARGET[round];
    const waitingFor = unreadyReason(ns, round);
    const building = waitingFor ? null : unbuiltPlan(ns, round);
    const status = `round ${round} | funds ${money(ns, corporation.funds)} | profit ${profit}/s | offer ${money(ns, offer)} of ${money(ns, target)}`;
    relay(ns, `${status}${waitingFor ? ` | waiting: ${waitingFor}` : ""}${building ? ` | building: ${building}` : ""}`);
    if (!waitingFor && offer >= target) {
        acceptOffer(ns, round, offer, "target reached");

        return;
    }

    if (waitingFor || building) {
        ns.write(OFFER_HISTORY_FILE, "", "w");

        return;
    }

    if (hasPlateaued(recordOffer(ns, round, offer))) acceptOffer(ns, round, offer, `offer held steady for ${PLATEAU_WINDOW_CYCLES} cycles`);
}

/**
 * @param {NS} ns
 * @param {number} round
 * @param {number} offer
 * @param {string} reason
 */
function acceptOffer(ns, round, offer, reason) {
    if (!ns.corporation.acceptInvestmentOffer()) {
        fail(ns, `acceptInvestmentOffer for round ${round} returned false`);

        return;
    }

    relay(ns, `accepted round ${round} offer of ${money(ns, offer)} (${reason})`);
}

/**
 * What the round still needs before an offer may be accepted.
 * @param {NS} ns
 * @param {number} round
 * @returns {string | null}
 */
function unreadyReason(ns, round) {
    const owned = ns.corporation.getCorporation().divisions;

    for (const plan of plannedDivisions(round)) {
        const reason = owned.includes(plan.name) ? divisionUnreadyReason(ns, plan, round) : `${plan.name} not created`;
        if (reason) return reason;
    }

    return null;
}

/**
 * Before the growth round the plan in config.js is a fixed build. Its offer keeps rising in steps while the build
 * is paid for out of profit, so a steady offer means nothing until the build is complete.
 * @param {NS} ns
 * @param {number} round
 * @returns {string | null} the first part of the round's plan not bought yet
 */
function unbuiltPlan(ns, round) {
    if (isGrowthRound(round)) return null;

    for (const plan of plannedDivisions(round)) {
        const reason = unbuiltReason(ns, plan, round);
        if (reason) return reason;
    }

    return upgradeShortfall(ns, round);
}

/**
 * @param {NS} ns
 * @param {number} round
 * @returns {string | null} the first capped upgrade still below its level for this round
 */
function upgradeShortfall(ns, round) {
    const caps = /** @type {[CorpUpgradeName, number][]} */ (Object.entries(UPGRADE_LEVELS[round] ?? {}));
    const short = caps.find(([upgradeName, cap]) => ns.corporation.getUpgradeLevel(upgradeName) < cap);

    return short ? `${short[0]} below level ${short[1]}` : null;
}

/**
 * @param {NS} ns
 * @param {DivisionPlan} plan
 * @param {number} round
 * @returns {string | null}
 */
function unbuiltReason(ns, plan, round) {
    const adverts = valueForRound(plan.adverts, round);
    if (ns.corporation.getHireAdVertCount(plan.name) < adverts) return `${plan.name} AdVert below ${adverts}`;

    const warehouseLevel = valueForRound(plan.warehouseLevel, round);
    const officeSize = valueForRound(plan.officeSize, round);

    for (const city of ns.corporation.getDivision(plan.name).cities) {
        if (!ns.corporation.hasWarehouse(plan.name, city)) return `${plan.name} ${city} has no warehouse`;
        if (ns.corporation.getWarehouse(plan.name, city).level < warehouseLevel) return `${plan.name} ${city} warehouse below level ${warehouseLevel}`;
        if (ns.corporation.getOffice(plan.name, city).size < officeSize) return `${plan.name} ${city} office below ${officeSize} seats`;
    }

    return null;
}

/**
 * @param {NS} ns
 * @param {DivisionPlan} plan
 * @param {number} round
 * @returns {string | null}
 */
function divisionUnreadyReason(ns, plan, round) {
    const division = ns.corporation.getDivision(plan.name);
    const cityCount = Object.values(ns.enums.CityName).length;
    if (division.cities.length < cityCount) return `${plan.name} in ${division.cities.length}/${cityCount} cities`;

    const neededRp = round === 1 ? FIRST_ROUND_RP : round === 2 ? SECOND_ROUND_RP[plan.name] : undefined;
    if (neededRp !== undefined && division.researchPoints < neededRp) return `${plan.name} RP ${Math.floor(division.researchPoints)}/${neededRp}`;
    if (plan.role !== "product" || round < PRODUCT_ROUND) return null;

    const finished = division.products.filter(name => ns.corporation.getProduct(plan.name, MAIN_PRODUCT_CITY, name).developmentProgress >= FINISHED_PROGRESS);
    if (finished.length < FINISHED_PRODUCTS_TO_ACCEPT) return `${plan.name} has ${finished.length}/${FINISHED_PRODUCTS_TO_ACCEPT} finished products`;

    return null;
}

/**
 * Appends this cycle's offer to the round's history on home and returns the kept window.
 * @param {NS} ns
 * @param {number} round
 * @param {number} offer
 * @returns {number[]}
 */
function recordOffer(ns, round, offer) {
    const history = readHistory(ns);
    const earlier = history && history.round === round ? history.offers : [];
    const offers = [...earlier, offer].slice(-2 * PLATEAU_WINDOW_CYCLES);
    ns.write(OFFER_HISTORY_FILE, JSON.stringify({ round, offers }), "w");

    return offers;
}

/**
 * @param {NS} ns
 * @returns {OfferHistory | null} null when there is no history yet or it could not be read (reported)
 */
function readHistory(ns) {
    const text = ns.read(OFFER_HISTORY_FILE);
    if (text === "") return null;

    try {
        return JSON.parse(text);
    } catch (error) {
        fail(ns, `could not parse ${OFFER_HISTORY_FILE}, starting a new history: ${String(error)}`);

        return null;
    }
}

/**
 * True once two full windows are recorded and the best recent offer is within PLATEAU_TOLERANCE of the best
 * earlier one. A falling offer does not count, so a dip from spending never triggers an accept.
 * @param {number[]} offers
 * @returns {boolean}
 */
function hasPlateaued(offers) {
    if (offers.length < 2 * PLATEAU_WINDOW_CYCLES) return false;

    const earlierBest = Math.max(...offers.slice(0, PLATEAU_WINDOW_CYCLES));
    const recentBest = Math.max(...offers.slice(PLATEAU_WINDOW_CYCLES));

    return Math.abs(recentBest - earlierBest) <= earlierBest * PLATEAU_TOLERANCE;
}
