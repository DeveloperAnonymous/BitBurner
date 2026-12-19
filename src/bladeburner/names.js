const EXCLUDED_OPERATIONS = /^raid$/i; // Raid destroys communities and population

/**
 * @typedef {{ types: Record<string, string>, train: string, field: string, regen: string, diplomacy: string, contracts: string[], operations: string[], blackOps: string[] }} Names
 */

/**
 * Action names and type strings straight from the game's enums: free of RAM cost, and always the exact spelling the
 * API wants. Null if the enums aren't there. Shared by every Bladeburner script; it makes no Bladeburner API calls, so
 * importing it adds no RAM.
 * @param {NS} ns
 * @returns {Names | null}
 */
export function loadNames(ns) {
    const enums = ns.enums || {};
    const values = enumObject => (enumObject ? Object.values(enumObject) : []);
    const types = values(enums.BladeburnerActionType);
    const general = values(enums.BladeburnerGeneralActionName);
    const contracts = values(enums.BladeburnerContractName);
    const operations = values(enums.BladeburnerOperationName).filter(name => !EXCLUDED_OPERATIONS.test(name));
    const blackOps = values(enums.BladeburnerBlackOpName);
    if ([types, general, contracts, operations, blackOps].some(list => list.length === 0)) return null;

    const typeLike = (include, exclude) => types.find(type => include.test(type) && !(exclude && exclude.test(type)));
    const generalLike = pattern => general.find(name => pattern.test(name));

    return {
        types: { general: typeLike(/general/i), contract: typeLike(/contract/i), operation: typeLike(/operation/i, /black/i), blackOp: typeLike(/black/i) },
        train: generalLike(/^training/i),
        field: generalLike(/field analysis/i),
        regen: generalLike(/regeneration/i),
        diplomacy: generalLike(/diplomacy/i),
        contracts,
        operations,
        blackOps,
    };
}

/**
 * The type string for a contract, operation or black op, or null for a general action (which has no run count).
 * @param {Names} names
 * @param {string} name
 */
export function countableType(names, name) {
    if (names.contracts.includes(name)) return names.types.contract;
    if (names.operations.includes(name)) return names.types.operation;
    if (names.blackOps.includes(name)) return names.types.blackOp;

    return null;
}
