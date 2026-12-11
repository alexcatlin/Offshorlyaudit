import { scoreChecks } from '../../shared/checks.js';
import type { CheckResult, Section } from '../../shared/types.js';

export const buildSection = (checks: CheckResult[]): Section => ({ score: scoreChecks(checks), checks });
