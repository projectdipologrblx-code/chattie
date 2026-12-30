export interface ModerationResult {
  allowed: boolean;
  category?: string;
  severity?: "minor" | "moderate" | "serious" | "critical";
  reason?: string;
}

/**
 * Safe baseline rules only. This is NOT a complete language model or a reliable
 * Filipino/Taglish classifier. Replace/extend behind this interface and evaluate
 * against a consented, representative test set before production launch.
 */
const criticalPatterns = [
  /\bi will (kill|hurt) you\b/i,
  /\bi am going to (kill|hurt) you\b/i,
  /\b(susunugin kita|papatayin kita|sasaktan kita)\b/i
];
const abusePatterns = [/\b(go kill yourself|kys)\b/i];

export function moderateText(text: string): ModerationResult {
  const normalized = text.normalize("NFKC").trim();
  if (!normalized) return { allowed: false, category: "invalid", severity: "minor", reason: "Empty message." };
  if (criticalPatterns.some(p => p.test(normalized))) {
    return { allowed: false, category: "threat", severity: "critical", reason: "Potential threat requires review." };
  }
  if (abusePatterns.some(p => p.test(normalized))) {
    return { allowed: false, category: "harassment", severity: "moderate", reason: "Potential abusive language." };
  }
  return { allowed: true };
}
