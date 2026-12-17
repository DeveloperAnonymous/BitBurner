import { SELL_AMOUNT, SELL_PRICE } from "/corp/config.js";
import { guarded, plannedDivisions, relay, roundArgument } from "/corp/lib.js";

const SMART_SUPPLY = "Smart Supply";
/** The docs advise "leftovers": use stored input materials before buying more. */
const SMART_SUPPLY_OPTION = "leftovers";

/**
 * One-shot task started by /corp/start.js: turns Smart Supply on for every warehouse once it is unlocked, and
 * sells every produced material at market price. Product sales are handled by products.js.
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
        if (material.desiredSellAmount === SELL_AMOUNT && material.desiredSellPrice === SELL_PRICE) continue;

        const label = `sellMaterial ${divisionName} ${city} ${output}`;
        if (guarded(ns, label, () => ns.corporation.sellMaterial(divisionName, city, output, SELL_AMOUNT, SELL_PRICE))) {
            relay(ns, `${divisionName} ${city} selling ${output} at ${SELL_AMOUNT}/${SELL_PRICE}`);
        }
    }
}
