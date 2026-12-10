import { initializePlatform } from './platform.js';

let initialization;

export function ensurePlatform() {
  initialization ||= initializePlatform().catch((error) => {
    initialization = undefined;
    console.error('Platform initialization failed:', error.message);
    throw error;
  });
  return initialization;
}
