import { MAIN_PRODUCT_CITY, SELL_AMOUNT, SELL_PRICE } from "/corp-late/config.js";
import { advertFactor, markupShift } from "/corp-late/demand.js";
import { fail, guarded, plannedDivisions, relay, roundArgument } from "/corp-late/lib.js";
import { markupOf, nextProductMarkup, priceWithMarkup } from "/corp-late/pricing.js";

const MARKET_TA2 = "Market-TA.II";
const STARTING_MARKUP_SHARE = 0.01;
const RATING_PRICE_POWER = 1.5;
const ADVERT_FACTOR_FILE = "corp/advert-factors.txt";

/** @typedef {{ siblings: string[], demandShift: number }} Market siblings are the divisions of the same industry, this one included */
const FINISHED_PROGRESS = 100;

/**
 * One-shot task started by /corp/start.js, for product divisions: sells finished products in every city, priced
 * by /corp/pricing.js, or by Market-TA.II once researched. New products are started by develop.js.
 * args: [round]
 * @param {NS} ns
 */
export async function main(ns) {
    ns.disableLog("ALL");
    const round = roundArgument(ns);
    if (round === null) return;

    const owned = ns.corporation.getCorporation().divisions;
    const productDivisions = plannedDivisions(round).filter(plan => plan.role === "product" && owned.includes(plan.name));
    const factorsBefore = readAdvertFactors(ns);
    /** @type {Record<string, number>} */
    const factorsNow = {};

    for (const plan of productDivisions) {
        const division = ns.corporation.getDivision(plan.name);
        factorsNow[plan.name] = advertFactor(division, ns.corporation.getIndustryData(plan.industry).advertisingFactor ?? 0);
        if (!division.cities.includes(MAIN_PRODUCT_CITY)) continue;

        const siblings = productDivisions.filter(other => other.industry === plan.industry).map(other => other.name);
        manageProducts(ns, plan.name, { siblings, demandShift: markupShift(factorsBefore[plan.name], factorsNow[plan.name]) });
    }

    ns.write(ADVERT_FACTOR_FILE, JSON.stringify(factorsNow), "w");
}

/**
 * @param {NS} ns
 * @returns {Record<string, number>} each division's advertFactor when its prices were last set
 */
function readAdvertFactors(ns) {
    const text = ns.read(ADVERT_FACTOR_FILE);
    if (text === "") return {};

    try {
        return JSON.parse(text);
    } catch (error) {
        fail(ns, `could not parse ${ADVERT_FACTOR_FILE}, prices will not follow this pass's advertising: ${String(error)}`);

        return {};
    }
}

/**
 * @param {NS} ns
 * @param {string} divisionName
 * @param {Market} market
 */
function manageProducts(ns, divisionName, { siblings, demandShift }) {
    const division = ns.corporation.getDivision(divisionName);
    const products = division.products.map(name => ns.corporation.getProduct(divisionName, MAIN_PRODUCT_CITY, name));
    const finished = products.filter(product => product.developmentProgress >= FINISHED_PROGRESS);
    const hasMarketTa2 = ns.corporation.hasResearched(divisionName, MARKET_TA2);

    for (const product of finished) {
        if (hasMarketTa2) {
            enableMarketTa2(ns, divisionName, product.name);
            sellProductEverywhere(ns, divisionName, product);
            continue;
        }

        for (const city of division.cities) {
            const launchMarkup = startingMarkup(ns, siblings, city, product.rating);
            priceProduct(ns, divisionName, city, product.name, { launchMarkup, demandShift });
        }
    }
}

/**
 * getProduct does not expose the Market-TA.II setting, so it is set again every pass.
 * @param {NS} ns
 * @param {string} divisionName
 * @param {string} productName
 */
function enableMarketTa2(ns, divisionName, productName) {
    guarded(ns, `setProductMarketTA2 ${divisionName} ${productName}`, () => ns.corporation.setProductMarketTA2(divisionName, productName, true));
}

/**
 * @param {NS} ns
 * @param {string} divisionName
 * @param {Product} product
 */
function sellProductEverywhere(ns, divisionName, product) {
    if (product.desiredSellAmount === SELL_AMOUNT && product.desiredSellPrice === SELL_PRICE) return;

    const label = `sellProduct ${divisionName} ${product.name}`;
    const selling = guarded(ns, label, () => ns.corporation.sellProduct(divisionName, MAIN_PRODUCT_CITY, product.name, SELL_AMOUNT, SELL_PRICE, true));
    if (selling) relay(ns, `${divisionName} selling ${product.name} (rating ${product.rating.toFixed(1)}) in every city`);
}

/**
 * Without Market-TA.II: sells everything in this city at the price from /corp/pricing.js. A product's markup
 * limit is hidden and small next to its production cost, so the floor is just above cost; the price climbs while
 * the city sells out and drops below cost only to clear stock nobody buys.
 * @param {NS} ns
 * @param {string} divisionName
 * @param {CityName} city
 * @param {string} productName
 * @param {{ launchMarkup: number, demandShift: number }} guide launchMarkup is where a product not on sale yet
 *   starts; demandShift moves a markup above cost by what advertising did to demand since it was set
 */
function priceProduct(ns, divisionName, city, productName, { launchMarkup, demandShift }) {
    const product = ns.corporation.getProduct(divisionName, city, productName);
    const onSale = product.desiredSellAmount === SELL_AMOUNT;
    const cycle = {
        markup: markupOf(product.desiredSellPrice, product.productionCost),
        sold: product.actualSellAmount,
        stored: product.stored,
        produced: product.productionAmount,
        floor: product.productionCost * STARTING_MARKUP_SHARE,
    };
    const fromSales = onSale ? nextProductMarkup(cycle, product.productionCost) : Math.max(launchMarkup, cycle.floor);
    const markup = fromSales > 0 ? fromSales * demandShift : fromSales;
    const label = `sellProduct ${divisionName} ${city} ${productName}`;
    const selling = guarded(ns, label, () => ns.corporation.sellProduct(divisionName, city, productName, SELL_AMOUNT, priceWithMarkup(markup), false));
    if (selling && !onSale) relay(ns, `${divisionName} ${city} selling ${productName} (rating ${product.rating.toFixed(1)})`);
}

/**
 * Markup for a product not on sale yet, taken from the products already selling in this city in every division
 * of the same industry: the best markup per rating ^ RATING_PRICE_POWER, scaled to the new rating. Observed
 * prices grow about with the square of the rating; the lower power keeps the start below what the product can
 * fetch, so it sells out and only has to climb.
 * @param {NS} ns
 * @param {string[]} siblings divisions of the same industry, this one included
 * @param {CityName} city
 * @param {number} rating
 * @returns {number} 0 when nothing comparable is on sale
 */
function startingMarkup(ns, siblings, city, rating) {
    const markupPerRating = siblings
        .filter(name => ns.corporation.getDivision(name).cities.includes(city))
        .flatMap(name => ns.corporation.getDivision(name).products.map(product => ns.corporation.getProduct(name, city, product)))
        .filter(product => product.developmentProgress >= FINISHED_PROGRESS && product.desiredSellAmount === SELL_AMOUNT && product.rating > 0)
        .map(product => markupOf(product.desiredSellPrice, product.productionCost) / product.rating ** RATING_PRICE_POWER);

    return Math.max(0, ...markupPerRating) * rating ** RATING_PRICE_POWER;
}
