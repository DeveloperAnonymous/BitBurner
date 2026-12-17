import { FUND_SHARE, MAIN_PRODUCT_CITY, SELL_AMOUNT, SELL_PRICE } from "/corp/config.js";
import { guarded, money, plannedDivisions, relay, roundArgument } from "/corp/lib.js";

const MARKET_TA2 = "Market-TA.II";
const FINISHED_PROGRESS = 100;
const VERSION_SEPARATOR = "-v";

/**
 * One-shot task started by /corp/start.js, for product divisions: sells finished products in every city (with
 * Market-TA.II pricing once researched) and keeps one product in development in the main city, discontinuing
 * the lowest-rated finished product when all product slots are full.
 * args: [round]
 * @param {NS} ns
 */
export async function main(ns) {
    ns.disableLog("ALL");
    const round = roundArgument(ns);
    if (round === null) return;

    const owned = ns.corporation.getCorporation().divisions;
    const productDivisions = plannedDivisions(round).filter(plan => plan.role === "product" && owned.includes(plan.name));

    for (const plan of productDivisions) {
        if (!ns.corporation.getDivision(plan.name).cities.includes(MAIN_PRODUCT_CITY)) continue;

        manageProducts(ns, plan.name);
    }
}

/**
 * @param {NS} ns
 * @param {string} divisionName
 */
function manageProducts(ns, divisionName) {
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

        for (const city of division.cities) priceByFeedback(ns, divisionName, city, product.name);
    }

    if (finished.length < products.length) return;
    if (products.length >= division.maxProducts && !discontinueWorst(ns, divisionName, finished)) return;

    startNextProduct(ns, divisionName, division.products);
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
 * @param {NS} ns
 * @param {string} divisionName
 * @param {Product[]} finished
 * @returns {boolean} whether a product slot was freed
 */
function discontinueWorst(ns, divisionName, finished) {
    if (finished.length === 0) return false;

    const worst = finished.reduce((low, product) => product.rating < low.rating ? product : low);
    const label = `discontinueProduct ${divisionName} ${worst.name}`;
    if (!guarded(ns, label, () => ns.corporation.discontinueProduct(divisionName, worst.name))) return false;

    relay(ns, `${divisionName} discontinued ${worst.name} (rating ${worst.rating.toFixed(1)})`);

    return true;
}

/**
 * Starts the next version in the main city, investing a small share of funds in design and marketing.
 * @param {NS} ns
 * @param {string} divisionName
 * @param {string[]} productNames
 */
function startNextProduct(ns, divisionName, productNames) {
    const funds = ns.corporation.getCorporation().funds;
    if (funds <= 0) return;

    const name = nextProductName(divisionName, productNames);
    const design = funds * FUND_SHARE.productDesign;
    const marketing = funds * FUND_SHARE.productMarketing;
    const label = `makeProduct ${divisionName} ${name}`;
    if (!guarded(ns, label, () => ns.corporation.makeProduct(divisionName, MAIN_PRODUCT_CITY, name, design, marketing))) return;

    relay(ns, `${divisionName} started ${name} with ${money(ns, design + marketing)}`);
}

/**
 * @param {string} divisionName
 * @param {string[]} productNames
 * @returns {string} one version above the highest current version
 */
function nextProductName(divisionName, productNames) {
    const prefix = `${divisionName}${VERSION_SEPARATOR}`;
    const versions = productNames
        .filter(name => name.startsWith(prefix))
        .map(name => Number(name.slice(prefix.length)))
        .filter(Number.isInteger);

    return `${prefix}${Math.max(0, ...versions) + 1}`;
}

const PRICE_PREFIX = "MP+";
const CYCLE_SECONDS = 10;
const SOLD_OUT_RAISE = 2;
const SOLD_OUT_STOCK_SHARE = 0.01;
const UNSOLD_CUT = 2;

/**
 * Without Market-TA.II: sells all stock in this city at a markup over production cost found from last cycle's
 * sales. It takes Tobacco about 75k RP to get Market-TA.II, and until then a product sold at cost earns nothing.
 * @param {NS} ns
 * @param {string} divisionName
 * @param {CityName} city
 * @param {string} productName
 */
function priceByFeedback(ns, divisionName, city, productName) {
    const product = ns.corporation.getProduct(divisionName, city, productName);
    const price = `${PRICE_PREFIX}${nextMarkup(product)}`;
    guarded(ns, `sellProduct ${divisionName} ${city} ${productName}`, () => ns.corporation.sellProduct(divisionName, city, productName, SELL_AMOUNT, price, false));
}

/**
 * Above the hidden markup limit sales fall with the square of the markup, so the markup that would have sold
 * everything on offer is markup * sqrt(sold / offered). A city that sold out gets a higher markup to find the limit.
 * @param {Product} product
 * @returns {number} markup over production cost for the coming cycle
 */
function nextMarkup(product) {
    const price = String(product.desiredSellPrice);
    const current = price.startsWith(PRICE_PREFIX) ? Number(price.slice(PRICE_PREFIX.length)) : 0;
    if (!(current > 0)) return product.productionCost;
    if (product.actualSellAmount <= 0) return product.stored > 0 ? current / UNSOLD_CUT : current;
    if (product.stored <= product.actualSellAmount * CYCLE_SECONDS * SOLD_OUT_STOCK_SHARE) return current * SOLD_OUT_RAISE;

    const offered = product.stored / CYCLE_SECONDS + product.productionAmount;

    return current * Math.sqrt(product.actualSellAmount / offered);
}
