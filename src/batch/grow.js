const REPORT_PORT = 12;

/** @param {NS} ns */
export async function main(ns) {
    const [target, landAt] = ns.args;
    if (typeof target !== "string" || typeof landAt !== "number") {
        ns.tprint(`batch/grow.js needs (target, landAtMs, tag), got ${JSON.stringify(ns.args)}`);

        return;
    }

    const additionalMsec = landAt - Date.now() - ns.getGrowTime(target);
    if (additionalMsec < 0) ns.port.write(REPORT_PORT, { kind: "late", script: "grow" });

    await ns.grow(target, { additionalMsec: Math.max(0, additionalMsec) });
}
