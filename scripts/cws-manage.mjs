// Looks at or changes the store item by hand (cws-manage.yml): `status`
// prints fetchStatus whole, `cancel` withdraws the submission under review
// (cancelSubmission) and then prints fetchStatus.
import { api, call, item } from './cws-api.mjs';

const action = process.argv[2] ?? 'status';
if (!['status', 'cancel'].includes(action)) throw new Error(`unknown action ${action}: status or cancel`);

if (action === 'cancel') await call('POST', `${api}/v2/${item}:cancelSubmission`);
await call('GET', `${api}/v2/${item}:fetchStatus`);
