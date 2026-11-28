// The simulation's public API: pure ES modules, no DOM, deterministic (docs/design.md, "Architecture").
// Runs the same in the browser (bundled into dist/index.html) and in Node (a future authoritative server).
export * from './config.js';
export * from './rng.js';
export * from './terrain.js';
export * from './path.js';
export * from './units.js';
export * from './state.js';
export * from './sight.js';
export * from './combat.js';
export * from './support.js';
export * from './orders.js';
export * from './turn.js';
export * from './view.js';
export * from './ai.js';
export * from './record.js';
