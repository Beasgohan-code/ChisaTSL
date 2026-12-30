import { RUNTIME_CONTRACT_VERSION } from '../lib/runtime_client.js';

/**
 * Telegram Serverless endpoint: `endpoints/health.js`
 * Reports control-plane lifecycle without leaking secrets or claiming unverified voice playback.
 */
export default async function health() {
  return {
    ok: true,
    service: 'chisa-serverless-control-plane',
    contract_version: RUNTIME_CONTRACT_VERSION,
    playback: 'not_checked',
    timestamp: new Date().toISOString(),
  };
}
