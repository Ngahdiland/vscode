# Nodal v2 Technical Documentation Addendum

This document is an add-on to the existing Nodal documentation. It covers the three major implementations planned for Nodal v2: the VS Code based workbench, the AI agent system, and the template store with image-to-design. Version 1 stays as it is. Version 2 is built as a new foundation. Video creation (Nodal Vid) is scoped as v3 per the December 1 roadmap decision, and is noted here only where it affects v2 design. Diagrams are written in Mermaid so the team can paste them into any Mermaid viewer or keep them inside the repository docs.

## 1. Goals and Scope

**Goal.** Let anyone, from a person with no development experience to a professional engineer, describe what they want and receive a complete, clean, professional, working system. The product should plan before it builds, ask permission before it acts, follow the user's saved preferences, and reproduce a chosen template design faithfully.

**In scope for v2**

- Fork of Code OSS (the open source core of VS Code) rebranded as Nodal, with the Nodal layout open by default: left sidebar, editor, right agent panel.
- Agent system with a plan-first workflow, critical thinking, tool use, permission gates, terminal and CLI actions, in-app browser tasks, and step-by-step guides.
- Preference memory so the user can train the agent through saved rules.
- Template store (complete projects and UI components) with image-to-design generation.
- Account system, AI credits and billing hooks through the DACdraft cloud, using Next.js, Supabase and MongoDB as already decided.
- Visual canvas, live preview and element-level AI editing carried over from v1 concepts.

**Out of scope for v2**

- Nodal Vid, the video studio (v3).
- Marketplace for community-sold designs (post-launch idea).
- WordPress plugin, GitHub private repository integration (separate add-on specs).

**Design principles**

- No emojis anywhere in the product or generated output; icons are used instead.
- Local first: project files stay on the user's machine. Only accounts, credits and template metadata live in the cloud.
- Nothing destructive or external happens without explicit user approval.
- Free templates and UI features; only AI usage is charged through credits.
- Every template owner is credited and only properly licensed or permitted templates are accepted.

## 2. System Architecture

Nodal v2 has three zones. The desktop application is a fork of Code OSS. Inside it, built-in extensions deliver Nodal features. Outside it, the DACdraft cloud handles identity, credits, templates and AI model access.

```mermaid
flowchart LR
  subgraph Desktop[Nodal Desktop App - Code OSS fork]
    WB[Workbench: editor, explorer, terminal]
    AG[Agent extension - right panel webview]
    CV[Canvas and preview extension]
    TS[Template store extension]
    PM[Permission manager]
    LS[Local project files and memory file]
  end
  subgraph Cloud[DACdraft Cloud]
    AUTH[Auth service]
    CR[Credits and billing]
    TAPI[Template API]
    GW[AI gateway]
  end
  subgraph Providers[Model providers]
    CL[Claude API]
    GE[Gemini API]
  end
  CDN[Cloudinary - images]
  AG --> PM
  PM --> WB
  AG --> LS
  CV --> WB
  TS --> TAPI
  AG --> GW
  GW --> CL
  GW --> GE
  GW --> CR
  WB --> AUTH
  TAPI --> CDN
```

The AI gateway is a thin cloud route that checks the user's session and credits, forwards the request to Claude or Gemini, and records usage. Keeping provider API keys on the server means they never ship inside the desktop app.

## 3. Layer One: Nodal Workbench (Code OSS Fork)

### 3.1 What a fork means

Code OSS is the open source repository behind VS Code, released under the MIT licence. The team clones it from GitHub, builds it, and owns a full working editor: Monaco editor, file explorer, search, terminal, source control and the extension host. Nodal changes configuration and adds built-in features on top. The Microsoft Marketplace is not available to forks, so extensions come from the Open VSX registry or are bundled.

### 3.2 What changes in the fork

| Area | Change | Where |
| --- | --- | --- |
| Identity | App name, icons, data folder, URL protocol such as nodal:// | product.json and resources |
| Look | Colours, icons and theme matching Nodal branding | built-in theme extension |
| Default layout | Secondary sidebar (right) open on first launch with the agent view | default settings and workbench contribution |
| Features | Agent, canvas, template store | built-in extensions with webviews |
| Accounts | Sign-in through browser, token returned by deep link | auth provider in a built-in extension |
| Updates | Own update server and release channel | product.json update settings |

### 3.3 First launch experience

```mermaid
sequenceDiagram
  actor U as User
  participant App as Nodal Desktop
  participant Br as System Browser
  participant Auth as DACdraft Auth
  U->>App: Install and open Nodal
  App->>App: Apply default layout and theme
  App->>U: Show welcome with agent panel open on the right
  U->>App: Click Sign in
  App->>Br: Open DACdraft sign-in page
  Br->>Auth: User signs in
  Auth->>Br: Redirect to nodal://auth with one-time code
  Br->>App: Deep link delivers code
  App->>Auth: Exchange code for session token
  Auth->>App: Session token
  App->>App: Store token in OS secure storage
  App->>U: Account and credit balance shown, agent ready
```

### 3.4 Recommended learning and build order

1. Build unmodified Code OSS and run it from source.
2. Apply branding through product.json, icons and a theme.
3. Create one tiny built-in extension with a webview and confirm it loads in the right panel.
4. Add sign-in and token storage.
5. Build the agent panel, then canvas, then template store.

Two team members should own upstream maintenance, merging new Code OSS releases on a regular schedule and re-testing the Nodal patches. Keeping Nodal changes inside built-in extensions, and the core patch set small, makes those merges far less painful.

## 4. Layer Two: The Nodal Agent

The agent is a plan-first, permission-gated assistant that runs inside the right panel. It uses Claude and Gemini through the DACdraft AI gateway. It never edits files, runs commands or opens external services without passing through the permission manager.

### 4.1 Agent behaviour requirements

- **Plan first.** For any non-trivial request the agent produces a structured plan (pages, routes, data models, services, hosting) and shows it for approval before building.
- **Critical thinking.** The agent questions unclear or risky requests, flags conflicts (for example, a design that breaks accessibility or a database choice that does not fit the data), and proposes better options with reasons.
- **Two working modes.** Large mode turns one short instruction into a full multi-step build. Small mode performs exactly the single step the user asked for.
- **Guided steps.** For tasks the user must do outside the editor (creating an API key, setting up a domain), the agent gives a numbered step-by-step guide and can open the page in the built-in browser or the system browser.
- **Clean output.** Generated products are complete, consistent, professionally structured, have proper routing and contain no emojis.
- **Preference memory.** Saved user rules are loaded into every session (see section 6).

### 4.2 Agent activity flow

```mermaid
flowchart TD
  A[User sends instruction] --> B[Load preference rules and project context]
  B --> C{Large or small task?}
  C -->|Small| D[Execute single step]
  C -->|Large| E[Draft structured plan]
  E --> F[Critical review: gaps, risks, alternatives]
  F --> G[Show plan to user]
  G --> H{User approves?}
  H -->|Edit plan| E
  H -->|No| Z[Stop and keep the plan saved]
  H -->|Yes| I[Split plan into tasks]
  I --> J[Run next task]
  D --> K
  J --> K{Action needs permission?}
  K -->|Yes| L[Ask user: show exact action]
  L --> M{Allowed?}
  M -->|No| N[Skip or propose alternative]
  M -->|Yes| O[Run action through tool layer]
  K -->|No| O
  O --> P[Check result: build, lint, preview]
  P --> Q{Passed?}
  Q -->|No| R[Diagnose and fix, limited retries]
  R --> P
  Q -->|Yes| S{More tasks?}
  N --> S
  S -->|Yes| J
  S -->|No| T[Summary and next-step guide]
  T --> U[Offer to save new preferences]
```

### 4.3 Permission model

Every agent tool belongs to a risk level. The permission manager decides what needs a prompt, and a prompt always shows the exact action in plain words.

| Risk level | Examples | Default behaviour |
| --- | --- | --- |
| Read | List files, read file contents, read project config | Allowed inside the open project |
| Write | Create or edit project files | Allowed after plan approval, shown as a reviewable diff |
| Command | Terminal commands, package installs | Ask every time, show the exact command |
| External | Hosting CLI (for example Vercel), database connection, third-party API setup | Ask every time, name the service and the effect |
| Browser | Open a web page in-app or externally, fill steps with the user | Ask on first use per site |
| Sensitive | Anything touching secrets, billing, deleting data | Ask with extra warning, never automatic |

Users can choose to remember an approval for a narrow scope, such as one command type in one project. Secrets such as API keys are stored in the operating system's secure storage and are never sent to the model as plain text.

### 4.4 Sequence: plan, approve, run a command

```mermaid
sequenceDiagram
  actor U as User
  participant UI as Agent panel
  participant AG as Agent core
  participant GW as AI gateway
  participant PM as Permission manager
  participant TL as Tool layer
  participant TM as Terminal or CLI
  U->>UI: Build me a clinic management system and host it
  UI->>AG: Instruction plus project context
  AG->>GW: Request with preference rules
  GW->>GW: Check session and credits
  GW-->>AG: Structured plan
  AG->>UI: Show plan for approval
  U->>UI: Approve plan
  loop For each task
    AG->>GW: Next task request
    GW-->>AG: Proposed file changes and actions
    AG->>PM: Request permission for each action
    PM->>U: Show exact action
    U-->>PM: Allow or deny
    PM->>TL: Approved action
    TL->>TM: Run command such as hosting deploy
    TM-->>TL: Output and exit status
    TL-->>AG: Result
  end
  AG->>UI: Summary, links and next steps
```

### 4.5 Agent class structure

```mermaid
classDiagram
  class AgentCore {
    +handleInstruction(text)
    +createPlan(context)
    +runTask(task)
    +summarize()
  }
  class PlanManager {
    +buildPlan(request)
    +reviewPlan(plan)
    +splitIntoTasks(plan)
  }
  class ModelRouter {
    +selectModel(taskType)
    +send(prompt, images)
    +trackUsage()
  }
  class ToolRegistry {
    +register(tool)
    +getTool(name)
    +listForModel()
  }
  class Tool {
    <<interface>>
    +name
    +riskLevel
    +execute(input)
  }
  class FileTool
  class TerminalTool
  class CliTool
  class BrowserTool
  class PermissionManager {
    +requestApproval(action)
    +rememberScope(rule)
    +logDecision()
  }
  class PreferenceStore {
    +loadRules(userId, projectId)
    +addRule(rule)
    +removeRule(id)
  }
  class ContextBuilder {
    +collectProjectFiles()
    +collectPreview()
    +trimToLimit()
  }
  AgentCore --> PlanManager
  AgentCore --> ModelRouter
  AgentCore --> ToolRegistry
  AgentCore --> PermissionManager
  AgentCore --> PreferenceStore
  AgentCore --> ContextBuilder
  ToolRegistry o-- Tool
  Tool <|-- FileTool
  Tool <|-- TerminalTool
  Tool <|-- CliTool
  Tool <|-- BrowserTool
  PermissionManager ..> Tool : gates
```

### 4.6 Model routing and cost control

- Claude and Gemini are called only through the AI gateway, so provider keys stay on the server.
- Faster, cheaper models handle routine edits and development testing. The strongest models are used for planning, critical review and final-quality image-to-design work.
- Each request records tokens used so credits can be deducted accurately.
- Hard monthly spending caps are set in both provider consoles during testing. The Claude Pro and Gemini Pro subscriptions are for the team's own development use; product traffic runs on separately billed API access.
- Long, repeated prompt parts (system rules, preferences) use provider prompt caching where available to reduce cost.

## 5. Layer Three: Template Store and Image-to-Design

The template store lets users pick a ready design, either a complete project or a UI component, and have the agent build on it. Image-to-design lets the agent read a template image (or any image the user supplies) and rebuild it faithfully, then extend it with related pages and routing.

### 5.1 Template store requirements

- Holds complete projects and UI components across Next.js and React, HTML/CSS/JS, Vue and Nuxt, Angular, React Native, Flutter, Svelte, Electron and others, populated progressively toward 1000 or more templates.
- All templates are free to use. Only AI usage is charged through credits.
- Only templates that are free-licensed or submitted with the owner's permission are accepted. Every template shows its owner, licence and source, and each owner is acknowledged in the system.
- A template has a status workflow: submitted, in review, approved, rejected, removed. Only approved templates are visible to users. A removal request from an owner takes effect quickly.
- Built-in Nodal templates come first; community uploads follow after launch.
- Template files and preview images are served from Cloudinary, metadata from the template API.

### 5.2 Image-to-design pipeline

The pipeline has two stages so quality can be tuned without retraining anything. Stage one asks a vision-capable model to describe the image as structured design data. Stage two turns that data into real code in the user's chosen framework.

**Design specification the model must return**

- Colour palette: background, surface, text, primary, accent, border, each as a hex value.
- Typography: font family guess, heading and body sizes, weights, line heights.
- Layout: sections in order, grid or column structure, spacing scale, container widths.
- Components: buttons, cards, navigation, forms, tables, icons, with sizes, radius and states.
- Imagery: image slots, aspect ratios, icon style.
- Responsive hints: how the layout should collapse on tablet and phone.

```mermaid
flowchart TD
  A[User picks a template or uploads an image] --> B[Prepare image: resize, check size limit]
  B --> C[Stage 1: vision model returns design specification as JSON]
  C --> D[Validate JSON against schema]
  D --> E{Valid?}
  E -->|No| C
  E -->|Yes| F[Create design tokens: colours, fonts, spacing]
  F --> G[Agent drafts page and route plan]
  G --> H[User approves plan]
  H --> I[Stage 2: generate components and pages in chosen framework]
  I --> J[Render in preview]
  J --> K[Compare preview with source image]
  K --> L{Close enough?}
  L -->|No| M[Refine: list differences and fix]
  M --> J
  L -->|Yes| N[Generate related pages, routing and connected data]
  N --> O[Final check and summary]
```

The compare step takes a screenshot of the preview, sends it with the source image to the vision model, and asks for a list of differences. Refinement is limited to a small number of rounds to control cost. Because the first results will be close but not exact, most of the build effort goes into tuning the stage one and stage two instructions and the validation schema.

### 5.3 Sequence: build from a template

```mermaid
sequenceDiagram
  actor U as User
  participant TS as Template store panel
  participant API as Template API
  participant AG as Agent core
  participant GW as AI gateway
  participant PV as Preview and canvas
  U->>TS: Browse and open a template
  TS->>API: Fetch template details
  API-->>TS: Metadata, owner, licence, preview image
  U->>TS: Use this template
  TS->>AG: Template reference and image
  AG->>GW: Vision request for design specification
  GW-->>AG: Design JSON
  AG->>U: Page and route plan for approval
  U-->>AG: Approve
  AG->>GW: Generate code from specification
  GW-->>AG: Components and pages
  AG->>PV: Write files and render preview
  PV-->>AG: Screenshot
  AG->>GW: Compare screenshot with source image
  GW-->>AG: Differences
  AG->>PV: Apply fixes
  PV-->>U: Final preview
```

### 5.4 Canvas and element-level editing

The canvas extension shows a live preview of the running project inside a webview. The user can select any element or container and describe a change in plain words. The extension maps the selected element back to its source file and line, then passes that context to the agent so the user never needs to find a class name or ID. Drag-and-drop edits are written back to the code through the same source mapping.

```mermaid
sequenceDiagram
  actor U as User
  participant PV as Preview webview
  participant CV as Canvas extension
  participant AG as Agent core
  participant FS as Project files
  U->>PV: Select an element
  PV->>CV: Element path and source location
  CV->>AG: Selected element context
  U->>AG: Make this button larger and green
  AG->>FS: Propose diff on mapped file
  U-->>AG: Accept diff
  AG->>FS: Apply change
  FS-->>PV: Hot reload
  PV-->>U: Updated element
```

## 6. Preference Memory

Users train the agent through saved rules, not through model training. When a user says they like or dislike something, the agent proposes a rule in plain words and saves it after confirmation. Rules are loaded into the start of every request.

- **Scopes.** Global (all projects), project (one project), and framework-specific.
- **Storage.** Project rules in a file inside the project folder so they travel with the code and stay local. Global rules in the user's cloud account so they follow the user across machines.
- **Control.** Users can view, edit, disable and delete any rule from a settings page.
- **Safety.** Preferences shape style and workflow. They never switch off permission prompts or safety checks.

```mermaid
flowchart LR
  A[User states a like or dislike] --> B[Agent proposes a rule]
  B --> C{User confirms?}
  C -->|No| D[Discard]
  C -->|Yes| E[Choose scope: global, project or framework]
  E --> F[Save rule]
  F --> G[Rule loaded at the start of each request]
  G --> H[User can edit or delete in settings]
```

## 7. Data Model

The cloud stores accounts, credits, usage, templates and global preferences. Project files and project-level rules stay on the user's device. The relational parts (accounts, credits, usage) fit Supabase PostgreSQL as already chosen. Template catalogue data can sit in the same database or in MongoDB used by the DACdraft website; the team should pick one source of truth for templates before building the API.

```mermaid
erDiagram
  USER ||--o{ SESSION : has
  USER ||--|| CREDIT_ACCOUNT : owns
  CREDIT_ACCOUNT ||--o{ CREDIT_TRANSACTION : records
  USER ||--o{ AI_USAGE : generates
  USER ||--o{ PREFERENCE_RULE : saves
  USER ||--o{ TEMPLATE_SUBMISSION : submits
  TEMPLATE_OWNER ||--o{ TEMPLATE : owns
  TEMPLATE ||--o{ TEMPLATE_ASSET : contains
  TEMPLATE }o--|| FRAMEWORK : built_with
  TEMPLATE }o--o{ CATEGORY : tagged
  TEMPLATE ||--o{ TEMPLATE_USE : used_in
  USER ||--o{ TEMPLATE_USE : starts
  TEMPLATE_SUBMISSION ||--o| TEMPLATE : becomes
  USER {
    uuid id PK
    string email
    string display_name
    datetime created_at
  }
  SESSION {
    uuid id PK
    uuid user_id FK
    string device_name
    datetime expires_at
  }
  CREDIT_ACCOUNT {
    uuid id PK
    uuid user_id FK
    int balance
  }
  CREDIT_TRANSACTION {
    uuid id PK
    uuid credit_account_id FK
    int amount
    string reason
    datetime created_at
  }
  AI_USAGE {
    uuid id PK
    uuid user_id FK
    string provider
    string model
    int input_tokens
    int output_tokens
    int credits_charged
    datetime created_at
  }
  PREFERENCE_RULE {
    uuid id PK
    uuid user_id FK
    string scope
    string rule_text
    boolean enabled
  }
  TEMPLATE_OWNER {
    uuid id PK
    string name
    string contact
    string profile_link
  }
  TEMPLATE {
    uuid id PK
    uuid owner_id FK
    uuid framework_id FK
    string title
    string kind
    string licence
    string source_link
    string status
    string preview_image_url
  }
  TEMPLATE_ASSET {
    uuid id PK
    uuid template_id FK
    string asset_type
    string url
  }
  FRAMEWORK {
    uuid id PK
    string name
  }
  CATEGORY {
    uuid id PK
    string name
  }
  TEMPLATE_SUBMISSION {
    uuid id PK
    uuid user_id FK
    string status
    string review_note
    datetime submitted_at
  }
  TEMPLATE_USE {
    uuid id PK
    uuid user_id FK
    uuid template_id FK
    datetime used_at
  }
```

### 7.1 Template lifecycle

```mermaid
stateDiagram-v2
  [*] --> Submitted
  Submitted --> InReview
  InReview --> Approved: licence and permission verified
  InReview --> Rejected: unclear licence or low quality
  Approved --> Removed: owner request or licence problem
  Rejected --> Submitted: resubmitted with fixes
  Removed --> [*]
```

## 8. Security and Safety

- Provider API keys live only on the server. The desktop app holds a short-lived session token in operating system secure storage.
- The agent cannot run commands, deploy, connect services or open sensitive pages without a visible prompt. Secrets are never included in model prompts as plain text.
- Project files stay local. The AI gateway receives only the files the agent needs for the current task, and the user can see what was sent.
- Template uploads are scanned and reviewed before approval. Licence and owner details are required fields.
- The gateway rate-limits requests per user and enforces credit checks before calling a provider.
- Fork maintenance includes tracking upstream security fixes in Code OSS and applying them on a regular schedule.

## 9. Delivery Plan

The team is three people. These are rough estimates, not commitments, and they assume the fork learning curve is real. The first public v2 is realistically four to six months out.

| Phase | Content | Rough duration |
| --- | --- | --- |
| 1. Workbench | Build Code OSS, branding, default layout, built-in extension shell, sign-in and token storage | 4 to 8 weeks |
| 2. Agent core | Chat panel, plan-first flow, file tools, permission manager, terminal and CLI tools, model routing, credits | 6 to 10 weeks |
| 3. Canvas | Preview webview, element selection and source mapping, drag-and-drop write-back | Overlaps with phase 2 |
| 4. Template store | Catalogue API, review workflow, store panel, first built-in templates | 3 to 5 weeks, overlaps with phase 2 |
| 5. Image-to-design | Stage one and two prompts, JSON schema, compare and refine loop, tuning | 3 to 5 weeks |
| 6. Preference memory | Rule storage, settings page, loading into requests | 1 to 2 weeks |
| 7. Testing | Internal testing, user acceptance with a small tester group, cost checks | 3 to 4 weeks |

Build the permission system in phase 2 before any command, CLI or browser tool ships. Testing on a roughly $50 combined API budget is workable for a small tester group if cheaper models are used for routine tests, spending caps are set, and the strongest models are reserved for final quality checks.

## 10. Open Decisions

- Single source of truth for the template catalogue: Supabase PostgreSQL or MongoDB.
- Which hosting CLIs are supported first beyond Vercel.
- Exact credit pricing per model and per task type, to be set after reviewing current provider rates.
- Whether preference rules for one user may be shared with the team.
- Update channel and release cadence for the fork.
- Where Nodal Vid hooks into the workbench when v3 begins, so v2 panels leave room for it.
