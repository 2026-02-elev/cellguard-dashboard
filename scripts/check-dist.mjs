// 운영 빌드 산출물(dist/)에 목업이 섞이지 않았는지 확인한다. Dockerfile 이 npm run build 직후 실행한다.
// - MSW 워커 스크립트(mockServiceWorker.js)와 MSW 코드 흔적
// - 목업 관리자 계정 값(.env.development 의 VITE_MOCK_ADMIN_ID / VITE_MOCK_ADMIN_PW) — 값은 출력하지 않는다
// 하나라도 있으면 종료 코드 1 로 빌드를 실패시킨다.
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";

const dist = resolve(process.argv[2] ?? "dist");
if (!existsSync(dist)) {
  console.error(`[check-dist] ${dist} 가 없습니다. 먼저 npm run build`);
  process.exit(1);
}

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else yield p;
  }
}

// 목업 계정 값은 .env.development 에서 읽는다 (화면·로그에는 이름만 쓴다)
const secrets = {};
try {
  for (const line of readFileSync(".env.development", "utf8").split(/\r?\n/)) {
    const m = /^(VITE_MOCK_ADMIN_(?:ID|PW))=(.*)$/.exec(line.trim());
    if (m && m[2].trim().length >= 4) secrets[m[1]] = m[2].trim();
  }
} catch { /* 파일이 없으면 계정 검사는 건너뛴다 */ }

const markers = {
  "MSW 워커 이름 mockServiceWorker": "mockServiceWorker",
  "MSW 내부 식별자 MSW_ACTIVATED": "MSW_ACTIVATED",
  "목업 시나리오 쿼리 mock_scenario": "mock_scenario",
  "목업 환경 변수 VITE_MOCK_ADMIN": "VITE_MOCK_ADMIN",
};
for (const [name, value] of Object.entries(secrets)) markers[`목업 계정 값 ${name}`] = value;

const problems = [];
let files = 0;
for (const file of walk(dist)) {
  files += 1;
  if (/mockServiceWorker/i.test(file)) problems.push(`${file}: MSW 워커 파일`);
  const text = readFileSync(file, "latin1");
  for (const [label, needle] of Object.entries(markers)) {
    if (text.includes(needle)) problems.push(`${file}: ${label}`);
  }
}

if (problems.length) {
  console.error("[check-dist] 운영 빌드에 목업이 들어 있습니다:");
  for (const p of problems) console.error("  - " + p);
  process.exit(1);
}
console.log(`[check-dist] OK — ${files}개 파일, 검사 항목 ${Object.keys(markers).length}개(목업 계정 ${Object.keys(secrets).length}개 포함) 없음`);
