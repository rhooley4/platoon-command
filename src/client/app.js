// Client state shared by the client modules: the game being shown (app.S, a sim state), the player's selection and
// tools, transient effects, and the canvas/view size. Nothing here is part of the game: the sim never reads it.
export const app = {
  S: null,           // the sim state (src/sim/state.js)
  side: 'blue',      // the side this client plays
  difficulty: 'normal', // the computer opponent's level (AI_LEVELS in src/sim/ai.js), chosen on the help card
  sel: null, tool: null, details: false,           // selected element; 'smoke' aiming; Details sheet open
  supTool: null, supLine: null, supOpen: false,     // support aiming (SUPPORT key), Apache run start, support sheet
  sectorPrev: null, losPrev: null, routeTeam: null, // press-and-hold previews; the element a gesture works on
  lastGesture: null, lastTapTeam: null, routeDrag: false, holdTimer: null,
  legIds: {},        // per element: the leg number new waypoints get (planning only)
  tracers: [], blasts: [], trails: [],              // effects, from sim events
  fogDirty: true, acc: 0,                           // fog canvas needs a repaint; unspent real time for ticks
  rec: null          // the running turn's replay recorder (src/sim/record.js)
};
export const V = { W: 0, H: 0, dpr: 1, minS: 0.3 };  // canvas size (CSS px), pixel ratio, minimum zoom
export const cam = { x: 330, y: 700, s: 1 };
export const T = () => app.S.sides.blue.elements;   // the player's elements
export const E = () => app.S.sides.red.elements;    // the enemy's
export const $ = id => document.getElementById(id);
