import { FUND_SHARE, MAIN_PRODUCT_CITY } from "/corp-late/config.js";
import { guarded, money, plannedDivisions, relay, roundArgument } from "/corp-late/lib.js";

const FINISHED_PROGRESS = 100;
const VERSION_SEPARATOR = "-v";

/**
 * One-shot task started by /corp/start.js, for product divisions: keeps one product in development in the main
 * city, discontinuing the lowest-rated finished product when all product slots are full. It runs before the
 * buying tasks: a product's rating and markup limit both grow with the money invested when it starts, and by
 * the end of a pass the cycle's income is spent.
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
        if (ns.corporation.getDivision(plan.name).cities.includes(MAIN_PRODUCT_CITY)) developNext(ns, plan.name);
    }
}

/**
 * @param {NS} ns
 * @param {string} divisionName
 */
function developNext(ns, divisionName) {
    const division = ns.corporation.getDivision(divisionName);
    const products = division.products.map(name => ns.corporation.getProduct(divisionName, MAIN_PRODUCT_CITY, name));
    const finished = products.filter(product => product.developmentProgress >= FINISHED_PROGRESS);
    if (finished.length < products.length) return;
    if (products.length >= division.maxProducts && !discontinueWorst(ns, divisionName, finished)) return;

    startNextProduct(ns, divisionName, division.products);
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
