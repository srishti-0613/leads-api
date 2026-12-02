// Prints a random API key, e.g. for the API_KEYS env var.
import { randomBytes } from 'node:crypto';

console.log(`lk_${randomBytes(24).toString('base64url')}`);
