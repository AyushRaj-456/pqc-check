/**
 * ESM re-export of core/scoring-lib.js for unit tests and module consumers.
 */
import "./scoring-lib.js";

const api = globalThis.__checkPqcScoring;

export const THRESHOLDS = api.THRESHOLDS;
export const DICTIONARIES = api.DICTIONARIES;
export const tokenize = api.tokenize;
export const scoreDescriptor = api.scoreDescriptor;
