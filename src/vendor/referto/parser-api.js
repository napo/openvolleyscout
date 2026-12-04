// Public entry of the scoresheet parser and its analyses: what other apps (OpenVolleyScout) use from this repository.
// Browser APIs (canvas for the OCR) are fine; React and saved app settings are not.
// Everything reachable from here must stay free of React, the store and any UI module: the test
// tests/parser-api.test.js follows the imports and fails otherwise. Keep this file small and stable;
// a change of a returned shape needs a new tag (the other apps pin the tag they copy from).
export { importPdf } from './pdf.js'
export { setRallies } from './rallies.js'
export { setStates, matchStates } from './rally-state.js'
export { SUPPORTED_SOFTWARE } from './pdf-parser.js'
// Analyses other apps reuse. analyze() reads the team called "own" of the scoresheet: swapTeams() turns
// a scoresheet around to analyze the other one. Setters come from roster entries marked isSetter.
export { analyze } from './analysis.js'
export { swapTeams } from './match-teams.js'
