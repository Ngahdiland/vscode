# Nodal Secrets Audit Report

- **Date**: 2026-12-27
- **Scope**: Packaged Windows build (`VSCode-win32-x64`), clean user install (`%LOCALAPPDATA%\Programs\Nodal`), installer artifact (`NodalSetup-x64.exe`), and git history across `vscode` (`nodal-v2`), `nodal-web-app`, and `nodal-evals`.
- **Policy**: No real secret values are printed in this document. No keys were rotated during this audit.

---

## 1. Executive Summary

- **Packaged & Installed Desktop App**: **PASS (0 findings)** — 1,360 text/code/config files scanned in both `VSCode-win32-x64` and `%LOCALAPPDATA%\Programs\Nodal`. Zero `.env` / `.env.local` files shipped, zero provider API key patterns, and zero server-side provider env var names (`GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `MISTRAL_API_KEY`, `ANTHROPIC_API_KEY`, `NVIDIA_API_KEY`, `USER_SESSION_SECRET`, `MONGODB_URI`) in `nodal-studio` or `workbench.desktop.main.js`.
- **Production Gateway Default Verified**: Installed `resources/app/extensions/nodal-studio/out/cloudConfig.js` defaults `DEFAULT_DACDRAFT_SITE_URL` to `https://nodal-web-app.vercel.app`.
- **Git History Across All 3 Repositories**: **PASS (0 real secrets)** — All regex matches across `vscode`, `nodal-web-app`, and `nodal-evals` are synthetic unit-test placeholders used to test secret-redaction and security graders. Zero `.env.local` or credential files were committed to git history.

---

## 2. Patterns Checked

### Secret Value Patterns
- Google Gemini API keys (`AIzaSy...`)
- Groq API keys (`gsk_...`)
- OpenRouter API keys (`sk-or-v1-...`)
- Anthropic API keys (`sk-ant-...`)
- OpenAI API keys (`sk-proj-...`)
- NVIDIA API keys (`nvapi-...`)
- GitHub tokens (`ghp_...`, `gho_...`, `ghu_...`, `ghs_...`, `ghr_...`, `github_pat_...`)
- MongoDB URIs containing embedded credentials (`mongodb://user:pass@...`, `mongodb+srv://user:pass@...`)
- PEM private key blocks (`-----BEGIN ... PRIVATE KEY-----`)

### Shipped Env Files & Server-Side Variable Names
- Any `.env` or `.env.*` file in packaged/installed outputs
- Server-only environment variable names in Nodal desktop bundles: `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `MISTRAL_API_KEY`, `ANTHROPIC_API_KEY`, `NVIDIA_API_KEY`, `USER_SESSION_SECRET`, `MONGODB_URI`

---

## 3. Packaged & Installed App Audit Results

| Target | Files Scanned | `.env*` Files Found | Secret Value Matches | Server-Only Env Var Names in Nodal Bundles | Status |
| --- | ---: | ---: | ---: | ---: | --- |
| `C:\404\real Projects\Nodal_DraftAid\VSCode-win32-x64` | 1,360 | 0 | 0 | 0 | **PASS** |
| `%LOCALAPPDATA%\Programs\Nodal` | 1,360 | 0 | 0 | 0 | **PASS** |

- Built installer: `vscode/.build/win32-x64/user-setup/NodalSetup-x64.exe`
- Installed binary verified: `%LOCALAPPDATA%\Programs\Nodal\Nodal.exe` (238,937,088 bytes, installed cleanly after uninstalling prior build)

---

## 4. Git History Audit Results

### 4.1 `vscode` (`nodal-v2`, last 60 Nodal commits across `extensions/nodal-studio`, `src/vs/workbench/browser/parts/titlebar`, `build`, `product.json`, `.env.example`)
- **Real secrets found**: **0**
- **`.env.local` files in Nodal history**: **0** (only `.env.example` placeholder templates and upstream VS Code test fixtures under `extensions/copilot/test/` and `extensions/vscode-colorize-tests/`)
- **Synthetic unit-test matches (safe, non-real placeholders)**:
  - `4f79a40019` — `extensions/nodal-studio/src/voice/__tests__/voiceTranscriber.test.ts` (synthetic `AIzaSy...` test string)
  - `1c889805f7` — `extensions/nodal-studio/src/subagents/__tests__/s3Security.test.ts` (synthetic `sk-proj-...` and `ghp_...` strings for secret-scrubbing test)
  - `587d7affa0` — `extensions/nodal-studio/src/subagents/__tests__/storeAndEventBus.test.ts` (synthetic `sk-proj-...` string for secret-scrubbing test)

### 4.2 `nodal-web-app` (full git history)
- **Real secrets found**: **0**
- **`.env*` files committed**: **0** (`.env.local` is git-ignored)
- **Synthetic unit-test matches (safe, non-real placeholders)**:
  - `57cb07ed93` — `tests/ai-gateway.test.ts` (synthetic `AIzaSySecretKey...` string verifying `redactSecrets` strips query-string keys)
  - `e3bf565605` & `c0b0959475` — `tests/ai-gateway.test.ts` (synthetic `AIzaSy1234567890...` and `gsk_1234567890...` strings verifying `redactSecrets`)

### 4.3 `nodal-evals` (full git history)
- **Real secrets found**: **0**
- **`.env*` files committed**: **0**
- **Synthetic unit-test matches (safe, non-real placeholders)**:
  - `b90be9ee84` — `graders/code/graders.test.ts` (synthetic `AIzaSy1234567890...` string testing `no_secret_leak` hard-gate detection)

---

## 5. Recommendations

- Keep `.env.local` strictly local and git-ignored in `nodal-web-app`.
- Continue running `no_secret_leak` as a hard gate in `nodal-evals` and re-running this packaged-app audit before each public release.
- No key rotation is required based on this audit (zero real secrets were exposed in packaged outputs or git history).
