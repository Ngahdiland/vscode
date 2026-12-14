# Nodal Agent and Template Store Build Plan

Target: hosted and in testers' hands within January 2027. Order of work: the agent first, then the template store, then the shared DACdraft account, then testers and launch. Video generation comes after.

## Part 1. The Nodal Agent

### 1.1 What the agent is

The agent is a teammate the user talks to, not a button. It lives in a live chat panel beside the built-in browser preview. The user types or highlights an element and describes what they want. The agent reads the right files, makes the edits on the user's machine, and narrates what it is doing as it goes. UI work is the main target. Backend work is supported but secondary.

### 1.2 How it runs

The agent is a loop. The model receives the rulebook (system prompt), the conversation, the highlighted element, and a list of tools. It picks a tool, such as read file or edit file. Nodal's desktop app runs the tool and sends the result back. The loop repeats until the model says it is done. The models stay in the cloud. Nodal sends requests through a small DACdraft server, so API keys never sit inside the app and AI credits can be counted there. Project files never leave the user's machine except for the snippets sent with a request.

### 1.3 Where the rules live

Three layers. The system prompt holds identity, tone and the hard dos and don'ts. A per-project rules file, AGENTS.md, holds that project's conventions, such as no emojis and icons only. The third layer is code enforcement inside Nodal, which is the real wall: the agent cannot touch files outside the project folder, cannot run shell commands or delete anything without asking, and cannot edit without a snapshot first. Prompts are suggestions. Code is a wall.

### 1.4 The three tiers of work

Small fixes, such as spacing, a colour, a typo or a simple bug, run straight away. The agent narrates, edits, refreshes the preview, and reports.

Big requests, such as a new page, a feature or a redesign, start with a plan. The agent shows the steps, each tied to files, and runs only after the user approves.

Complicated problems start with a diagnosis. The agent explains the cause, then offers two or three ways to fix it with the trade-offs of each, and the user picks. If the real cause is outside the code, such as a slow payment provider, the agent researches alternatives and presents them.

The model decides the tier itself. When unsure, it asks one short question. In every tier, the user's own preference comes first. The agent suggests and never overrides.

### 1.5 Ethics and honesty rules

The agent never claims to have done something it did not do. It never collects or sends data in secret. Every edit appears in the chat. It asks before anything destructive. It never fakes content such as reviews. It does what the client asks while steering them toward honest, professional, SEO-aware work. It credits and respects licences.

### 1.6 Agent milestones, step by step

Build in this order. Each milestone ends with a check the team can run before moving on.

**A1. Chat panel and streaming.** Build the chat panel beside the preview. Connect it to the DACdraft proxy server, which holds the API keys and counts AI credits. Stream the model's reply word by word. Done when a user can type a message and watch the reply appear live.

**A2. Tools.** Give the agent its first tools: list files, read file, edit file, create file, and read the highlighted element from the preview. Every tool call shows as a short line in the chat, such as Reading Hero.tsx. Done when the agent can change a colour in a real project and the preview refreshes.

**A3. Snapshots and rollback.** Before every run, save a snapshot of the files the agent may touch. Add an Undo button for the last run and for any single step. Done when a bad edit can be reversed in one click.

**A4. Safety walls in code.** Block any path outside the project folder. Require approval for deleting files, running shell commands and installing packages. Cap the number of steps and the credits one run can spend. Done when a deliberately bad prompt cannot break these walls.

**A5. Interrupts.** Between every step, check whether the user wrote something new. If so, stop, drop the current step, and answer them first. Done when typing mid-run changes what the agent does.

**A6. The tiers.** Teach the agent to sort each request into small, big or complicated. Small runs at once. Big shows a plan and waits for approval. Complicated shows the diagnosis and two or three options and waits for a pick. When unsure, the agent asks one short question. Done when ten test prompts of mixed size land in the right tier.

**A7. The rulebook.** Write the system prompt and the AGENTS.md template from section 1.3 and 1.5. Load both on every run. Done when the agent follows the no-emoji rule and refuses a request to hide an edit.

**A8. Research mode.** Add web search and page reading tools. When the user wants something they do not know how to build, the agent researches, then presents a plan with sources. For outside problems, such as a slow payment provider, it presents alternatives with cost, ease and availability. Done when the agent returns a sourced plan for an unfamiliar feature.

**A9. Project discovery.** For users with no project in mind, the agent asks which field interests them, such as finance, health, security or engineering. It researches real problems people face, shows each with who has it, what exists today and what is missing, and waits for approval before planning. Done when a user can go from no idea to an approved project plan in one chat.

**A10. Models and credits.** Support Claude and Gemini through the proxy, with the user able to pick a model. Count credits per request against the shared DACdraft account when that exists. Done when credits drop correctly after each run.

**A11. Tester build.** Fix the bugs found in A1 to A10, add clear error messages for slow or missing internet, and package the desktop app for testers. Done when three outside testers finish a small task without help.

## Part 2. The Nodal Template Store

### 2.1 What the store is

The store is a library of ready-made UI designs and projects inside Nodal. The agent uses it as a tool: when a user wants a site, the agent searches the store, shows matching designs in a slider, and builds from the one the user picks. The first version runs on legally cleared images. Real templates follow from mid March.

### 2.2 Legal rules

Only three kinds of content go in. First, designs under open licences that allow reuse. Second, designs the owner gave written permission for. Third, original designs made by DACdraft or generated from inspiration and then rebuilt as new work. Dribbble and Pinterest images are never copied or redistributed. Every item stores its owner, its licence and a source link, and the owner is shown on the template page. Before publishing anything made with Google Stitch, check Stitch's terms on commercial use and redistribution.

### 2.3 How the agent and the store work together

1. The user states a goal, such as an e-commerce site, or the agent has just helped them pick a project through discovery mode.
2. The agent explains the problem and the proposed solution in full detail and asks for approval.
3. After approval, the agent searches the store and shows a slider of designs, scrolling right to left.
4. The user picks one, or describes their own design instead. Their own spec always wins.
5. The user can change colours, fonts and layout. The agent applies the changes to the chosen design.
6. The agent builds the project from the design, using the same plan, snapshot and narration rules as any other run.

The agent may not skip step 2. It cannot show templates or start building until the user approves.

### 2.4 Store milestones

**S1. Data model.** Define a template record: title, category, framework, preview images, owner, licence, source link, status, colours and a list of editable parts. Done when a record can be saved and read back.

**S2. Image library.** Collect a first set of legally cleared design images, tagged by category such as e-commerce, portfolio, dashboard and landing page. Store images on Cloudinary. Done when each category has at least ten cleared images with owner and licence filled in.

**S3. Browse and preview.** Build the store view inside Nodal with category filters, search and the right-to-left slider. Done when a user can scroll and open a full preview.

**S4. Agent tool.** Give the agent a search-templates tool and a get-template tool, and add the approval gate from section 2.3. Done when the agent shows the slider only after the user approves a plan.

**S5. Pick and customize.** Let the user choose a design, change colours and fonts, and have the agent rebuild the project from it. Done when a picked image becomes a working Next.js page in the preview.

**S6. Stitch template month.** From mid March 2027, once the system is stable, spend one month turning designs into real templates with Google Stitch. Target two to three templates a day, about sixty to ninety in the month. Each one gets owner, licence and a review before it goes live.

**S7. Hire a designer.** After the template month, bring in a professional UI designer to keep the store growing toward 1000 or more templates across frameworks.

**S8. Community submissions.** Let users submit their own templates. The submitter confirms they own the design. An admin reviews and approves each one. Published templates show who made them. Done when a submitted template goes from pending to public and displays its author.

**S9. Admin tools.** Build the admin screens to add, edit, approve and remove templates, and to see licence details at a glance.

### 2.5 Timeline

January 2027: agent milestones A1 to A11, then store milestones S1 to S5, then testers. After launch: the shared DACdraft account and credits, then mid March the Stitch template month, then the designer and community submissions, then the video studio.

## Part 3. Supporting details for the agent and the store

This part adds detail to Parts 1 and 2. It does not replace them. UI work stays the top priority for the agent.

### 3.1 Live chat

The chat is the whole interface. One continuous thread sits beside the preview. The agent narrates each action in short lines, such as Reading Hero.tsx, Editing padding, Preview updated. When it reaches a fork it asks in the chat, and the user answers by tapping an option or typing. The user can interrupt at any time, and the agent drops the current step and follows the new message. Plans, diagnoses and option lists appear as cards in the chat with Approve and Choose buttons, so nothing needs a separate screen. This extends milestones A1, A5 and A6.

### 3.2 Voice input

The user can speak to the agent instead of typing. Speech is turned into text and appears in the chat like any other message, so the agent loop does not change. Add a microphone button to the chat panel. Spoken interrupts work the same as typed ones. Spoken replies from the agent are optional and come later. Build voice after A6 and before A11, so testers can try it. Voice must be easy to switch off, and audio is never stored or sent anywhere beyond the speech-to-text step.

### 3.3 How the agent sees the UI

The agent needs to know exactly what the user is pointing at. When the user highlights a container or element in the preview, Nodal sends the agent four things: the element's position in the page structure, the source file and line it came from, its current styles, and a screenshot of that area. The agent also receives a short summary of the page layout so it understands the surroundings. With this, the user never has to name a class or ID. The agent can also take a fresh screenshot after each edit and check that the result matches the request, and if it does not, it fixes it or tells the user. This extends milestone A2 and is the main reason UI work comes first.

### 3.4 Working with the user's own agents

Users who build their own agents should be able to connect them. Expose Nodal's tools, such as read file, edit file and search templates, through a standard agent protocol, so an outside agent can call them under the same safety walls. The same protocol lets Nodal's agent call a user's agent as a tool. This is a later phase, after the tester build.

### 3.5 Updated order of work

A1 to A6, then voice and the UI view from 3.2 and 3.3, then A7 to A11, then store milestones S1 to S5, then testers. The shared DACdraft account, the Stitch template month, community submissions and the video studio stay where Part 2 puts them.
