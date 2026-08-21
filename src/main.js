import { Actor, log } from 'apify';
import { fetchPackages } from './nuget.js';

await Actor.init();

const input = (await Actor.getInput()) ?? {};
const { packageIds = ['Newtonsoft.Json'] } = input;

if (!Array.isArray(packageIds) || packageIds.length === 0) {
    throw new Error('Input "packageIds" must be a non-empty array, e.g. ["Newtonsoft.Json"].');
}

/** Must match the event name configured in this Actor's pay-per-event pricing on Apify. */
const PACKAGE_LOOKUP_EVENT = 'package-lookup';

const results = await fetchPackages(packageIds);

for (const result of results) {
    await Actor.pushData(result);
}

await Actor.charge({ eventName: PACKAGE_LOOKUP_EVENT });

log.info(`Pushed ${results.length} package(s)`);

await Actor.exit();
