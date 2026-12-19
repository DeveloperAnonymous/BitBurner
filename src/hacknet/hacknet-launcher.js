const SERVER_SCRIPT = "/hacknet/hacknet-server.js"; // Hacknet Server manager (hashes)
const NODE_SCRIPT = "/hacknet/hacknet.js";          // your regular Hacknet Node manager
const HACKNET_SERVER_SOURCE_FILE = 9;

/**
 * Starts the right Hacknet manager. Hacknet Servers exist once you own Source-File 9 or are inside BitNode 9, so it
 * runs hacknet-server.js then, and your regular hacknet.js otherwise. Any arguments you give it are passed straight on
 * to whichever script it starts, and it won't start a second copy of a manager that is already running.
 *
 * run /hacknet-launcher.js [arguments for the script it starts]
 * @param {NS} ns
 */
export async function main(ns) {
    const script = hasHacknetServers(ns) ? SERVER_SCRIPT : NODE_SCRIPT;

    if (!ns.fileExists(script, "home")) {
        ns.tprint(`hacknet-launcher.js: ${script} doesn't exist on home.`);
        return;
    }
    if (ns.ps("home").some(process => process.filename === script.replace(/^\//, "") || process.filename === script)) {
        ns.tprint(`hacknet-launcher.js: ${script} is already running.`);
        return;
    }

    const pid = ns.run(script, 1, ...ns.args);
    ns.tprint(pid === 0
        ? `hacknet-launcher.js: couldn't start ${script} (not enough free RAM on home?).`
        : `hacknet-launcher.js: started ${script}.`);
}

/**
 * @param {NS} ns
 * @returns {boolean}
 */
function hasHacknetServers(ns) {
    const reset = ns.getResetInfo();

    return reset.currentNode === HACKNET_SERVER_SOURCE_FILE || (reset.ownedSF.get(HACKNET_SERVER_SOURCE_FILE) || 0) > 0;
}
