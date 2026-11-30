const HACKING_STATS = ["hack", "cha"];
const COMBAT_STATS = ["str", "def", "dex", "agi"];

// Community-tuned curve: about 1.65 for fresh members, falling toward 1.05 as multipliers grow, because late
// ascensions add less but are recovered quickly.
const THRESHOLD_BASE = 1.66;
const THRESHOLD_SPREAD = 0.62;
const THRESHOLD_SCALE = 2;
const THRESHOLD_EXPONENT = 2.24;

/**
 * Geometric mean of the ascension result multipliers for the stats this gang type uses.
 * @param {GangMemberAscension} result
 * @param {boolean} isHacking
 */
export function ascensionGain(result, isHacking) {
    return geometricMean(statsFor(isHacking).map(stat => result[stat]));
}

/**
 * Smallest ascension gain worth taking for this member, given the multipliers they already have.
 * @param {GangMemberInfo} member
 * @param {boolean} isHacking
 */
export function ascendThreshold(member, isHacking) {
    const multiplier = geometricMean(statsFor(isHacking).map(stat => member[`${stat}_asc_mult`]));

    return THRESHOLD_BASE - THRESHOLD_SPREAD / Math.exp(Math.pow(THRESHOLD_SCALE / multiplier, THRESHOLD_EXPONENT));
}

/** @param {boolean} isHacking */
function statsFor(isHacking) {
    return isHacking ? HACKING_STATS : COMBAT_STATS;
}

/** @param {number[]} values */
function geometricMean(values) {
    return Math.pow(values.reduce((product, value) => product * value, 1), 1 / values.length);
}
