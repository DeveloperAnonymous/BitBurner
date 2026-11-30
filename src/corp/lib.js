import { reportFailure } from "/lib/report.js";
import { DIVISION_PLANS, GROWTH_ROUND, STATUS_PORT } from "/corp/config.js";

/**
 * Shared helpers for the corporation task scripts. Only start.js reads STATUS_PORT; tasks write to it so their
 * lines show up in the start.js log.
 */

/** @typedef {import("/corp/config.js").DivisionPlan} DivisionPlan */

/**
 * Prints a line in this script's log and forwards it to start.js.
 * @param {NS} ns
 * @param {string} line
 */
export function relay(ns, line) {
    ns.print(line);
    ns.port.write(STATUS_PORT, `${ns.getScriptName()}: ${line}`);
}

/**
 * Reports a failure in this script's log and forwards it to start.js.
 * @param {NS} ns
 * @param {string} message
 */
export function fail(ns, message) {
    reportFailure(ns, message);
    ns.port.write(STATUS_PORT, `${ns.getScriptName()}: FAILED: ${message}`);
}

/**
 * Runs one game action and reports it instead of crashing when the game throws.
 * @param {NS} ns
 * @param {string} label
 * @param {() => void} action
 * @returns {boolean} whether the action ran without an error
 */
export function guarded(ns, label, action) {
    try {
        action();

        return true;
    } catch (error) {
        fail(ns, `${label}: ${String(error)}`);

        return false;
    }
}

/**
 * Reads the round passed by start.js as the first argument.
 * @param {NS} ns
 * @returns {number | null} null after reporting a bad argument
 */
export function roundArgument(ns) {
    const round = Number(ns.args[0]);
    if (Number.isInteger(round) && round >= 1) return round;

    fail(ns, `bad round argument ${JSON.stringify(ns.args[0])}; start this script through /corp/start.js`);

    return null;
}

/**
 * @param {number} round
 * @returns {DivisionPlan[]} divisions that should exist in this round
 */
export function plannedDivisions(round) {
    return DIVISION_PLANS.filter(plan => plan.firstRound <= round);
}

/**
 * @param {number} round
 * @returns {boolean} whether open-ended growth spending is on
 */
export function isGrowthRound(round) {
    return round >= GROWTH_ROUND;
}

/**
 * Value for the highest round key not above the given round.
 * @param {import("/corp/config.js").RoundTable} table
 * @param {number} round
 * @returns {number}
 */
export function valueForRound(table, round) {
    const keys = Object.keys(table).map(Number).filter(key => key <= round);

    return table[Math.max(...keys)];
}

/**
 * @param {NS} ns
 * @param {number} amount
 * @returns {string}
 */
export function money(ns, amount) {
    return `$${ns.format.number(amount)}`;
}
