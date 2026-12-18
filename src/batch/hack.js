const REPORT_PORT = 12;

/** @param {NS} ns */
export async function main(ns) {
    const [target, landAt] = ns.args;
    if (typeof target !== "string" || typeof landAt !== "number") {
        ns.tprint(`batch/hack.js needs (target, landAtMs, tag), got ${JSON.stringify(ns.args)}`);

        return;
    }

    const additionalMsec = landAt - Date.now() - ns.getHackTime(target);
    if (additionalMsec < 0) {
        ns.port.write(REPORT_PORT, { kind: "late", script: "hack" });

        return;
    }

    const stolen = await ns.hack(target, { additionalMsec });
    ns.port.write(REPORT_PORT, { kind: "hack", money: stolen });
}
