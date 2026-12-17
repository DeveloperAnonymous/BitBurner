import { DIVISION_PLANS, EXPORT_ROUTES } from "/corp-late/config.js";
import { fail, guarded } from "/corp-late/lib.js";

const FINISHED_PROGRESS = 100;
/**
 * Part of what the supplier can ship in a cycle (its last output plus its stock) that is handed out; the rest
 * covers a cycle where it makes a little less. Counting the stock matters: a supplier whose warehouse filled up
 * makes almost nothing, and shares based on output alone would keep its buyers from ever emptying it.
 */
const RATION_SHARE = 0.93;
const CYCLE_SECONDS = 10;

/**
 * @typedef {typeof EXPORT_ROUTES[number]} ExportRoute
 * @typedef {{ source: string, city: CityName, material: CorpMaterialName }} Supply
 */

/**
 * One-shot task started by /corp/start.js: caps what each product division makes so the material its supplier
 * exports covers all of it. Export routes are served first come, first served; without the cap the last
 * divisions on a route get nothing, buy the material on the market at quality 1, and their products' effective
 * rating (sqrt(rating) * input quality) collapses. An equal share for every buyer earns more than a full share
 * for most and none for the rest, because revenue grows only with the square root of output.
 * args: [round] (not used: the routes only depend on which divisions exist)
 * @param {NS} ns
 */
export async function main(ns) {
    ns.disableLog("ALL");
    const owned = ns.corporation.getCorporation().divisions;
    const productDivisions = DIVISION_PLANS.filter(plan => plan.role === "product" && owned.includes(plan.name)).map(plan => plan.name);

    for (const route of EXPORT_ROUTES) {
        if (!owned.includes(route.from)) continue;

        const buyers = route.to.filter(name => owned.includes(name));

        for (const city of ns.corporation.getDivision(route.from).cities) {
            rationCity(ns, { source: route.from, city, material: route.material }, {
                products: buyers.filter(name => productDivisions.includes(name)),
                others: buyers.filter(name => !productDivisions.includes(name)),
            });
        }
    }
}

/**
 * @param {NS} ns
 * @param {Supply} supply
 * @param {{ products: string[], others: string[] }} buyers product divisions get equal shares of what the others leave
 */
function rationCity(ns, { source, city, material }, buyers) {
    if (!ns.corporation.hasWarehouse(source, city)) return;

    const productBuyers = buyers.products.filter(name => ns.corporation.hasWarehouse(name, city));
    if (productBuyers.length === 0) return;

    const takenByOthers = buyers.others
        .filter(name => ns.corporation.hasWarehouse(name, city))
        .reduce((sum, name) => sum + ns.corporation.getMaterial(name, city, material).importAmount, 0);
    const supplied = ns.corporation.getMaterial(source, city, material);
    const available = supplied.productionAmount + supplied.stored / CYCLE_SECONDS;
    const share = Math.max(0, available - takenByOthers) * RATION_SHARE / productBuyers.length;

    for (const buyer of productBuyers) {
        const perUnit = materialPerUnit(ns, buyer, material);
        if (perUnit === undefined) {
            fail(ns, `${buyer} is on the ${material} route from ${source} but its products do not use ${material}; not rationed`);
            continue;
        }

        limitProducts(ns, buyer, city, share / perUnit);
    }
}

/**
 * @param {NS} ns
 * @param {string} divisionName
 * @param {CorpMaterialName} material
 * @returns {number | undefined} units of the material one unit of any of the division's products uses, undefined
 *   when they use none
 */
function materialPerUnit(ns, divisionName, material) {
    const industry = ns.corporation.getDivision(divisionName).industry;

    return ns.corporation.getIndustryData(industry).requiredMaterials[material];
}

/**
 * Splits the division's output allowance evenly over its finished products. A product still in development gets
 * the same cap, so it is already limited in the cycle it goes into production.
 * @param {NS} ns
 * @param {string} divisionName
 * @param {CityName} city
 * @param {number} unitsPerSecond total output the division's material share covers
 */
function limitProducts(ns, divisionName, city, unitsPerSecond) {
    const names = ns.corporation.getDivision(divisionName).products;
    const finished = names.filter(name => ns.corporation.getProduct(divisionName, city, name).developmentProgress >= FINISHED_PROGRESS);
    if (finished.length === 0) return;

    const limit = unitsPerSecond / finished.length;

    for (const name of names) {
        guarded(ns, `limitProductProduction ${divisionName} ${city} ${name}`, () => ns.corporation.limitProductProduction(divisionName, city, name, limit));
    }
}
