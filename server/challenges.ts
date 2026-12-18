import type {
  ChallengeDoc,
  McqQuestionDoc,
  SanitizedDebugChallenge,
  SanitizedMcqQuestion,
} from '../src/types/cyberxcape.ts';

/**
 * Default question bank. On first boot these are copied into the database
 * (or the local state file). After that, the Admin Console is the source of
 * truth: add, edit, reorder or remove questions and programs there.
 */

type SeedMcq = Omit<McqQuestionDoc, 'position' | 'negativePoints' | 'explanation' | 'isActive'>;
type SeedChallenge = Omit<ChallengeDoc, 'position' | 'referenceSolution' | 'isActive'>;

/** @deprecated kept for older imports; use McqQuestionDoc. */
export type McqQuestionRecord = McqQuestionDoc;
/** @deprecated kept for older imports; use ChallengeDoc. */
export type DebugChallengeRecord = ChallengeDoc;

const SEED_STAGE1: SeedMcq[] = [
  {
    id: 'q1',
    category: 'Network Layers',
    prompt: 'Which OSI layer is responsible for logical addressing (IP) and routing packets across networks?',
    options: [
      'Data Link Layer (Layer 2)',
      'Network Layer (Layer 3)',
      'Transport Layer (Layer 4)',
      'Session Layer (Layer 5)',
    ],
    correctIndex: 1,
    points: 50,
  },
  {
    id: 'q2',
    category: 'Transport Security',
    prompt: 'Which flag combination in a TCP packet initiates a standard three-way handshake?',
    options: ['ACK followed by FIN', 'RST followed by PSH', 'SYN -> SYN-ACK -> ACK', 'URG -> ACK -> FIN'],
    correctIndex: 2,
    points: 50,
  },
  {
    id: 'q3',
    category: 'Cryptography',
    prompt: 'Why does HMAC resist length-extension attacks better than naive H(secret || message)?',
    options: [
      'It encrypts the message with AES-256 before hashing',
      'It applies a nested two-pass hash with inner and outer padded keys',
      'It replaces SHA-256 with Base64 encoding',
      'It transmits the key inside the HTTP Authorization header',
    ],
    correctIndex: 1,
    points: 50,
  },
  {
    id: 'q4',
    category: 'Web Security',
    prompt: 'Which HTTP response header directive helps prevent clickjacking in modern browsers?',
    options: [
      'Content-Security-Policy: frame-ancestors \'none\'',
      'Access-Control-Allow-Origin: *',
      'Cache-Control: public, max-age=3600',
      'X-Powered-By: Express',
    ],
    correctIndex: 0,
    points: 50,
  },
  {
    id: 'q5',
    category: 'DNS & Routing',
    prompt: 'What DNS record type maps an IPv6 address to a domain hostname?',
    options: ['A', 'CNAME', 'AAAA', 'PTR'],
    correctIndex: 2,
    points: 50,
  },
  {
    id: 'q6',
    category: 'Subnetting',
    prompt: 'How many usable host IPv4 addresses are available in a /26 subnet?',
    options: ['30', '62', '64', '126'],
    correctIndex: 1,
    points: 50,
  },
  {
    id: 'q7',
    category: 'Authentication',
    prompt: 'Which cookie attribute prevents client-side JavaScript from reading session tokens via document.cookie?',
    options: ['Secure', 'HttpOnly', 'Max-Age', 'Domain'],
    correctIndex: 1,
    points: 50,
  },
  {
    id: 'q8',
    category: 'Injection Defense',
    prompt: 'What is the primary defense against SQL injection when querying relational databases?',
    options: [
      'Escaping single quotes on the client side only',
      'Using parameterized queries / prepared statements',
      'Hiding database error stack traces only',
      'Base64-encoding user input before concatenation',
    ],
    correctIndex: 1,
    points: 50,
  },
  {
    id: 'q9',
    category: 'Network Defense',
    prompt: 'Which port and protocol does DNSSEC-enabled DNS commonly use for standard queries and larger signed responses?',
    options: ['Port 22 over TCP', 'Port 53 over UDP/TCP', 'Port 161 over UDP', 'Port 443 over ICMP'],
    correctIndex: 1,
    points: 50,
  },
  {
    id: 'q10',
    category: 'TLS & PKI',
    prompt: 'During a TLS 1.3 handshake, what mechanism guarantees Forward Secrecy even if the server private key is later compromised?',
    options: [
      'Static RSA key transport',
      'Ephemeral Diffie-Hellman (ECDHE) key exchange',
      'MD5 certificate fingerprints',
      'HTTP Strict-Transport-Security preloading',
    ],
    correctIndex: 1,
    points: 50,
  },
  {
    id: 'q11',
    category: 'Access Control',
    prompt: 'An endpoint trusts ?userId=1042 from the URL without verifying the authenticated caller owns account 1042. Which vulnerability is this?',
    options: [
      'Broken Object Level Authorization (IDOR)',
      'Cross-Site Request Forgery',
      'DNS Cache Poisoning',
      'ARP Spoofing',
    ],
    correctIndex: 0,
    points: 50,
  },
  {
    id: 'q12',
    category: 'Firewall & Filtering',
    prompt: 'Unlike a stateless packet filter, what additional context does a stateful firewall track?',
    options: [
      'Only Ethernet MAC vendor prefixes',
      'Active connection state tables across related packets',
      'Browser localStorage values',
      'CPU fan speeds on the gateway router',
    ],
    correctIndex: 1,
    points: 50,
  },
  {
    id: 'q13',
    category: 'Password Storage',
    prompt: 'Which algorithm family is specifically designed with configurable memory/work factors for hashing user passwords?',
    options: ['SHA-1', 'CRC32', 'Argon2id / bcrypt', 'ECB-mode AES'],
    correctIndex: 2,
    points: 50,
  },
  {
    id: 'q14',
    category: 'SSRF Defense',
    prompt: 'Why should an outbound image-fetcher validate the resolved IP address right before opening a socket instead of only checking the hostname string?',
    options: [
      'To mitigate DNS rebinding and encoded loopback/link-local targets (like 169.254.169.254)',
      'Because IPv4 addresses cannot contain numbers',
      'To bypass TLS certificate verification automatically',
      'To compress JPEG payloads faster',
    ],
    correctIndex: 0,
    points: 50,
  },
  {
    id: 'q15',
    category: 'Incident Response',
    prompt: 'In an ARP spoofing attack on a LAN segment, what does the attacker forge to intercept traffic?',
    options: [
      'BGP Autonomous System numbers',
      'Gratuitous ARP replies mapping the gateway IP to the attacker MAC address',
      'TLS root certificates signed by a public CA',
      'Bcrypt salt prefixes',
    ],
    correctIndex: 1,
    points: 50,
  },
];

const SEED_STAGE2: SeedChallenge[] = [
  {
    id: 'c1',
    title: 'Fix Token Expiry Window',
    category: 'Authentication Logic',
    description:
      'Return true only when issuedAtMs <= nowMs and the elapsed age is strictly less than ttlMs, and reject negative or non-finite inputs.',
    functionName: 'verifyTokenWindow',
    starterCode: `function verifyTokenWindow(issuedAtMs, nowMs, ttlMs) {
  // BUG: accepts future tokens and allows expired boundary equality
  return nowMs - issuedAtMs <= ttlMs;
}`,
    points: 200,
    sampleCaseDescription: 'verifyTokenWindow(1000, 1500, 500) -> false; verifyTokenWindow(1000, 1499, 500) -> true',
    cases: [
      { name: 'Active token inside TTL', args: [1000, 1499, 500], expected: true, isSample: true },
      { name: 'Boundary expired token (elapsed === ttl)', args: [1000, 1500, 500], expected: false, isSample: true },
      { name: 'Future issuedAtMs rejected', args: [2000, 1500, 1000], expected: false },
      { name: 'Non-positive TTL rejected', args: [1000, 1000, 0], expected: false },
    ],
  },
  {
    id: 'c2',
    title: 'Strict RFC1918 Private IPv4 Validator',
    category: 'Network Validation',
    description:
      'Return true only if the string is a well-formed dotted-quad IPv4 address (each octet 0..255 with no leading zeros) inside 10.0.0.0/8, 172.16.0.0/12, or 192.168.0.0/16.',
    functionName: 'isValidPrivateIPv4',
    starterCode: `function isValidPrivateIPv4(ip) {
  // BUG: misses octet range checks, 172.16-31 bounds, and leading zeros
  if (typeof ip !== 'string') return false;
  return ip.startsWith('10.') || ip.startsWith('192.168.') || ip.startsWith('172.');
}`,
    points: 200,
    sampleCaseDescription: 'isValidPrivateIPv4("172.16.5.4") -> true; isValidPrivateIPv4("172.32.0.1") -> false',
    cases: [
      { name: '172.16.5.4 is valid RFC1918', args: ['172.16.5.4'], expected: true, isSample: true },
      { name: '172.32.0.1 is public', args: ['172.32.0.1'], expected: false, isSample: true },
      { name: 'Reject out-of-range octet 10.0.0.999', args: ['10.0.0.999'], expected: false },
      { name: 'Reject leading zeros 192.168.01.1', args: ['192.168.01.1'], expected: false },
      { name: 'Accept 10.255.255.254', args: ['10.255.255.254'], expected: true },
    ],
  },
  {
    id: 'c3',
    title: 'Firewall Rule Precedence Evaluator',
    category: 'Packet Filtering',
    description:
      'Given ordered rules [{ action: "allow" | "deny", ip }], return true if the IP should be blocked. First matching rule wins (rules may target exact IP or "*"). Default deny (return true) if no rule matches.',
    functionName: 'shouldBlockIp',
    starterCode: `function shouldBlockIp(rules, targetIp) {
  // BUG: loops to the end instead of stopping on first match, and defaults allow
  let blocked = false;
  for (const rule of rules) {
    if (rule.ip === targetIp || rule.ip === '*') {
      blocked = rule.action === 'deny';
    }
  }
  return blocked;
}`,
    points: 200,
    sampleCaseDescription: 'shouldBlockIp([{ action: "allow", ip: "10.0.0.5" }, { action: "deny", ip: "*" }], "10.0.0.5") -> false',
    cases: [
      {
        name: 'First explicit allow wins over wildcard deny',
        args: [[{ action: 'allow', ip: '10.0.0.5' }, { action: 'deny', ip: '*' }], '10.0.0.5'],
        expected: false,
        isSample: true,
      },
      {
        name: 'Default deny when rule list is empty',
        args: [[], '10.0.0.5'],
        expected: true,
        isSample: true,
      },
      {
        name: 'First deny wins over later allow',
        args: [[{ action: 'deny', ip: '10.0.0.5' }, { action: 'allow', ip: '10.0.0.5' }], '10.0.0.5'],
        expected: true,
      },
      {
        name: 'Wildcard allow permits unmatched IP',
        args: [[{ action: 'deny', ip: '10.0.0.8' }, { action: 'allow', ip: '*' }], '10.0.0.9'],
        expected: false,
      },
    ],
  },
  {
    id: 'c4',
    title: 'Path Traversal Guard',
    category: 'Secure I/O',
    description:
      'Normalize POSIX-style segments and return a safe relative path without leading slash (e.g. "logs/2026/audit.log"), or return null if the path attempts directory escape (".."), contains backslashes/null bytes, or resolves to empty.',
    functionName: 'sanitizeRelativePath',
    starterCode: `function sanitizeRelativePath(inputPath) {
  // BUG: only checks raw substring '..' and does not handle '.', backslashes, or null bytes
  if (typeof inputPath !== 'string' || inputPath.includes('..')) {
    return null;
  }
  return inputPath;
}`,
    points: 200,
    sampleCaseDescription: 'sanitizeRelativePath("/logs/./audit.log") -> "logs/audit.log"; sanitizeRelativePath("logs/../../etc/passwd") -> null',
    cases: [
      { name: 'Normalize slashes and single dots', args: ['/logs/./audit.log'], expected: 'logs/audit.log', isSample: true },
      { name: 'Reject traversal escape', args: ['logs/../../etc/passwd'], expected: null, isSample: true },
      { name: 'Allow safe internal .. resolution within root', args: ['logs/tmp/../audit.log'], expected: 'logs/audit.log' },
      { name: 'Reject backslashes and null bytes', args: ['logs\\secret.txt'], expected: null },
      { name: 'Reject empty root path', args: ['///./'], expected: null },
    ],
  },
];

export const DEFAULT_STAGE1_QUESTIONS: McqQuestionDoc[] = SEED_STAGE1.map((q, idx) => ({
  ...q,
  position: idx + 1,
  negativePoints: 0,
  explanation: '',
  lockOptions: false,
  isActive: true,
}));

const SEED_SOLUTIONS: Record<string, string> = {
  c1: `function verifyTokenWindow(issuedAtMs, nowMs, ttlMs) {
  if (!Number.isFinite(issuedAtMs) || !Number.isFinite(nowMs) || !Number.isFinite(ttlMs) || ttlMs <= 0) return false;
  return nowMs >= issuedAtMs && (nowMs - issuedAtMs) < ttlMs;
}`,
  c2: `function isValidPrivateIPv4(ip) {
  if (typeof ip !== 'string') return false;
  const parts = ip.split('.');
  if (parts.length !== 4) return false;
  const nums = parts.map((p) => {
    if (!/^(0|[1-9]\\d{0,2})$/.test(p)) return -1;
    const n = Number(p);
    return n >= 0 && n <= 255 ? n : -1;
  });
  if (nums.some((n) => n < 0)) return false;
  return nums[0] === 10 || (nums[0] === 172 && nums[1] >= 16 && nums[1] <= 31) || (nums[0] === 192 && nums[1] === 168);
}`,
  c3: `function shouldBlockIp(rules, targetIp) {
  for (const rule of rules) {
    if (rule.ip === targetIp || rule.ip === '*') return rule.action === 'deny';
  }
  return true;
}`,
  c4: `function sanitizeRelativePath(inputPath) {
  if (typeof inputPath !== 'string' || inputPath.includes('\\\\') || inputPath.includes('\\0')) return null;
  const stack = [];
  for (const seg of inputPath.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (stack.length === 0) return null;
      stack.pop();
    } else {
      stack.push(seg);
    }
  }
  return stack.length > 0 ? stack.join('/') : null;
}`,
};

export const DEFAULT_STAGE2_CHALLENGES: ChallengeDoc[] = SEED_STAGE2.map((c, idx) => ({
  ...c,
  position: idx + 1,
  referenceSolution: SEED_SOLUTIONS[c.id] || '',
  isActive: true,
}));

/** Back-compat aliases (tests and older code import these names). */
export const STAGE1_QUESTIONS = DEFAULT_STAGE1_QUESTIONS;
export const STAGE2_CHALLENGES = DEFAULT_STAGE2_CHALLENGES;

export function activeQuestions(bank: McqQuestionDoc[]): McqQuestionDoc[] {
  return bank.filter((q) => q.isActive).sort((a, b) => a.position - b.position);
}

export function activeChallenges(bank: ChallengeDoc[]): ChallengeDoc[] {
  return bank.filter((c) => c.isActive).sort((a, b) => a.position - b.position);
}

/** Deterministic per-squad shuffle so a refresh keeps the same order. */
export function shuffleForTeam<T>(items: T[], seed: string): T[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const next = () => {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    return (h >>> 0) / 4294967296;
  };
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export interface OptionPermutation {
  displayedToOriginal: number[];
  originalToDisplayed: number[];
}

export function getOptionPermutation(
  teamCode: string,
  question: Pick<McqQuestionDoc, 'id' | 'options' | 'lockOptions'>,
  shuffleOptions: boolean
): OptionPermutation {
  const len = question.options.length;
  const identity = Array.from({ length: len }, (_, i) => i);
  if (!shuffleOptions || question.lockOptions || len <= 1) {
    return { displayedToOriginal: identity, originalToDisplayed: identity };
  }
  const displayedToOriginal = shuffleForTeam(identity, `${teamCode}:${question.id}`);
  const originalToDisplayed = Array.from({ length: len }, () => 0);
  for (let d = 0; d < len; d += 1) {
    originalToDisplayed[displayedToOriginal[d]] = d;
  }
  return { displayedToOriginal, originalToDisplayed };
}

export function mapStage1AnswersToOriginal(
  answers: Record<string, number>,
  bank: McqQuestionDoc[],
  teamCode: string,
  shuffleOptions: boolean
): Record<string, number> {
  if (!shuffleOptions) return { ...answers };
  const byId = new Map(bank.map((q) => [q.id, q]));
  const mapped: Record<string, number> = {};
  for (const [qId, displayedIdx] of Object.entries(answers)) {
    const q = byId.get(qId);
    if (!q || displayedIdx < 0 || displayedIdx >= q.options.length) {
      mapped[qId] = displayedIdx;
      continue;
    }
    const { displayedToOriginal } = getOptionPermutation(teamCode, q, shuffleOptions);
    mapped[qId] = displayedToOriginal[displayedIdx] ?? displayedIdx;
  }
  return mapped;
}

export function mapStage1AnswersToDisplayed(
  answers: Record<string, number>,
  bank: McqQuestionDoc[],
  teamCode: string,
  shuffleOptions: boolean
): Record<string, number> {
  if (!shuffleOptions) return { ...answers };
  const byId = new Map(bank.map((q) => [q.id, q]));
  const mapped: Record<string, number> = {};
  for (const [qId, originalIdx] of Object.entries(answers)) {
    const q = byId.get(qId);
    if (!q || originalIdx < 0 || originalIdx >= q.options.length) {
      mapped[qId] = originalIdx;
      continue;
    }
    const { originalToDisplayed } = getOptionPermutation(teamCode, q, shuffleOptions);
    mapped[qId] = originalToDisplayed[originalIdx] ?? originalIdx;
  }
  return mapped;
}

export function getSanitizedStage1Questions(
  bank: McqQuestionDoc[] = DEFAULT_STAGE1_QUESTIONS
): SanitizedMcqQuestion[] {
  return activeQuestions(bank).map(({ id, category, prompt, options, points }) => ({
    id,
    category,
    prompt,
    options,
    points,
  }));
}

export function getSanitizedStage1QuestionsForTeam(
  bank: McqQuestionDoc[],
  teamCode: string,
  opts: { shuffleQuestions: boolean; shuffleOptions: boolean }
): SanitizedMcqQuestion[] {
  let ordered = activeQuestions(bank);
  if (opts.shuffleQuestions) {
    ordered = shuffleForTeam(ordered, teamCode);
  }
  return ordered.map((q) => {
    const { displayedToOriginal } = getOptionPermutation(teamCode, q, opts.shuffleOptions);
    return {
      id: q.id,
      category: q.category,
      prompt: q.prompt,
      options: displayedToOriginal.map((origIdx) => q.options[origIdx]),
      points: q.points,
    };
  });
}

export function getSanitizedStage2Challenges(
  bank: ChallengeDoc[] = DEFAULT_STAGE2_CHALLENGES
): SanitizedDebugChallenge[] {
  return activeChallenges(bank).map(
    ({ id, title, category, description, functionName, starterCode, points, sampleCaseDescription }) => ({
      id,
      title,
      category,
      description,
      functionName,
      starterCode,
      points,
      sampleCaseDescription,
    })
  );
}

export function getSanitizedStage2ChallengesForTeam(
  bank: ChallengeDoc[],
  teamCode: string,
  shuffleChallenges: boolean
): SanitizedDebugChallenge[] {
  let ordered = activeChallenges(bank);
  if (shuffleChallenges) {
    ordered = shuffleForTeam(ordered, teamCode);
  }
  return ordered.map(
    ({ id, title, category, description, functionName, starterCode, points, sampleCaseDescription }) => ({
      id,
      title,
      category,
      description,
      functionName,
      starterCode,
      points,
      sampleCaseDescription,
    })
  );
}
