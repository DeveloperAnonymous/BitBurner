import { EXPORT_AMOUNT, EXPORT_ROUTES } from "/corp-late/config.js";
import { guarded, relay } from "/corp-late/lib.js";

const EXPORT_UNLOCK = "Export";

/**
 * One-shot task started by /corp/start.js: keeps the same-city export routes from config.js in their priority
 * order once Export is unlocked. Routes are served first come, first served, so when the routes differ every
 * route for that material is cancelled (including ones added by hand) and the planned ones added again in order.
 * args: [round] (not used: routes only depend on which divisions exist)
 * @param {NS} ns
 */
export async function main(ns) {
    ns.disableLog("ALL");
    if (!ns.corporation.hasUnlock(EXPORT_UNLOCK)) return;

    const owned = ns.corporation.getCorporation().divisions;

    for (const route of EXPORT_ROUTES) {
        if (!owned.includes(route.from)) continue;

        const targets = route.to.filter(name => owned.includes(name));

        for (const city of ns.corporation.getDivision(route.from).cities) {
            if (!ns.corporation.hasWarehouse(route.from, city)) continue;

            const wanted = targets.filter(target => ns.corporation.hasWarehouse(target, city));
            syncRoutes(ns, { source: route.from, city, material: route.material, amount: route.amount ?? EXPORT_AMOUNT }, wanted);
        }
    }
}

/**
 * @param {NS} ns
 * @param {{ source: string, city: CityName, material: CorpMaterialName, amount: string }} shipment
 * @param {string[]} wanted target divisions in priority order, all in the same city
 */
function syncRoutes(ns, { source, city, material, amount }, wanted) {
    const current = ns.corporation.getMaterial(source, city, material).exports;
    const inOrder = current.length === wanted.length
        && current.every((route, index) => route.division === wanted[index] && route.city === city && route.amount === amount);
    if (inOrder) return;

    for (const route of current) {
        const label = `cancelExportMaterial ${source} ${city} -> ${route.division} ${route.city} ${material}`;
        if (!guarded(ns, label, () => ns.corporation.cancelExportMaterial(source, city, route.division, route.city, material))) return;
    }

    for (const target of wanted) {
        const label = `exportMaterial ${source} ${city} -> ${target} ${material}`;
        if (!guarded(ns, label, () => ns.corporation.exportMaterial(source, city, target, city, material, amount))) return;
    }

    relay(ns, `${source} ${city} exports ${material} to ${wanted.join(", ") || "nobody"}`);
}
