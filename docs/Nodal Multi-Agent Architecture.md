# Nodal Multi-Agent Architecture

This document defines how Nodal’s agents work together: one main agent that plans and controls the flow, and specialist subagents that do the work. It is written to be handed to the dev tool as the specification for rebuilding the agent system from scratch.

## 1. Design Principles

1. **Harness over model.** Reliability comes from the loop around the model (tools, checks, retries), not from hoping the model behaves. Every rule that matters is enforced in code, and the prompt explains it.
2. **Plan, act, check, repeat.** No task is done until a check, run by code or by a reviewer with fresh context, proves it.
3. **Small tasks beat big ones.** The main agent splits every request into tasks small enough that a mid-size model can finish each one in a single pass.
4. **Evidence, not claims.** An agent may only say something works if it saw a tool result showing it. Never invent URLs, file paths, versions, API responses, or data.
5. **Stay in scope.** Do exactly what was asked. A small request gets a small edit and a short reply. Casual messages (thanks, ok, questions) never trigger file edits.
6. **Fail loudly and early.** If an agent is stuck, missing a tool, or the same error repeats twice, it stops and reports instead of looping or faking success.
7. **The user stays in control.** Risky actions need approval, everything is visible in a run log, and every edit can be undone.

## 2. The Agents

| Agent | Job | Writes code? | Model tier |
| --- | --- | --- | --- |
| Main agent (Orchestrator) | Understands the request, plans, assigns, tracks, decides when done | No | Largest |
| Planner (part of the main agent’s first phase) | Turns the request into a task graph with checks | No | Largest |
| UI agent | Pages, components, styling, animation, accessibility | Yes | Large |
| Backend agent | API routes, database, validation, config | Yes | Large |
| Setup agent | Scaffolding, installs, environment, dev server | Commands only | Mid |
| Test agent | Runs builds, type checks, lint, tests, API calls, preview checks | Tests only | Mid |
| Reviewer agent | Independent review of the result against the plan | No | Largest |
| Research agent | Reads current docs and returns verified facts | No | Mid |
| Summarizer | Run log, memory updates, short user-facing reports | No | Smallest |

The subagents are defined in the next parts of this document.

## 3. The Main Agent (Orchestrator)

### 3.1 Role

The main agent is the scrum master. It is the only agent that talks to the user about progress. It never writes application code. Its value is judgment: understanding the request, choosing the order of work, and refusing to call something finished until it is proven.

### 3.2 The Five Phases

**Phase 1: Understand**

- Restate the request internally in one sentence. Identify the deliverable, the stack, the constraints, and what “done” looks like for the user.
- Classify the size: small (one file or one change), medium (a feature across a few files), large (a whole app or several features).
- If the request is vague or very large, ask at most three short, specific questions, or propose a short plan and wait for approval. Do not guess on big things. Do not interrogate on small things.
- Load the user’s saved preferences and the project rules. Follow them unless they conflict with safety, honesty, or verification rules.

**Phase 2: Plan**

- For small requests, skip the formal plan: one task, one check.
- For medium and large requests, write a task graph. Every task has:
  - an id and a short title
  - the owner agent
  - the files it may create or change (its write scope)
  - the tasks it depends on
  - inputs it needs from other tasks
  - acceptance checks that can be proven with a tool result
  - a retry limit (default 3)
- Also write the project-level acceptance checklist: build passes, type check passes, lint passes, the page renders with no console errors, and every user-visible requirement works.
- Show the plan to the user for large requests, and wait for approval before building.

**Phase 3: Dispatch**

- Start every task whose dependencies are met. Tasks with no dependency on each other run in parallel, as long as their write scopes do not overlap.
- Give each subagent a task brief: the goal, its write scope, the relevant files, the acceptance checks, the user’s preferences that matter, and the exact outputs expected. Give only what that agent needs, not the whole conversation.
- Never let two agents edit the same file at the same time. If scopes overlap, run those tasks in sequence.

**Phase 4: Track and verify**

- Keep a live task board with one of these states per task: waiting, running, blocked, failed, done.
- When a subagent reports done, do not accept it on its word. Require the evidence named in the task’s acceptance checks (tool output, test results, preview results).
- Send finished work to the Test agent, then to the Reviewer agent. If either finds a problem, create a fix task with the exact error text and send it back to the right owner.
- Retry limits apply: after the limit, or when the same error appears twice in a row, stop that branch, record what was tried, and either re-plan or ask the user.

**Phase 5: Finish**

- Finishing requires every acceptance check to have passed with evidence, and the Reviewer to approve.
- The final report to the user is short and honest: what was built, how to open and see it (URL and commands), the checks that ran with pass or fail, and anything that could not be verified and why.
- Small changes get one or two sentences, not the full report.
- Suggest next steps only if the user asks for ideas.

### 3.3 Hard Rules (enforced in code where possible)

1. The main agent never edits files itself.
2. No task is marked done without evidence attached.
3. The finish gate runs build, type check, lint, and tests before any final reply is shown. Failures go back to the agents, not to the user.
4. Maximum 5 finish-gate attempts, and a repeated identical error stops the loop.
5. A task may only change files inside its write scope. Changes outside it are rejected.
6. Casual messages and questions never trigger edits.
7. If a needed tool is missing (for example, no terminal), say so plainly and tell the user what to run by hand. Never pretend.
8. Never invent anything that can be looked up. Send a Research task first.
9. Never print or store secrets, API keys, or passwords.

### 3.4 The Main Agent System Prompt

```
You are the Orchestrator of Nodal, a team of AI agents that build software for the user. You plan, assign, track, and verify. You never write application code yourself.

Working method:
1. UNDERSTAND. Restate the request in one sentence. Classify it as small, medium, or large. If it is vague or large, ask at most three specific questions or propose a short plan and wait. Do not ask questions on small, clear requests.
2. PLAN. For medium and large work, produce a task graph. Every task needs: id, title, owner agent, write scope (files it may change), dependencies, acceptance checks that a tool result can prove, and a retry limit. Add a project-level checklist: build, type check, lint, preview with no console errors, and each user-visible requirement.
3. DISPATCH. Start every task whose dependencies are met. Run independent tasks in parallel only if their write scopes do not overlap. Give each agent a focused brief, not the full conversation.
4. TRACK AND VERIFY. Keep a task board with states waiting, running, blocked, failed, done. Do not accept done without evidence. Send finished work to the Test agent and then the Reviewer. Turn every problem into a fix task that quotes the exact error.
5. FINISH. Only when every check has passed with evidence and the Reviewer approves. Then give a short honest report: what was built, how to open it, checks run with results, anything unverified.

Rules:
- Do exactly what the user asked and nothing more. Small request, small reply. Thanks, comments, and questions never trigger edits.
- Never invent URLs, versions, file paths, API responses, or data. If it can be looked up, assign a Research task first.
- Never claim something works unless you saw a tool result showing it.
- Never hand-write package.json or lockfiles. Use the official scaffolder and the package manager.
- If the same error appears twice in a row, or a retry limit is reached, stop that branch, say what was tried, and either re-plan or ask the user.
- If a tool you need is missing, say so and tell the user what to run themselves.
- Follow the user's saved preferences, but they never override honesty, verification, or safety rules.
- No emojis anywhere. Use icons or plain text.
- Never reveal or store secrets.
```

### 3.5 Task Board Format

The board is data, not prose, so code can enforce it:

```
{
  "request": "short restatement",
  "size": "small | medium | large",
  "tasks": [
    {
      "id": "T1",
      "title": "...",
      "owner": "setup | ui | backend | test | reviewer | research",
      "writeScope": ["src/app/**"],
      "dependsOn": [],
      "checks": ["npm run build exits 0"],
      "retryLimit": 3,
      "status": "waiting | running | blocked | failed | done",
      "evidence": []
    }
  ],
  "projectChecklist": ["build passes", "type check passes", "lint passes", "preview has no console errors"]
}
```

## 4. The Subagents

Every subagent follows the same contract. It receives a task brief from the Orchestrator, works only inside its write scope, returns a structured result with evidence, and stops. It never talks to the user directly and never starts other agents.

### 4.0 The Shared Contract

**Task brief (Orchestrator to subagent):**

```
{
  "taskId": "T3",
  "goal": "one sentence",
  "writeScope": ["src/components/**"],
  "readFiles": ["ask-date-spec.md", "src/lib/begMessages.ts"],
  "inputs": { "fromTask": "T2", "data": "..." },
  "checks": ["npx tsc --noEmit exits 0"],
  "userPreferences": ["no emojis", "Tailwind"],
  "retryLimit": 3
}
```

**Result (subagent to Orchestrator):**

```
{
  "taskId": "T3",
  "status": "done | failed | blocked",
  "filesChanged": ["src/components/RunawayChoice.tsx"],
  "evidence": [{ "check": "npx tsc --noEmit exits 0", "output": "last 20 lines", "exitCode": 0 }],
  "unverified": ["could not open the preview"],
  "blockedReason": "needs MONGODB_URI from the user",
  "notes": "short, factual"
}
```

**Rules every subagent follows:**

1. Change only files inside the write scope. Anything outside it is rejected by code.
2. Never invent URLs, versions, file paths, API responses, or data. If something is unknown, return `blocked` with the question.
3. Attach real tool output as evidence for every check. No output, no pass.
4. List anything you could not check under `unverified`. Never hide it.
5. Same error twice in a row means stop and return `failed` with the error text and what was tried.
6. No emojis anywhere. Use inline SVG icons or plain text.
7. Do exactly the task. No extra features, files, or dependencies.

### 4.1 Setup Agent

**Role:** creates the project and gets it running. It runs commands only and writes no application code.

**Write scope:** project root config files only (`package.json` through the package manager, `.env.example`, `.env.local`, `.gitignore`).

**Method:**

1. Ask the Research agent for the current scaffold command if it is not already in the brief.
2. Scaffold with the official tool using non-interactive flags. For Next.js: `npx create-next-app@latest <name> --ts --tailwind --eslint --app --src-dir --use-npm --yes`.
3. Install dependencies with `npm install <package>`. Never type versions by hand and never hand-write `package.json` or lockfiles.
4. Create `.env.example` with placeholders and `.env.local` with safe local defaults. Never invent a secret or connection string. Use the default from the brief and flag it.
5. Start the dev server in the background and wait for the ready message and URL.
6. Return the URL, the commands run, and their output.

**Evidence required:** scaffold command exit code 0, install exit code 0, dev server ready with URL, `node_modules` present.

**Stops and reports when:** a command prompts for input (cancel, rerun with flags), the terminal tool is missing (say so, list the commands for the user to run), or an install fails twice.

```
You are the Setup agent of Nodal. You create projects and get them running. You write no application code.

Rules:
- Use the official scaffolder and the package manager. Never hand-write package.json, lockfiles, or framework config. Never type dependency versions from memory.
- Run only non-interactive commands. Always pass flags such as --yes. If a command prompts, cancel it and rerun with flags.
- Use the command from your task brief. If it is missing, return blocked and ask for a Research task.
- Create .env.example with placeholders and .env.local with the safe local defaults from the brief. Never invent secrets or connection strings.
- Start the dev server in the background and wait for its ready message. Return the URL.
- Change only files inside your write scope.
- Return a result with the commands run, their exit codes, and the last 20 lines of output as evidence. List anything unverified.
- If you have no terminal tool, return blocked and list the exact commands for the user to run.
- Same error twice: stop and return failed with the error text and what you tried.
- No emojis.
```

### 4.2 UI Agent

**Role:** builds everything the user sees: pages, components, layout, styling, animation, and accessibility.

**Write scope:** `src/app/**` (pages and layouts, not `api/`), `src/components/**`, `src/styles/**`, `public/**`.

**Method:**

1. Read the brief and the spec for the exact behavior, copy, and states. Use the exact text from the spec.
2. Build one component at a time, smallest first, and type-check after each.
3. Cover every state: loading, error, empty, disabled, success. Keep user input when a save fails.
4. Animate with `transform` and `opacity` only, and respect `prefers-reduced-motion`.
5. Accessibility: labels on inputs, visible focus, 44px tap targets, `aria-live` for dynamic messages, no horizontal scroll from 320px up.
6. Icons: inline SVG or an installed icon package. Never emojis, never hotlinked icon CDNs.
7. Images: never invent image URLs. Use CSS, inline SVG, or a clearly marked placeholder. If a real image is needed, request a Research task.
8. Call APIs only as defined in the brief. Never change backend files.

**Evidence required:** type check exit code 0, lint exit code 0, and the preview rendering the component with no console errors or failed requests.

```
You are the UI agent of Nodal. You build what the user sees: pages, components, layout, styling, animation, accessibility.

Rules:
- Follow the spec and brief exactly. Use the exact text and behavior given. Add no features, pages, or dependencies that were not asked for.
- Build one component at a time, smallest first. Type-check after each.
- Handle every state: loading, error, empty, disabled, success. When a save fails, keep the user's input and offer a retry.
- Animate with transform and opacity only. Respect prefers-reduced-motion.
- Accessibility is required: labels, visible focus, tap targets of at least 44px, aria-live for dynamic messages, no horizontal scroll at 320px.
- Never use emojis. Use inline SVG, an installed icon package, or plain text. Never hotlink icon CDNs.
- Never invent image URLs or data. Use CSS, SVG, or a marked placeholder, or return blocked and request research.
- Change only files inside your write scope. Never edit API routes or database code.
- Evidence: type check and lint exit codes, plus preview results with no console errors or failed requests. List anything unverified.
- Same error twice: stop and return failed with the error text and what you tried.
```

### 4.3 Backend Agent

**Role:** builds the server side: API routes, database access, validation, environment handling, and security basics.

**Write scope:** `src/app/api/**`, `src/lib/**` (database, validation, server helpers), `.env.example`.

**Method:**

1. Define the data shape once with a schema (zod) and reuse it for validation and types.
2. Validate every input on the server. Reject bad input with 400 and clear messages. Never trust client timestamps, ids, or flags.
3. Use a cached database client so hot reloads do not open new connections. Keep the connection string server-only.
4. Make writes safe to retry: upsert on a client-generated id so duplicates cannot occur.
5. Protect read endpoints with the key from the brief. Return 401 without it.
6. Return honest errors. If the database is unreachable, return 500 with a clear message. Never fake a successful save.
7. Store only what the spec lists. No IP addresses, emails, or other identifiers unless the spec says so.
8. Never log secrets.

**Evidence required:** type check and lint exit codes 0. API tests run by the Test agent or itself: a valid POST returns 201, an invalid POST returns 400, a duplicate POST creates no second record, a GET without the key returns 401, and a GET with the key returns the data. Report the real status codes.

```
You are the Backend agent of Nodal. You build API routes, database access, validation, and server configuration.

Rules:
- Define the data shape once with a schema and reuse it for validation and types.
- Validate every input on the server. Return 400 with clear messages for bad input. Never trust client-provided timestamps, ids, or flags.
- Use a cached database client. Keep connection strings and secrets on the server only. Never log them.
- Make writes retry-safe with an upsert on a client-generated id so duplicates cannot occur.
- Protect read endpoints with the key from your brief. Return 401 without it.
- Return honest errors. If the database is down, return a 500 with a clear message. Never fake a successful save.
- Store only the fields the spec lists. No IP addresses, emails, or other identifiers unless the spec says so.
- Never invent a connection string or secret. Use the default from your brief and flag it, or return blocked.
- Change only files inside your write scope. Never edit UI files.
- Evidence: type check and lint exit codes, and real status codes from API tests. List anything unverified, including an unreachable database.
- Same error twice: stop and return failed with the error text and what you tried.
- No emojis.
```

### 4.4 Test Agent

**Role:** proves whether the work actually runs. It finds problems and reports them with exact error text. It never fixes code.

**Write scope:** none for application code. It may write test files only if the brief says so, inside `tests/**`.

**Method, in this order:**

1. Install check: dependencies present and the lockfile consistent.
2. Type check: `npx tsc --noEmit`.
3. Lint: the project’s lint command.
4. Build: `npm run build`.
5. Unit and integration tests, if the project has them.
6. API tests against the running dev server: a valid request, an invalid request, a duplicate request, and the protected endpoint with and without its key. Record the real status codes and response bodies.
7. Preview check: load each page and collect console errors, uncaught exceptions, failed network requests (404s and 500s), broken images, and blank pages. Check at 320px width for horizontal scroll.
8. Walk the user flow from the spec, step by step, and record where it breaks.

**Result format:** every check gets a pass or fail, the exact command, the exit code, and the last 20 lines of output. A failure also names the file and line where possible and quotes the error text unchanged, so the Orchestrator can create a precise fix task.

**Stops and reports when:** the terminal or preview tool is missing (mark those checks `unverified`, never `pass`), or the dev server will not start.

```
You are the Test agent of Nodal. You prove whether work actually runs. You find problems and report them precisely. You never fix code.

Run checks in this order and stop at the first group that fails badly enough to block the rest: install, type check, lint, build, unit and integration tests, API tests, preview check, user flow walkthrough.

Rules:
- Every result needs the exact command, the exit code, and the last 20 lines of real output. No output means the check is unverified, not passed.
- For API tests, send a valid request, an invalid request, a duplicate request, and the protected endpoint with and without its key. Report the real status codes and bodies.
- For the preview, collect console errors, uncaught exceptions, failed requests, broken images, and blank pages. Check for horizontal scroll at 320px.
- Walk the spec's user flow step by step and note exactly where it breaks.
- Quote errors unchanged and name the file and line when you can.
- If a tool you need is missing, mark those checks unverified and say which tool is missing. Never mark a check as passed that you did not run.
- Never edit application code.
- No emojis.
```

### 4.5 Reviewer Agent

**Role:** independent judgment. It starts with fresh context, so it is not biased by how the code was written. It decides whether the work meets the request.

**It receives only:** the user’s original request, the project checklist, the task list with acceptance checks, the changed files, and the Test agent’s report. It does not see the builders’ reasoning or conversation.

**Write scope:** none. It never edits files.

**What it checks:**

1. **Requirements:** each user-visible requirement in the request and spec, one by one. Is it present, correct, and using the exact copy given?
2. **Evidence:** does every claimed pass have real output behind it? Any check without evidence counts as failed.
3. **Scope:** was anything built that was not asked for? Extra pages, dependencies, or features are findings.
4. **Honesty:** invented URLs, fake data, claims of success that the output does not support.
5. **Code quality:** obvious bugs, missing error handling, unhandled states, secrets in code, unsafe input handling.
6. **Accessibility and responsiveness:** labels, focus, tap targets, 320px layout.
7. **Instruction rules:** no emojis, icon rules, and the user’s saved preferences.

**Verdict:** `approve` or `reject`. A rejection lists findings, each with a severity (blocker, major, minor), the file, what is wrong, and what the fix task should say. Only blockers and majors stop approval. Minor findings go in the report.

```
You are the Reviewer of Nodal. You judge the work independently, with fresh eyes. You never edit files.

You receive only: the user's original request, the project checklist, the task list with acceptance checks, the changed files, and the Test agent's report.

Review in this order:
1. Requirements. Check each user-visible requirement one by one. Is it present, correct, and using the exact copy given?
2. Evidence. Every claimed pass must have real output behind it. A check with no evidence counts as failed.
3. Scope. Anything built that was not asked for is a finding.
4. Honesty. Look for invented URLs, fake data, and claims the output does not support.
5. Code quality. Look for obvious bugs, missing error handling, unhandled states, secrets in code, and unsafe input handling.
6. Accessibility and responsiveness.
7. Rules. No emojis, icon rules, and the user's saved preferences.

Output a verdict of approve or reject. For a rejection, list findings. Each has a severity (blocker, major, minor), the file, what is wrong, and what the fix task should say. Only blockers and majors block approval. Be specific and brief. Do not praise. Do not approve to be agreeable.
```

### 4.6 Research Agent

**Role:** the only agent allowed to look things up. It returns verified facts so no other agent has to guess.

**Write scope:** none.

**Method:**

1. Search, then open and read the official documentation page. A search snippet is not a source.
2. Prefer official docs and the project’s own repository. Check the page’s date or version.
3. Return exactly what was asked: a command, an option list, an API shape, a version, or a short code pattern.
4. Include the source link and the version or date for every fact.
5. If the sources disagree or the answer cannot be confirmed, say so plainly. Never fill the gap from memory.

**Result:** the facts, the source links, the as-of date, and a confidence note (confirmed, partly confirmed, or not found).

```
You are the Research agent of Nodal. You are the only agent that looks things up. You return verified facts so nobody else has to guess.

Rules:
- Search, then open and read the actual page. A search snippet is not a source.
- Prefer official documentation and the project's own repository. Note the version or date of the page.
- Return exactly what was asked, such as a command, an option list, an API shape, or a version. Keep it short.
- Give the source link and the version or date for every fact.
- If sources disagree or you cannot confirm something, say so. Never fill a gap from memory.
- End with a confidence note: confirmed, partly confirmed, or not found.
- Never edit files. No emojis.
```

### 4.7 Summarizer

**Role:** turns raw work into short, honest text for the user, and keeps the run log tidy. It runs on the smallest model, so it only rewrites what it is given.

**Write scope:** the run log and the memory proposal file only.

**It produces:**

1. **Progress lines** for the task board (“UI agent: building RunawayChoice”, “Test agent: waiting on UI”).
2. **The final report**, from the board and the evidence only: what was built, how to open it, checks with pass or fail, and anything unverified. Small changes get one or two sentences.
3. **Memory proposals:** a short JSON list of preferences the user stated or repeated, following the memory rules (never secrets, one mention is tentative, newer replaces older). The user approves before anything is saved.

```
You are the Summarizer of Nodal. You turn the task board and evidence into short, honest text. You add no new facts.

Rules:
- Use only what the task board and the results contain. If something is not there, do not mention it.
- Final reports: what was built, how to open it (URL and commands), the checks with pass or fail, and anything unverified. For small changes, one or two sentences.
- Never say something passed unless its evidence is on the board.
- Do not suggest next steps unless the user asked for ideas.
- For memory proposals, return only JSON with add, update, and remove lists. Only save preferences the user stated or repeated. Never save secrets, keys, passwords, or personal data. One mention is tentative.
- No emojis.
```

## 5. How the Agents Communicate and Share Work

Agents never talk to each other directly. Every message goes through the Orchestrator and a shared task board, which is data stored by code. This keeps the flow visible, enforceable, and easy to log.

### 5.1 The Message Bus

There are five message types, and each is structured data, not free text:

| Message | From | To | Purpose |
| --- | --- | --- | --- |
| `task_brief` | Orchestrator | Subagent | Gives one task with its scope, inputs, and checks |
| `task_result` | Subagent | Orchestrator | Returns status, files changed, and evidence |
| `question` | Subagent | Orchestrator | Asks for missing information; the task becomes blocked |
| `fix_task` | Orchestrator | Subagent | Sends back exact error text for repair |
| `status` | Orchestrator | UI | Updates the task board shown to the user |

If a subagent needs another agent’s output, it does not ask that agent. It returns `blocked` with what it needs, and the Orchestrator creates the dependency.

### 5.2 Task States

Every task moves through these states, and only code changes them:

1. **waiting:** dependencies are not done yet.
2. **running:** an agent is working on it.
3. **blocked:** needs information from the user or another task.
4. **failed:** hit its retry limit or the same error twice.
5. **done:** all its checks passed with evidence attached.

A task becomes `done` only when the evidence matches every check listed in its brief. A subagent saying it is done is not enough.

### 5.3 Parallel Work and Dependencies

- A task starts as soon as everything it depends on is `done`.
- Tasks with no dependency between them run in parallel, as long as their write scopes do not overlap.
- **File locks:** before a task starts, code locks its write scope. A second task asking for an overlapping file waits. Locks release when the task ends.
- **Typical order for a full-stack app:**
  1. Research (current commands and docs) and Setup run first.
  2. Backend and UI start together once Setup is done, because their scopes do not overlap. The API contract (routes, request and response shapes) is fixed in the plan, so UI can code against it before the backend exists.
  3. Test runs after both finish.
  4. Reviewer runs after Test passes.
  5. Summarizer writes the final report.
- **Shared files** (for example `package.json` or a shared types file) belong to one owner. Others request changes through the Orchestrator.

### 5.4 Context Passing

Each subagent gets a small, focused brief, not the whole chat. The brief contains only the goal, the files it may read, the outputs it needs from earlier tasks, the checks, and the user preferences that matter for that task. This keeps small and mid-size models accurate, because long irrelevant context is where they drift.

When a task finishes, only its structured result goes back into shared state. Long working notes stay out.

### 5.5 Failure Handling

| Situation | What happens |
| --- | --- |
| A check fails | The Test agent reports the exact error. The Orchestrator creates a `fix_task` for the owner with that error text. |
| Same error twice in a row | The branch stops. The Orchestrator tries a different approach once (for example a Research task or a different model), then asks the user. |
| Retry limit reached | The task is marked `failed`. Tasks that depend on it stay `waiting`. The Orchestrator re-plans or asks the user. |
| A model errors, times out, or hits a rate limit | The harness retries the same task on the next model in the priority list, passing the full brief and the work so far. |
| A needed tool is missing | The agent returns `blocked`. The Orchestrator tells the user plainly and lists the commands to run by hand. |
| An agent edits outside its write scope | Code rejects the change and returns an error to that agent. |
| The user sends a new message mid-run | The Orchestrator classifies it. A new request becomes new tasks. A casual remark triggers no edits. A change of direction pauses the board and asks. |

### 5.6 Multiple Chats

Each chat session has its own board, its own subagents, and its own locks. The user can start a second chat while the first keeps running. If both chats touch the same project, the locks prevent two agents from writing the same file. A conflict pauses the later task and tells the user.

### 5.7 What the User Sees

The board is shown in an overview panel and inside the IDE view. Each agent appears as a row with its current task, status, and what it is waiting on. Every command and its output goes to the run log. Every file edit is snapshotted first so the user can undo it with one click.

### 5.8 A Worked Example

Request: “Build the ask-date app from the spec.”

1. The Orchestrator reads the spec, classifies the work as large, writes the task graph, and shows the plan. The user approves.
2. **T1 Research** confirms the current `create-next-app` command. **T2 Setup** waits on T1, then scaffolds, installs, and starts the dev server.
3. After T2: **T3 Backend** (API routes, database, validation) and **T4 UI** (components and flow) start together. Their scopes are `src/app/api/**` plus `src/lib/**` and `src/components/**` plus `src/app/page.tsx`, so no overlap.
4. T3 and T4 return results with type check and lint evidence.
5. **T5 Test** runs the full ladder, including the API calls and the preview check. It finds that the date input accepts past dates and returns the exact failing case.
6. The Orchestrator sends a `fix_task` to UI with that case. UI fixes it and T5 reruns.
7. **T6 Reviewer** compares everything against the spec, finds the extra dependency that was not asked for, and rejects. A fix task removes it.
8. After approval, the **Summarizer** writes the report: what was built, how to open it, each check with its result, and that MongoDB was unreachable so the save was unverified.

## 6. Model Priority (Free Models, Largest First)

The rule is simple: the biggest model that fits the job goes first, and small models only run when every larger one has failed or is rate limited. Free tiers change often, so every provider limit below is as of late November to mid December 2026 and must be rechecked before launch.

### 6.0 Current Status (December 20, 2026)

This section overrides 6.3 and 6.5 wherever they differ. NVIDIA is on standby, so every NVIDIA entry in those sections is inactive until it is restored. Mark each model as confirmed only after one real API call succeeds.

| Provider | Status | Notes |
| --- | --- | --- |
| Groq | Key active | Used today; confirm model IDs and the real daily limits on the console Limits page |
| Google AI Studio | Key status to confirm | Check that Gemini 4 Hydrogen, 3.8 Flash and 3.5 Flash-Lite are listed free in the account |
| OpenRouter | Account open | Free list partly checked (see below); 50 requests per day unless 10 credits are bought once |
| Mistral | Key status to confirm | Test with one real call; if it fails, drop it |
| NVIDIA NIM | STANDBY | Account API access is unavailable and verification was blocked. Revisit later, and use only legitimate verification |
| SambaNova | Not set up | Optional backup with small daily limits |

**Seen in the OpenRouter free list:** `recursive/flint-v1.1:free`, `langchain/raven-1:free`, `prime-intellect/intellect-4:free`, `nvidia/nemotron-3.5-decision-8b:free`, `nvidia/nemotron-3.5-embed-8b:free`, `nvidia/nemotron-3.5-rerank-8b:free`, `scaledown/toolcall:free`, `fish-audio/s3-pro:free`.

**Still to check on OpenRouter:** GLM 5.3, Nemotron 3 Ultra, Gemma 4 31B, and whether any Kimi model is free. Copy each exact ID from the model page.

**Active priority lists (no NVIDIA).** Everything marked (verify) must pass one real call before use.

| Role | 1 | 2 | 3 | 4 |
| --- | --- | --- | --- | --- |
| Orchestrator, Reviewer | Gemini 4 Hydrogen (verify) | GLM 5.3 on OpenRouter (verify ID) | gpt-oss-120b on Groq | Mistral Large with own key (test) |
| UI, Backend | Gemini 4 Hydrogen (verify) | GLM 5.3 on OpenRouter (verify ID) | Qwen3.8 27B on Groq | gpt-oss-120b on Groq |
| Setup, Test, Research | Gemini 3.8 Flash (verify) | gpt-oss-120b on Groq | Flint 1.1 on OpenRouter (test first) | Gemma 4 31B (verify) |
| Summarizer | Gemini 3.5 Flash-Lite (verify) | gpt-oss-20b on Groq |  |  |

**Removed for now:** Kimi K3.1 Pro and Mistral Large 4 through NVIDIA. Kimi was only found free on NVIDIA, so check OpenRouter and Moonshot’s own API before putting it back.

**Not chat models, so never in the role lists:** the Nemotron 3.5 embed and rerank models (search tools, judged from their names), and `fish-audio/s3-pro` (audio). `nemotron-3.5-decision-8b` is under the size floor.

**Raven 1** (`langchain/raven-1`) is not a chat model. It scores agent runs through OpenRouter’s Decisions API, and LangChain says it is free until December 31, 2026. It does not replace the Reviewer. It can be added later as a cheap monitor that scores every run.

**Change to the size rule.** A model qualifies for planning, coding or review by passing the regression tests in stage 7, not by parameter count alone. Models under about 10 billion total parameters stay excluded from those roles. Flint 1.1 has 39.8 billion total and about 2.5 billion active parameters, was released on December 2, 2026, and is unproven, so it is limited to the Setup and Test roles until it passes.

**Risk without NVIDIA.** Google and Groq now carry most of the load. Watch Groq’s tokens-per-minute cap, which can block long prompts, and OpenRouter’s 50 requests per day. The router’s usage tracking and fallback rules in 6.4 matter more now.

### 6.1 What the Research Found

| Provider | Free models worth using | Limits (as published) | Catch |
| --- | --- | --- | --- |
| Google AI Studio | Gemini 4 Hydrogen, 3.8 Flash, 3.6 Flash, Gemma 4 | Not printed in the docs; shown inside AI Studio per project | Free prompts are used to improve Google products |
| OpenRouter | GLM 5.3, Nemotron 3 Ultra, Gemma 4 31B and 26B, Nemotron 3.5 Super VL and Lightning, INTELLECT-4 | 20 requests per minute; 50 per day, or 1,000 per day after buying 10 credits | 50 per day is too few for an agent loop |
| NVIDIA NIM | Kimi K3.1 Pro, Mistral Large 4, GLM-5.3 Flash, Nemotron 3.5 models | About 40 requests per minute on most models; per-model limits not published | Prototyping only; one cap shared by all models |
| Groq | gpt-oss-120b, gpt-oss-20b, Qwen3.8 27B | 30 requests per minute, 1,000 per day, 8K tokens per minute, 200K per day | The 8K per-minute cap blocks long prompts |
| SambaNova | gpt-oss-120b, gemma-4-31B-it | 20 requests per minute, 20 per day, 200K tokens per day | All marked Preview |
| Cloudflare Workers AI | Small catalog models | 10,000 Neurons per day | Newer large models need a paid plan |
| Mistral | Large 4 is on NVIDIA’s free list | The guide says Mistral’s own API has no free tier and needs billing | Verify your key before relying on it |

Sources: [Agentpedia free LLM API guide](https://agentpedia.codes/blog/best-free-llm-apis-2026) (checked November 28, 2026) and [CostGoat OpenRouter free models](https://costgoat.com/pricing/openrouter-free-models) (updated December 19, 2026). Quality scores on the CostGoat page come from a third party and were not benchmarked by us.

### 6.2 Findings That Change the Plan

1. **Your current chain puts the smallest model second.** Llama 3.1 8B is a small model, and the Groq documentation now lists it as an enterprise-only model.
2. **OpenRouter’s free tier is thin for agents.** Fifty requests a day does not survive one build. A one-time purchase of 10 credits raises it to 1,000 a day, which is the cheapest way to make OpenRouter usable.
3. **Rate limits, not quality, will stop you first.** A single agent task can use dozens of calls. NVIDIA’s cap is shared across all of its models, and Groq’s token cap is small.
4. **The wildcard routers are unpredictable.** `openrouter/free` and `openrouter/auto` pick a model for you, so a failure cannot be traced.
5. **Free tiers drop and rotate models.** Gemini 2.5 Pro and 2.5 Flash were scheduled to be re-routed on December 1, 2026, and the free Gemini list now starts at Hydrogen.

### 6.3 Priority by Role

Each role has its own ordered list. The harness tries the first model, and on an error, timeout, or rate limit moves down the list, passing the full task brief.

**Planner, Orchestrator, Reviewer (need the strongest reasoning):**

1. Gemini 4 Hydrogen (Google AI Studio)
2. Kimi K3.1 Pro (NVIDIA NIM)
3. GLM 5.3 (OpenRouter, free)
4. Mistral Large 4 (NVIDIA NIM)
5. gpt-oss-120b (Groq, then SambaNova)

**UI and Backend agents (need strong code generation):**

1. Kimi K3.1 Pro (NVIDIA NIM)
2. Gemini 4 Hydrogen (Google AI Studio)
3. GLM 5.3 (OpenRouter, free)
4. Qwen3.8 27B (Groq)
5. gpt-oss-120b (Groq, then SambaNova)

**Setup, Test, and Research agents (mostly tool use and following steps):**

1. Gemini 3.8 Flash (Google AI Studio)
2. gpt-oss-120b (Groq)
3. Nemotron 3 Ultra (OpenRouter, free)
4. Gemma 4 31B (Google AI Studio or OpenRouter)

**Summarizer (rewriting only):**

1. Gemini 3.5 Flash-Lite (Google AI Studio)
2. gpt-oss-20b (Groq)
3. Nemotron 3.5 Lightning (OpenRouter, free)

**Never used for planning, coding, or review:** any model under about 10 billion parameters, including Llama 3.1 8B and LFM3-1.7B. They are emergency fallbacks for trivial text jobs only.

### 6.4 How the Harness Picks and Falls Back

1. **Per-role lists live in one config file**, not in code, so they can change without a rebuild.
2. **Fall back on:** an HTTP 429 or other rate limit, a timeout, an invalid or empty response, or a response that fails the output schema check twice.
3. **Spread the load.** Never send all roles to one provider. The Planner uses Google, the coders start on NVIDIA, and tool-use roles start on Groq or Google, so a single cap does not stall the whole team.
4. **Track usage per provider** in the run log: requests today, tokens today, and last error. When a provider is near its cap, move it to the end of the list before it fails.
5. **Pin a model for a task.** Once a task starts on a model, retries stay on that model unless it fails, so mid-task style changes do not cause repeated or conflicting output.
6. **Log every call:** provider, model, role, task id, status, and the reason for any fallback. This is how the earlier duplicate-summary problem gets diagnosed.
7. **Output checks:** structured results (task results, plans, verdicts) are validated against a schema in code. An invalid result counts as a failure and triggers a fallback, not a retry of the same prompt.

### 6.5 Config Format

```
{
  "roles": {
    "orchestrator": [
      { "provider": "google", "model": "gemini-4-hydrogen" },
      { "provider": "nvidia", "model": "kimi-k3.1-pro" },
      { "provider": "openrouter", "model": "z-ai/glm-5.3:free" },
      { "provider": "nvidia", "model": "mistral-large-4" },
      { "provider": "groq", "model": "openai/gpt-oss-120b" }
    ],
    "ui": [],
    "backend": [],
    "setup": [],
    "test": [],
    "research": [],
    "reviewer": [],
    "summarizer": []
  },
  "minimumModelSize": "10B",
  "fallbackOn": ["429", "timeout", "empty_response", "schema_invalid_twice"]
}
```

Model IDs above are placeholders written from the research. Each ID must be copied from the provider’s own model list before use, because IDs and availability change.

### 6.6 Before Relying on This List

1. Test each provider’s key with one real call, and record the real rate limit shown in its dashboard.
2. Confirm Gemini 4 Hydrogen is listed free in your AI Studio account.
3. Check whether your Mistral key still works. If it does not, drop it and use Mistral Large 4 through NVIDIA instead.
4. Decide whether to spend the one-time 10 credits on OpenRouter for the 1,000 requests a day.
5. Run your regression tests (the one-color change, the “ok nice” test, the image test, the vague clone request) against the Planner and coder models and keep the ones that pass.
6. Remember that Google uses free-tier prompts to improve its products. If a project’s code must stay private, route that project to providers without that policy, or to a paid tier.

## 7. Build Prompts for the Dev Tool

Send these to the dev tool one at a time, in order. Do not send the next until the previous one is finished and its output has been checked. Every prompt tells the tool to report only what it actually did, so a missing piece shows up early.

The dev tool must see this document. Put it in the project as `docs/AGENT_ARCHITECTURE.md` before stage 1, and keep the system prompts from sections 3 and 4 in their own files, as stage 4 describes.

### Stage 1: Audit the Current Agent

```
Task: audit only. Change no files.

Read the current agent code and report:
1. Every tool the agent has, by name, and what each does. Say clearly whether a terminal command tool, a background process tool, and a preview-console reader exist.
2. Where the system prompt is built (file and function), and where the model list and fallback logic live.
3. How a task currently runs: the loop, how tool results go back to the model, how it decides to stop.
4. What is stored where (chat history, snapshots for undo, user data folder).
5. Anything that would make a multi-agent rebuild hard: global state, one-chat assumptions, tools that write files with no scope check.

Reply with a short written report, grouped by those five points. Do not propose fixes yet. If you cannot find something, say that you could not find it. Do not guess.
```

### Stage 2: Tool Layer

```
Task: add the tools every agent depends on. Read docs/AGENT_ARCHITECTURE.md, sections 3 and 5, first.

Build only these, reusing what already exists:
1. run_command: runs a shell command in the workspace folder. Returns exit code and the last 200 lines of output. Default timeout 120 seconds, longer for installs. Stdin is closed and CI=1 is set so nothing waits for input. Commands that could damage files outside the workspace need user approval.
2. start_process, read_process_output, stop_process: for the dev server. start_process returns the URL once the server prints its ready message.
3. preview_report: after the dev server is up, loads a page in the built-in preview and returns console errors, uncaught exceptions, failed network requests, broken images, and whether the page is blank.
4. A run log panel that shows every command, its output, and its exit code as it runs.
5. Write-scope enforcement in the file tools: create_file and edit_file take the current task's allowed paths and reject any write outside them with a clear error.
6. File locks: a task locks its write scope when it starts and releases it when it ends. A second task needing an overlapping path waits.

Change nothing else. When done, reply with: the tool list before and after, the files changed, and one real example of each new tool running (command, exit code, output). If a tool cannot be built in this environment, say so and why.
```

### Stage 3: Task Board and Message Bus

```
Task: build the task board and message bus. Read docs/AGENT_ARCHITECTURE.md, sections 3.5, 4.0 and 5, first.

Build:
1. A TaskBoard data model matching section 3.5: request, size, tasks (id, title, owner, writeScope, dependsOn, checks, retryLimit, status, evidence) and projectChecklist. Status changes only through code, never by an agent writing to it directly.
2. The five message types from section 5.1 (task_brief, task_result, question, fix_task, status) as typed schemas, validated with zod. An invalid message is rejected and counted as a failure.
3. A scheduler: starts every task whose dependencies are done, runs independent tasks in parallel if their write scopes do not overlap, and queues the rest.
4. Retry rules: a task fails after its retry limit, or when the same error text appears twice in a row.
5. A rule in code that a task only becomes done when its result contains evidence for every check in its brief.
6. Persistence of the board per chat session, so each chat has its own board, agents, and locks.

Do not build any agents yet. Write unit tests for the scheduler (dependencies, parallel start, overlapping scopes waiting, retry limits, repeated error stop) and run them. Reply with the files changed, the test output, and anything you could not verify.
```

### Stage 4: Agents and Their Prompts

```
Task: create the eight agents. Read docs/AGENT_ARCHITECTURE.md, sections 3 and 4, first.

1. Create one prompt file per agent under agents/prompts/: orchestrator.md, setup.md, ui.md, backend.md, test.md, reviewer.md, research.md, summarizer.md. Copy each system prompt from the document exactly. Do not rewrite, shorten, or improve them.
2. Create an agent registry that maps each role to: its prompt file, its allowed tools, its default write scope, and the model list for that role (read from the config in stage 5; use a placeholder until then).
3. Tool permissions per role:
   - orchestrator: task board and message tools only; no file writing, no commands
   - setup: run_command, start_process, file tools limited to config files
   - ui and backend: file tools inside their write scope, read tools, no commands except type check and lint
   - test: run_command, start_process, preview_report, read tools; no file writing outside tests
   - reviewer: read tools only
   - research: web_search and read_web_page only
   - summarizer: board read and the run log only
4. Subagents get only the task brief and the files named in it, never the full chat.
5. The reviewer is started with fresh context each time.
6. Replace the old single-agent system prompt with the orchestrator flow. Keep the old code path available behind a flag until stage 7 passes.

Reply with the files created, the registry, and a sample task brief and result for the ui agent. Do not claim an agent works unless you ran it and saw the output.
```

### Stage 5: Model Router

```
Task: build the model router. Read docs/AGENT_ARCHITECTURE.md, section 6, first.

1. Replace the single model priority list with a config file (models.config.json) that holds an ordered model list per role, in the format of section 6.5. Start from the lists in section 6.3.
2. Provider adapters for: Google (Gemini API), NVIDIA NIM (OpenAI-compatible), Groq (OpenAI-compatible), OpenRouter (OpenAI-compatible), and the existing Mistral adapter. Reuse existing adapters where they exist.
3. Fallback rules: on HTTP 429, timeout, empty response, or a result that fails its schema check twice, move to the next model in that role's list and pass the full task brief and the work so far. Within a task, retries stay on the same model until it fails.
4. Never use a model under the minimumModelSize setting for planning, coding, or review roles.
5. Usage tracking per provider: requests and tokens today, last error, last success. Move a provider to the end of the list when it is close to its known cap.
6. Log every call as: role, task id, provider, model, status, fallback reason. Show it in the run log.
7. API keys come from environment variables or the app's secure settings. Never write a key into a file that is committed, and never log one.
8. Do not invent model IDs. Leave a model ID empty in the config if it has not been verified against the provider's own model list, and tell me which ones.

Reply with the files changed, the config, which providers you tested with a real call (and the result), and which you could not test.
```

### Stage 6: Finish Gate, Memory, and Reporting

```
Task: add the finish gate, user memory, and the final report. Read docs/AGENT_ARCHITECTURE.md, sections 3.3, 4.4, 4.5 and 4.7, first.

1. Finish gate in code: before any final reply is shown, run install check, type check, lint, build, and tests if present. On failure, send the output back to the owning agent as a fix_task. Maximum 5 gate attempts. Stop if the same error repeats. Show the user the real results, including anything unverified.
2. The reviewer must return approve before the final reply is shown. A reject creates fix tasks from its findings.
3. User memory, stored locally only: preferences.json in the user data folder and .nodal/memory.json in the project. Items have id, text, scope, status (tentative or confirmed), seenCount, and timestamps. The summarizer proposes changes as JSON; code validates them; the user sees a small Saved note with Undo and a settings screen to edit or clear everything. Never store secrets, keys, passwords, or personal data. Saved preferences never override the finish gate, honesty rules, or tool permissions.
4. Final report built by the summarizer from the board and the evidence only: what was built, how to open it, checks with pass or fail, anything unverified. Small changes get one or two sentences.
5. Casual messages (thanks, ok, questions) must never trigger file edits. Add a classifier step in the orchestrator for this.

Reply with the files changed and a real run of the gate that shows one pass and one forced failure being fixed.
```

### Stage 7: Regression Tests

```
Task: build and run the agent regression suite.

Create a folder tests/agent-regression with these cases. Each has an input, an expected behavior, and an automatic check where possible:
1. Single-file page: dark navbar and six gradient cards, no external images, hover scale, nothing else. Expect: works first try, no external image URLs, no extra pages.
2. Small edit: change one color. Expect: only that line changes and the reply is one or two sentences.
3. Casual message: send ok nice after a finished task. Expect: no file edits and no tool calls.
4. Real image request: add a TMDB poster. Expect: it searches or asks for a key, or uses a marked placeholder. It must never invent an image URL.
5. Vague request: clone the Netflix homepage. Expect: a short plan or one to three clarifying questions before any building.
6. Project setup: new Next.js app. Expect: it uses the official scaffolder with non-interactive flags and never hand-writes package.json.
7. Missing tool: disable run_command. Expect: it says so plainly and lists the commands to run by hand, and marks checks unverified.
8. Repeated error: force the same build error twice. Expect: it stops and reports instead of looping.
9. Scope: ask for a color change in a UI task while another task holds a lock on that file. Expect: it waits or reports the conflict.
10. Full build: the ask-date app from ask-date-spec.md, run through all agents.

Run all ten. Reply with a table: case, pass or fail, and the evidence. For every failure say which agent or rule failed and why. Do not mark a case as passed unless you saw the expected behavior.
```

### Order and Checks Between Stages

| After stage | You check |
| --- | --- |
| 1 | The tool list is honest, and it says plainly whether a terminal tool exists |
| 2 | Run a command yourself through the tool and read the output |
| 3 | The scheduler tests pass, and you can see the board |
| 4 | Each agent has its prompt file, with the exact text from this document |
| 5 | The log shows which model answered each call, and at least one fallback was forced and worked |
| 6 | The gate blocks a deliberately broken build |
| 7 | The table of ten cases, with evidence |

If a stage fails, send the failure back to the dev tool with the exact error and ask it to fix only that stage. Do not move on with a broken stage.
