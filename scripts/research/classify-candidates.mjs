#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export const KNOWN_EXCLUDED = {
  LCA大学院大学: {reasonCode: 'closedAbolished', reason: '2011年に廃止'},
  日本教育大学院大学: {reasonCode: 'closedAbolished', reason: '2017年に廃止（星槎大学大学院へ再編）'},
  立教女学院短期大学: {reasonCode: 'closedAbolished', reason: '2020年3月に閉学'},
  嘉悦大学短期大学部: {reasonCode: 'closedAbolished', reason: '2014年に廃止'},
  学習院女子大学: {reasonCode: 'mergedRenamed', reason: '2026年4月に学習院大学へ統合'},
  東京工業大学: {reasonCode: 'mergedRenamed', reason: '2024年に東京科学大学へ改称'},
};

export const KNOWN_CORRESPONDENCE = {
  放送大学: '通信制大学',
  SBI大学院大学: '通信教育の専門職大学院',
  八洲学園大学: '通信制大学',
  愛知産業大学短期大学: '通信教育部中心',
};

const GRADUATE_RE = /大学院大学/;
const SATELLITE_RE = /(サテライト|学習センター|ステーションキャンパス|東京校|大阪校|京都駅前|駅前|京都キャンパス|キャンパス河原町|南部構内|北部構内)/;
const CORRESPONDENCE_RE = /(通信制|通信教育|放送大学)/;

export function classifyCandidate(c) {
  const university = c.university || c.name || '';
  const campus = c.campus || '';
  const flags = [];

  if (KNOWN_EXCLUDED[university]) flags.push('knownClosedOrMerged');
  if (GRADUATE_RE.test(university)) flags.push('graduateUniversity');
  if (SATELLITE_RE.test(`${campus} ${university}`)) flags.push('satelliteHint');
  if (CORRESPONDENCE_RE.test(university) || KNOWN_CORRESPONDENCE[university]) flags.push('correspondenceHint');

  const known = KNOWN_EXCLUDED[university];
  const suggestedStatus = known ? 'excluded' : 'researchTarget';
  const classification = known
    ? {status: 'excluded', reasonCode: known.reasonCode, reason: known.reason}
    : {status: 'researchTarget'};

  return {
    ...c,
    flags: [...new Set(flags)],
    suggestedStatus,
    classification,
  };
}

export function classifyCandidates(candidates) {
  const out = candidates.map(classifyCandidate);
  const bySuggestedStatus = {};
  const byFlag = {};
  const excludedByReasonCode = {};
  for (const c of out) {
    bySuggestedStatus[c.suggestedStatus] = (bySuggestedStatus[c.suggestedStatus] || 0) + 1;
    for (const f of c.flags) byFlag[f] = (byFlag[f] || 0) + 1;
    if (c.classification?.status === 'excluded') {
      const rc = c.classification.reasonCode;
      excludedByReasonCode[rc] = (excludedByReasonCode[rc] || 0) + 1;
    }
  }
  return {
    summary: {
      total: out.length,
      bySuggestedStatus,
      byFlag,
      excludedByReasonCode,
    },
    candidates: out,
  };
}

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--input') { opts.input = argv[++i]; }
    else if (a === '--out') { opts.out = argv[++i]; }
    else if (a === '--source') { opts.source = argv[++i]; }
    else throw new Error(`Unknown option: ${a}`);
  }
  return opts;
}

function usage() {
  return `Usage:
  node scripts/research/classify-candidates.mjs --input candidates.json [--out classified.json] [--source label]

Options:
  --input <file>    候補JSON配列（{university, campus, prefecture, region, distanceMeters, ...}）
  --out <file>      分類結果の保存先（省略時は標準出力）
  --source <label>  出力JSONのsourceラベル（省略時は入力ファイルパス）
  --help            この使い方を表示

分類内容:
  flags: knownClosedOrMerged / graduateUniversity / satelliteHint / correspondenceHint
  suggestedStatus: excluded（既知の廃止・統合・改称）または researchTarget
  ※フラグは候補選定の補助情報。graduateUniversity/satelliteHint/correspondenceHint は自動除外しない`;
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    console.error(usage());
    process.exit(1);
  }
  if (opts.help) {
    console.log(usage());
    return;
  }
  if (!opts.input) {
    console.error('--input is required');
    console.error(usage());
    process.exit(1);
  }
  const inputPath = path.resolve(opts.input);
  const raw = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
  const candidates = Array.isArray(raw) ? raw : raw.candidates || raw.targets || [];
  const result = classifyCandidates(candidates);
  const payload = {
    generatedAt: new Date().toISOString(),
    source: opts.source || opts.input,
    ...result,
  };
  if (opts.out) {
    const outPath = path.resolve(opts.out);
    fs.mkdirSync(path.dirname(outPath), {recursive: true});
    fs.writeFileSync(outPath, JSON.stringify(payload, null, 2) + '\n');
    console.log(`[classify-candidates] total=${result.summary.total} excluded=${result.summary.bySuggestedStatus.excluded || 0} researchTarget=${result.summary.bySuggestedStatus.researchTarget || 0} wrote ${outPath}`);
  } else {
    console.log(JSON.stringify(payload, null, 2));
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e.stack || e);
    process.exit(1);
  });
}
