import {
    FINISHED_PRODUCTS_TO_ACCEPT,
    LAST_OFFER_ROUND,
    MAIN_PRODUCT_CITY,
    MARKET_TA2_ROUND,
    OFFER_HISTORY_FILE,
    OFFER_TARGET,
    PLATEAU_TOLERANCE,
    PLATEAU_WINDOW_CYCLES,
    SECOND_ROUND_RP,
} from "/corp/config.js";
import { fail, money, plannedDivisions, relay, roundArgument } from "/corp/lib.js";

const MARKET_TA2 = "Market-TA.II";
const FINISHED_PROGRESS = 100;
const PRODUCT_ROUND = 3;

/**
 * @typedef {{ round: number, offers: number[] }} OfferHistory
 * @typedef {import("/corp/config.js").DivisionPlan} DivisionPlan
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
    const offers = recordOffer(ns, round, offer);
    const waitingFor = unreadyReason(ns, round);
    const status = `round ${round} | funds ${money(ns, corporation.funds)} | profit ${profit}/s | offer ${money(ns, offer)} of ${money(ns, target)}`;
    relay(ns, waitingFor ? `${status} | waiting: ${waitingFor}` : status);
    if (waitingFor) return;

    if (offer >= target) {
        acceptOffer(ns, round, offer, "target reached");

        return;
    }

    if (hasPlateaued(offers)) acceptOffer(ns, round, offer, `offer held steady for ${PLATEAU_WINDOW_CYCLES} cycles`);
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
 * @param {NS} ns
 * @param {DivisionPlan} plan
 * @param {number} round
 * @returns {string | null}
 */
function divisionUnreadyReason(ns, plan, round) {
    const division = ns.corporation.getDivision(plan.name);
    const cityCount = Object.values(ns.enums.CityName).length;
    if (division.cities.length < cityCount) return `${plan.name} in ${division.cities.length}/${cityCount} cities`;

    const neededRp = round === 2 ? SECOND_ROUND_RP[plan.name] : undefined;
    if (neededRp !== undefined && division.researchPoints < neededRp) return `${plan.name} RP ${Math.floor(division.researchPoints)}/${neededRp}`;
    if (plan.role !== "product" || round < PRODUCT_ROUND) return null;

    const finished = division.products.filter(name => ns.corporation.getProduct(plan.name, MAIN_PRODUCT_CITY, name).developmentProgress >= FINISHED_PROGRESS);
    if (finished.length < FINISHED_PRODUCTS_TO_ACCEPT) return `${plan.name} has ${finished.length}/${FINISHED_PRODUCTS_TO_ACCEPT} finished products`;
    if (round >= MARKET_TA2_ROUND && !ns.corporation.hasResearched(plan.name, MARKET_TA2)) return `${plan.name} needs ${MARKET_TA2}`;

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
