import type { DifficultyLevel } from '../src/shared/types.ts';

export interface BktParams {
  pL0: number;
  pT: number;
  pS: number;
  pG: number;
}

export interface BktUpdateResult {
  priorMastery: number;
  posteriorGivenObs: number;
  updatedMastery: number;
  predictedCorrect: number;
}

export interface QuestionCandidate {
  id: string;
  conceptId: string;
  difficulty: DifficultyLevel;
}

export interface ScoredCandidate {
  questionId: string;
  conceptId: string;
  priorMastery: number;
  predictedCorrect: number;
  eigScore: number;
  rankingScore: number;
  activeMisconceptionOnConcept: boolean;
  selectionReason: string;
}

const STOPWORDS = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'of', 'in', 'on', 'at', 'to', 'for', 'with', 'by', 'from', 'as', 'into',
  'and', 'or', 'but', 'if', 'then', 'than', 'that', 'this', 'these', 'those',
  'it', 'its', 'which', 'who', 'whom', 'what', 'when', 'where', 'why', 'how',
  'can', 'could', 'will', 'would', 'should', 'may', 'might', 'must', 'does',
  'do', 'did', 'has', 'have', 'had', 'not', 'no', 'most', 'more', 'least',
  'best', 'following', 'statement', 'correctly', 'describes', 'given',
]);

function clampProb(p: number): number {
  return Math.min(0.99, Math.max(0.01, p));
}

export function adjustSlipGuessForDifficulty(
  baseSlip: number,
  baseGuess: number,
  difficulty: DifficultyLevel
): { pS: number; pG: number } {
  const delta = difficulty - 3; // -2 to +2
  const pS = clampProb(Math.min(0.32, Math.max(0.06, baseSlip + delta * 0.025)));
  const pG = clampProb(Math.min(0.34, Math.max(0.12, baseGuess - delta * 0.02)));
  return { pS, pG };
}

export function binaryEntropy(p: number): number {
  const clamped = clampProb(p);
  return -(clamped * Math.log2(clamped) + (1 - clamped) * Math.log2(1 - clamped));
}

export function predictCorrectProbability(
  pMastery: number,
  pS: number,
  pG: number
): number {
  const L = clampProb(pMastery);
  return clampProb(L * (1 - pS) + (1 - L) * pG);
}

export function updateBktMastery(
  currentMastery: number,
  params: BktParams,
  difficulty: DifficultyLevel,
  isCorrect: boolean
): BktUpdateResult {
  const prior = clampProb(currentMastery);
  const { pS, pG } = adjustSlipGuessForDifficulty(params.pS, params.pG, difficulty);
  const predictedCorrect = predictCorrectProbability(prior, pS, pG);

  const posteriorGivenObs = isCorrect
    ? clampProb((prior * (1 - pS)) / predictedCorrect)
    : clampProb((prior * pS) / (1 - predictedCorrect));

  const updatedMastery = clampProb(posteriorGivenObs + (1 - posteriorGivenObs) * params.pT);

  return {
    priorMastery: Number(prior.toFixed(4)),
    posteriorGivenObs: Number(posteriorGivenObs.toFixed(4)),
    updatedMastery: Number(updatedMastery.toFixed(4)),
    predictedCorrect: Number(predictedCorrect.toFixed(4)),
  };
}

export function computeExpectedInformationGain(
  currentMastery: number,
  params: BktParams,
  difficulty: DifficultyLevel
): { eig: number; predictedCorrect: number } {
  const prior = clampProb(currentMastery);
  const { pS, pG } = adjustSlipGuessForDifficulty(params.pS, params.pG, difficulty);
  const hPrior = binaryEntropy(prior);

  const pCorrect = predictCorrectProbability(prior, pS, pG);
  const pIncorrect = clampProb(1 - pCorrect);

  const postCorrect = clampProb((prior * (1 - pS)) / pCorrect);
  const postIncorrect = clampProb((prior * pS) / pIncorrect);

  const expectedPosteriorEntropy =
    pCorrect * binaryEntropy(postCorrect) + pIncorrect * binaryEntropy(postIncorrect);

  const eig = Math.max(0, hPrior - expectedPosteriorEntropy);
  return {
    eig: Number(eig.toFixed(5)),
    predictedCorrect: Number(pCorrect.toFixed(4)),
  };
}

/**
 * Selects the single most informative eligible question using EIG,
 * adjusted with light tie-breaking for active misconceptions and under-sampled concepts.
 * The caller MUST pass only questions NOT yet attempted in the current cycle.
 */
export function selectBestAdaptiveQuestion(
  eligibleCandidates: QuestionCandidate[],
  masteryByConcept: Map<string, { pMastery: number; attempts: number }>,
  paramsByConcept: Map<string, BktParams>,
  activeMisconceptionConcepts: Set<string>,
  recentConceptId: string | null
): ScoredCandidate | null {
  if (eligibleCandidates.length === 0) return null;

  let best: ScoredCandidate | null = null;

  for (const candidate of eligibleCandidates) {
    const params = paramsByConcept.get(candidate.conceptId) ?? {
      pL0: 0.25,
      pT: 0.14,
      pS: 0.12,
      pG: 0.25,
    };
    const state = masteryByConcept.get(candidate.conceptId) ?? {
      pMastery: params.pL0,
      attempts: 0,
    };

    const { eig, predictedCorrect } = computeExpectedInformationGain(
      state.pMastery,
      params,
      candidate.difficulty
    );

    const hasMisconception = activeMisconceptionConcepts.has(candidate.conceptId);
    const misconceptionBonus = hasMisconception ? 0.045 : 0;
    const noveltyBonus = state.attempts === 0 ? 0.015 : Math.max(0, 0.012 - state.attempts * 0.002);
    const repetitionPenalty = recentConceptId && candidate.conceptId === recentConceptId ? -0.02 : 0;

    // Slight target-difficulty alignment bonus around P(correct) ~ 0.55-0.75
    const challengeFit = Math.max(0, 0.01 - Math.abs(predictedCorrect - 0.62) * 0.02);

    const rankingScore = eig + misconceptionBonus + noveltyBonus + challengeFit + repetitionPenalty;

    let reason = 'Maximizes Expected Information Gain within remaining cycle pool';
    if (hasMisconception) {
      reason = 'Targets an active misconception while maximizing Expected Information Gain';
    } else if (state.attempts === 0) {
      reason = 'Calibrates an unassessed concept with high Expected Information Gain';
    } else if (state.pMastery < 0.5) {
      reason = 'Reinforces a developing concept near maximum uncertainty';
    } else if (state.pMastery >= 0.8) {
      reason = 'Verifies retention on a high-mastery concept in the current cycle';
    }

    const scored: ScoredCandidate = {
      questionId: candidate.id,
      conceptId: candidate.conceptId,
      priorMastery: Number(state.pMastery.toFixed(4)),
      predictedCorrect,
      eigScore: eig,
      rankingScore,
      activeMisconceptionOnConcept: hasMisconception,
      selectionReason: reason,
    };

    if (
      !best ||
      scored.rankingScore > best.rankingScore ||
      (Math.abs(scored.rankingScore - best.rankingScore) < 1e-6 &&
        scored.eigScore > best.eigScore) ||
      (Math.abs(scored.rankingScore - best.rankingScore) < 1e-6 &&
        Math.abs(scored.eigScore - best.eigScore) < 1e-6 &&
        scored.questionId.localeCompare(best.questionId) < 0)
    ) {
      best = scored;
    }
  }

  return best;
}

/* ---------- Semantic Deduplication Engine ---------- */

function stemWord(word: string): string {
  if (word.length <= 3) return word;
  return word
    .replace(/(ing|tion|sion|ment|ness|ity|ies|ied|ed|es|er|s)$/i, (match) => {
      if (match.toLowerCase() === 'ies' || match.toLowerCase() === 'ied') return 'y';
      return '';
    });
}

export function normalizeText(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenizeNormalized(input: string): string[] {
  const norm = normalizeText(input);
  if (!norm) return [];
  return norm
    .split(' ')
    .filter((w) => w.length > 1 && !STOPWORDS.has(w))
    .map(stemWord)
    .filter((w) => w.length > 1);
}

export function buildSemanticSignature(prompt: string, correctAnswerText: string): string {
  const promptTokens = Array.from(new Set(tokenizeNormalized(prompt))).sort();
  const ansTokens = Array.from(new Set(tokenizeNormalized(correctAnswerText))).sort();
  return `${promptTokens.slice(0, 14).join('|')}::${ansTokens.slice(0, 6).join('|')}`;
}

function charNgrams(text: string, n = 3): Map<string, number> {
  const clean = normalizeText(text).replace(/\s+/g, ' ');
  const map = new Map<string, number>();
  if (clean.length < n) {
    if (clean) map.set(clean, 1);
    return map;
  }
  for (let i = 0; i <= clean.length - n; i++) {
    const gram = clean.slice(i, i + n);
    map.set(gram, (map.get(gram) ?? 0) + 1);
  }
  return map;
}

function cosineSimilarity(a: Map<string, number>, b: Map<string, number>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (const [k, v] of a.entries()) {
    magA += v * v;
    const bv = b.get(k);
    if (bv) dot += v * bv;
  }
  for (const v of b.values()) {
    magB += v * v;
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom === 0 ? 0 : dot / denom;
}

function jaccardSimilarity(tokensA: string[], tokensB: string[]): number {
  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const t of setA) {
    if (setB.has(t)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export interface DuplicateCheckResult {
  isDuplicate: boolean;
  reason: string | null;
  matchedQuestionId: string | null;
  similarity: number;
}

export function checkDuplicateQuestion(
  candidatePrompt: string,
  candidateCorrectAnswer: string,
  existingQuestions: Array<{ id: string; prompt: string; correctAnswer: string; semanticSignature?: string | null }>
): DuplicateCheckResult {
  const candNorm = normalizeText(candidatePrompt);
  const candTokens = tokenizeNormalized(candidatePrompt);
  const candGrams = charNgrams(candidatePrompt, 3);
  const candAnsTokens = tokenizeNormalized(candidateCorrectAnswer);
  const candSig = buildSemanticSignature(candidatePrompt, candidateCorrectAnswer);

  let highestSim = 0;

  for (const existing of existingQuestions) {
    const existNorm = normalizeText(existing.prompt);
    if (candNorm && candNorm === existNorm) {
      return {
        isDuplicate: true,
        reason: 'Exact normalized question text already exists',
        matchedQuestionId: existing.id,
        similarity: 1,
      };
    }

    if (existing.semanticSignature && candSig === existing.semanticSignature) {
      return {
        isDuplicate: true,
        reason: 'Identical semantic concept and answer signature',
        matchedQuestionId: existing.id,
        similarity: 0.96,
      };
    }

    const existTokens = tokenizeNormalized(existing.prompt);
    const tokenSim = jaccardSimilarity(candTokens, existTokens);
    const gramSim = cosineSimilarity(candGrams, charNgrams(existing.prompt, 3));
    const ansSim = jaccardSimilarity(candAnsTokens, tokenizeNormalized(existing.correctAnswer));

    const combined = Math.max(tokenSim, gramSim * 0.92);
    if (combined > highestSim) highestSim = combined;

    if (tokenSim >= 0.62) {
      return {
        isDuplicate: true,
        reason: `High conceptual overlap (${Math.round(tokenSim * 100)}% stemmed token match)`,
        matchedQuestionId: existing.id,
        similarity: Number(tokenSim.toFixed(3)),
      };
    }

    if (gramSim >= 0.78) {
      return {
        isDuplicate: true,
        reason: `Near-duplicate phrasing (${Math.round(gramSim * 100)}% similarity)`,
        matchedQuestionId: existing.id,
        similarity: Number(gramSim.toFixed(3)),
      };
    }

    if (tokenSim >= 0.45 && ansSim >= 0.75) {
      return {
        isDuplicate: true,
        reason: `Same meaning and answer detected (${Math.round(tokenSim * 100)}% stem / ${Math.round(ansSim * 100)}% answer match)`,
        matchedQuestionId: existing.id,
        similarity: Number(((tokenSim + ansSim) / 2).toFixed(3)),
      };
    }
  }

  return {
    isDuplicate: false,
    reason: null,
    matchedQuestionId: null,
    similarity: Number(highestSim.toFixed(3)),
  };
}
