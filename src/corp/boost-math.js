/**
 * Boost material optimizer from the corporation docs (boost-material.md, Lagrange multiplier solution).
 * Pure math, no ns calls.
 */

/** A city's production multiplier is the product over boosts of (1 + PRODUCTION_PER_UNIT * units) ^ factor. */
const PRODUCTION_PER_UNIT = 0.002;

/** @typedef {{ name: CorpMaterialName, factor: number, size: number }} Boost */

/**
 * Units of each boost material that maximise the division production multiplier within the given space.
 * A material whose best amount comes out negative is dropped and the rest solved again.
 * @param {number} space warehouse space to fill
 * @param {Boost[]} boosts
 * @returns {Partial<Record<CorpMaterialName, number>>}
 */
export function optimalBoostUnits(space, boosts) {
    if (boosts.length === 0) return {};

    const factorSum = boosts.reduce((sum, boost) => sum + boost.factor, 0);
    const sizeSum = boosts.reduce((sum, boost) => sum + boost.size, 0);
    const units = boosts.map(boost => unitsFor(boost, space, factorSum, sizeSum));
    const worst = units.indexOf(Math.min(...units));
    if (units[worst] < 0) {
        const remaining = boosts.filter((_, index) => index !== worst);

        return { ...optimalBoostUnits(space, remaining), [boosts[worst].name]: 0 };
    }

    return Object.fromEntries(boosts.map((boost, index) => [boost.name, Math.floor(units[index])]));
}

/**
 * @param {Boost} boost
 * @param {number} space
 * @param {number} factorSum
 * @param {number} sizeSum
 * @returns {number}
 */
function unitsFor(boost, space, factorSum, sizeSum) {
    const otherFactors = factorSum - boost.factor;
    const otherSizes = sizeSum - boost.size;
    const spaceForBoost = (space - (boost.size / boost.factor * otherFactors - otherSizes) / PRODUCTION_PER_UNIT) * boost.factor / factorSum;

    return spaceForBoost / boost.size;
}
