const BLOCKLIST_PATTERNS: RegExp[] = [
  /\b(kill\s+yourself|kys|murder|bomb\s+threat|shoot\s+you)\b/i,
  /\b(f+u+c+k+|s+h+i+t+|b+i+t+c+h+|a+s+s+h+o+l+e+|c+u+n+t+|n+i+g+g+e*r+|f+a+g+g*o+t+|r+e+t+a+r+d+)\b/i,
  /\b(free\s+crypto|whatsapp\s+me\s+\+\d|click\s+here\s+to\s+win|buy\s+followers)\b/i,
  /(.)\1{9,}/i, // extreme character spam e.g. aaaaaaaaaa
];

export function sanitizeChatText(input: string): string {
  return input
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 280);
}

export function isLocallyBlocked(text: string): boolean {
  return BLOCKLIST_PATTERNS.some((pattern) => pattern.test(text));
}
