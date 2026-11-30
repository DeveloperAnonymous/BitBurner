/**
 * The game's gang formulas (src/Gang/formulas/formulas.ts), computed without Formulas.exe. Respect and money skip the
 * BitNode softcap exponent: it is the same for every task, so it never changes which task ranks highest.
 */

const RESPECT_DIFFICULTY = 4;
const WANTED_DIFFICULTY = 3.5;
const MONEY_DIFFICULTY = 3.2;
const RESPECT_SCALE = 11;
const MONEY_SCALE = 5;
const MIN_TERRITORY_MULT = 0.005;
const WANTED_DROP_SCALE = 0.4;
const WANTED_RISE_SCALE = 7;
const WANTED_WEIGHT_SCALE = 3;
const WANTED_EXPONENT = 0.8;
const MAX_WANTED_GAIN = 100;

/**
 * Respect per tick before the BitNode softcap, for ranking tasks.
 * @param {GangGenInfo} gang
 * @param {GangMemberInfo} member
 * @param {GangTaskStats} task
 */
export function respectScore(gang, member, task) {
    const weight = statWeight(task, member) - RESPECT_DIFFICULTY * task.difficulty;
    if (task.baseRespect === 0 || weight <= 0) return 0;

    return RESPECT_SCALE * task.baseRespect * weight * territoryMult(gang, task.territory.respect) * wantedPenalty(gang);
}

/**
 * Money per tick before the BitNode softcap, for ranking tasks.
 * @param {GangGenInfo} gang
 * @param {GangMemberInfo} member
 * @param {GangTaskStats} task
 */
export function moneyScore(gang, member, task) {
    const weight = statWeight(task, member) - MONEY_DIFFICULTY * task.difficulty;
    if (task.baseMoney === 0 || weight <= 0) return 0;

    return MONEY_SCALE * task.baseMoney * weight * territoryMult(gang, task.territory.money) * wantedPenalty(gang);
}

/**
 * Exact wanted level change per tick; negative for tasks such as Vigilante Justice.
 * @param {GangGenInfo} gang
 * @param {GangMemberInfo} member
 * @param {GangTaskStats} task
 */
export function wantedGain(gang, member, task) {
    const weight = statWeight(task, member) - WANTED_DIFFICULTY * task.difficulty;
    if (task.baseWanted === 0 || weight <= 0) return 0;

    const territory = territoryMult(gang, task.territory.wanted);
    if (task.baseWanted < 0) return WANTED_DROP_SCALE * task.baseWanted * weight * territory;

    return Math.min(MAX_WANTED_GAIN, (WANTED_RISE_SCALE * task.baseWanted) / Math.pow(WANTED_WEIGHT_SCALE * weight * territory, WANTED_EXPONENT));
}

/**
 * @param {GangTaskStats} task
 * @param {GangMemberInfo} member
 */
function statWeight(task, member) {
    return (task.hackWeight * member.hack + task.strWeight * member.str + task.defWeight * member.def
        + task.dexWeight * member.dex + task.agiWeight * member.agi + task.chaWeight * member.cha) / 100;
}

/**
 * @param {GangGenInfo} gang
 * @param {number} exponent
 */
function territoryMult(gang, exponent) {
    return Math.max(MIN_TERRITORY_MULT, Math.pow(gang.territory * 100, exponent) / 100);
}

/** @param {GangGenInfo} gang */
function wantedPenalty(gang) {
    return gang.respect / (gang.respect + gang.wantedLevel);
}
