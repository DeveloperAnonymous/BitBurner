import { SELL_AMOUNT } from "/corp-late/config.js";
import { guarded, plannedDivisions, relay, roundArgument } from "/corp-late/lib.js";
import { markupOf, nextMaterialMarkup, priceWithMarkup } from "/corp-late/pricing.js";

const SMART_SUPPLY = "Smart Supply";
/** The docs advise "leftovers": use stored input materials before buying more. */
const SMART_SUPPLY_OPTION = "leftovers";

/**
 * One-shot task started by /corp/start.js: turns Smart Supply on for every warehouse once it is unlocked (until
 * then inputs.js orders the inputs), and sells every produced material at the price from /corp/pricing.js.
 * Product sales are handled by products.js.
 * args: [round]
 * @param {NS} ns
 */
export async function main(ns) {
    ns.disableLog("ALL");
    const round = roundArgument(ns);
    if (round === null) return;

    const owned = ns.corporation.getCorporation().divisions;
    const hasSmartSupply = ns.corporation.hasUnlock(SMART_SUPPLY);

    for (const plan of plannedDivisions(round)) {
        if (!owned.includes(plan.name)) continue;

        const industry = ns.corporation.getIndustryData(plan.industry);
        const inputs = /** @type {CorpMaterialName[]} */ (Object.keys(industry.requiredMaterials));
        const outputs = industry.producedMaterials ?? [];

        for (const city of ns.corporation.getDivision(plan.name).cities) {
            if (!ns.corporation.hasWarehouse(plan.name, city)) continue;

            if (hasSmartSupply) enableSmartSupply(ns, plan.name, city, inputs);
            sellOutputs(ns, plan.name, city, outputs);
        }
    }
}

/**
 * @param {NS} ns
 * @param {string} divisionName
 * @param {CityName} city
 * @param {CorpMaterialName[]} inputs
 */
function enableSmartSupply(ns, divisionName, city, inputs) {
    if (ns.corporation.getWarehouse(divisionName, city).smartSupplyEnabled) return;

    const label = `setSmartSupply ${divisionName} ${city}`;
    if (!guarded(ns, label, () => ns.corporation.setSmartSupply(divisionName, city, true))) return;

    for (const input of inputs) {
        const optionLabel = `setSmartSupplyOption ${divisionName} ${city} ${input}`;
        guarded(ns, optionLabel, () => ns.corporation.setSmartSupplyOption(divisionName, city, input, SMART_SUPPLY_OPTION));
        guarded(ns, `buyMaterial ${divisionName} ${city} ${input} 0`, () => ns.corporation.buyMaterial(divisionName, city, input, 0));
    }

    relay(ns, `${divisionName} ${city} Smart Supply on (${SMART_SUPPLY_OPTION})`);
}

/**
 * @param {NS} ns
 * @param {string} divisionName
 * @param {CityName} city
 * @param {CorpMaterialName[]} outputs
 */
function sellOutputs(ns, divisionName, city, outputs) {
    for (const output of outputs) {
        const material = ns.corporation.getMaterial(divisionName, city, output);
        const price = priceWithMarkup(materialMarkup(ns, material));
        if (material.desiredSellAmount === SELL_AMOUNT && material.desiredSellPrice === price) continue;

        const label = `sellMaterial ${divisionName} ${city} ${output}`;
        const selling = guarded(ns, label, () => ns.corporation.sellMaterial(divisionName, city, output, SELL_AMOUNT, price));
        if (selling && material.desiredSellAmount !== SELL_AMOUNT) relay(ns, `${divisionName} ${city} selling ${output}`);
    }
}

/**
 * Markup over market price for a material, from last cycle's sales of what was not exported.
 * @param {NS} ns
 * @param {Material} material
 * @returns {number}
 */
function materialMarkup(ns, material) {
    const exported = material.exports
        .map(route => ns.corporation.getMaterial(route.division, route.city, material.name).importAmount)
        .reduce((sum, amount) => sum + amount, 0);
    const cycle = {
        markup: markupOf(material.desiredSellPrice, material.marketPrice),
        sold: material.actualSellAmount,
        stored: material.stored,
        produced: material.productionAmount - exported,
        floor: material.quality / ns.corporation.getMaterialData(material.name).baseMarkup,
    };

    return nextMaterialMarkup(cycle, material.marketPrice);
}
