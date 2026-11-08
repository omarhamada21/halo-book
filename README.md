# 🛡️ Mimir Marking

> **Enterprise AI-Powered Examination Ingestion, Proctored Testing & Automated Grading Platform**  
> Designed for Cambridge, IELTS, and GCSE English assessments.

---

## 🌟 Overview

**Mimir Marking** is an end-to-end examination engine that transforms static examination PDFs, audio tracks, and mark schemes into interactive, proctored digital tests. Powered by Google Gemini AI and LibSQL/Turso, the system automates the complete assessment lifecycle: from multi-part document ingestion and teacher review canvases to high-security lockdown exam delivery and OCR-assisted grading.

---

## 🚀 Key Features

### 📄 Autonomous Exam Paper Ingestion
* **Full Multi-Part Parsing**: Ingests complete Cambridge exam papers (Part 1 through Part 5, up to 25 sequential questions) directly from PDF documents and official mark schemes.
* **Universal Audio Transcriber**: Ingests exam listening tracks, stores them securely in S3/Filebase or local storage, and generates verbatim passage transcripts via Gemini.
* **Picture Choice Handling**: Eliminates unreliable coordinate cropping by generating descriptive captions for visual choices, with full manual override capabilities.

### 🎨 Universal Choice Image & Question Builder
* **Interactive Option Management**: Add, replace, or remove image attachments for any option choice (A, B, C, D) on any multiple-choice question.
* **Rich Question Types**:
  * **MCQ**: Standard text and visual choices with per-option images and custom captions.
  * **Matching**: Dynamic pool matching (e.g., Speakers 1–5 to Statements A–H).
  * **Fill-in-the-Blank / Short Answer**: Normalized accepted answer keys with mark scheme variations.
  * **Word Bank Exercises**: Group stimulus headings with shared word banks and draggable/selectable tokens.
  * **Extended Writing / Essay**: Hybrid text typing or multi-page handwritten photo uploads.
* **Completeness Verification**: Strict pre-publish integrity guards ensuring all questions have valid options, answer keys, and assigned marks.

### 🔒 Proctored Exam Environment
* **Strict Lockdown Protocol**:
  * Fullscreen enforcement with resume prompts.
  * Tab-switch and window-blur detection.
  * Right-click and keyboard shortcut lockdown (PrintScreen, F12, developer tools).
  * 2-strike maximum with automated exam termination and auto-submission.
* **Photo-Capture Grace Period**:
  * 2-minute (120-second) grace window allowing students to launch native camera apps and capture handwritten essay pages without incurring proctoring strikes.
* **True Single-Play Audio Enforcement**:
  * Single playback lock per candidate preventing track rewinding or replays during listening exams.

### 📝 Hybrid Essay Submissions & AI Examiner
* **Multi-Page Photo Capture**: Client-side image optimization and multi-page upload manager for handwritten scripts.
* **Gemini OCR & Band Rubrics**: Multi-modal vision analysis transcribes handwriting, evaluates grammar, vocabulary, task achievement, and assigns criteria scores aligned to marking schemes.
* **Printable Diagnostic Reports**: Instant PDF/HTML performance summaries with category breakdowns, error corrections, and senior examiner feedback.

---

## 🛠️ Technology Stack

| Layer | Technologies |
|---|---|
| **Backend** | Node.js (v18+), Express 5, Multer, Cookie-Parser, CORS |
| **Database** | LibSQL / Turso (Cloud & Local SQLite `mimirmarking.db`), bcryptjs, JWT |
| **AI / OCR** | Google Gemini (`@google/genai` SDK - Gemini 2.5 / 3.5 / 3.6 Flash) |
| **Storage** | S3-Compatible Storage (Filebase / AWS S3) & Local Disk Storage |
| **Document Processing** | `pdf-parse`, `pdf-lib`, `sharp`, `puppeteer` |
| **Frontend** | Vanilla JavaScript (ES6+), Modern Semantic HTML5, CSS Custom Properties |

---

## 📂 Project Structure

The backend is a **modular monolith organized by feature**: one Express server and one database. Each feature lives in its own module under `src/modules/`. Shared infrastructure (config, database, middleware, external services, helpers) lives in its own folders. Each module exports a `registerXRoutes(app)` function, and `src/app.js` calls them in a fixed order.

```text
halo-book/
├── server.js                           # Entry point: loads config, initializes DB, starts the HTTP server
├── src/
│   ├── app.js                          # Express app: global middleware, feature routes, static pages, 404/error handlers
│   ├── paths.js                        # Project-root directory used to resolve public/ and uploads/
│   ├── config/
│   │   └── env.js                      # Environment variables, JWT secret, root/admin email rules, password policy
│   ├── db/
│   │   ├── client.js                   # LibSQL / Turso client
│   │   └── initDatabase.js             # Schema creation & column migrations (runs on startup)
│   ├── middleware/
│   │   ├── auth.js                     # authenticateToken, requireApprovedUser, requireAdmin
│   │   ├── rateLimit.js                # In-memory IP rate limiter
│   │   └── uploads.js                  # Multer upload configurations
│   ├── integrations/
│   │   ├── gemini.js                   # Google Gemini client & retrying callGemini
│   │   ├── googleOAuth.js              # Google sign-in verification client
│   │   └── storage.js                  # Filebase/S3 uploads, signed URLs, deletion, local-disk fallback
│   ├── lib/                            # Pure helpers: pdf.js, text.js, fileTypes.js, deviceId.js, delay.js
│   ├── jobs/
│   │   └── cleanExpiredAssignments.js  # Hourly expired-assignment cleanup
│   └── modules/
│       ├── auth/                       # /api/auth/*        – register, login, Google sign-in, session
│       ├── admin/                      # /api/admin/users/* – teacher authorization & user management
│       ├── assignments/                # Assignment bundles, tasks, deadlines, public bundle/status
│       ├── submissions/                # Student essay submission & AI batch marking
│       ├── listening-tests/            # /api/mcq/*         – listening/MCQ test builder, attempts, diagnostics
│       └── online-tests/               # /api/online-tests/* – exam ingestion, review canvas, proctored attempts, grading
├── public/                             # Frontend (vanilla JS, no build step)
│   ├── index.html                      # Teacher management console & review portal
│   ├── login.html                      # Teacher authentication portal
│   ├── submit.html                     # Student standalone assignment submission portal
│   ├── mcq-test.html                   # Student listening/MCQ exam view
│   ├── online-test.html                # Student full proctored exam environment
│   ├── assets/
│   │   ├── css/                        # One stylesheet per page
│   │   └── js/
│   │       ├── shared/shared.js        # Shared UI components & notifications
│   │       ├── teacher/                # dashboard, assignments, submissions, admin, online-tests, login
│   │       └── student/                # submit, mcq-test, online-test (proctoring & exam runtime)
│   └── uploads/                        # Local storage fallback for option images & audio
├── tests/
│   ├── audit/verify_audit_final.mjs    # Architecture & route collision validator
│   ├── frontend/                       # Proctoring, photo grace period & fullscreen recovery tests
│   ├── integration/test_option_images.mjs  # Option image upload integration test
│   └── helpers/loadPage.mjs            # Rebuilds a page with its CSS/JS inlined, for source-level tests
├── tools/capture_evidence.mjs          # Headless browser screenshot capture
├── .env.example                        # Environment variable configuration template
├── package.json                        # Dependencies & npm scripts
└── README.md                           # Project documentation
```

---

## ⚙️ Installation & Setup

### Prerequisites
* **Node.js** (v18.0.0 or higher)
* **npm** (v9.0.0 or higher)
* **Google Gemini API Key** (via Google AI Studio)

### 1. Clone the Repository
```bash
git clone https://github.com/omarhamada21/halo-book.git
cd halo-book
```

### 2. Install Dependencies
```bash
npm install
```

### 3. Configure Environment Variables
Copy `.env.example` to `.env` and fill in your credentials:
```bash
cp .env.example .env
```

Key environment variables:
```ini
PORT=3000
JWT_SECRET=your_jwt_secret_key
GEMINI_API_KEY=your_gemini_api_key

# Root Admin Configuration
ROOT_EMAIL=admin@example.com
ADMIN_EMAIL=teacher_admin@example.com

# Database (Local SQLite or Turso Cloud). Required in production; defaults to file:halo-v2.db in development.
TURSO_DATABASE_URL=file:halo-v2.db
TURSO_AUTH_TOKEN=

# S3 Storage (Optional Filebase/AWS configuration)
FILEBASE_KEY=
FILEBASE_SECRET=
FILEBASE_BUCKET_NAME=
```

### 4. Create the Database Schema
```bash
npm run db:migrate
```
Applies any pending files in `src/db/migrations/` and records them in `schema_migrations`. The server never changes the schema itself: it refuses to start on a database whose version doesn't match, or on a legacy (pre-multi-tenant) database.

### 5. Start the Application
```bash
npm start
```
The server listens on `http://localhost:3000`.

### Switching an existing deployment to the multi-tenant database
The old database is only read, never modified, so rolling back means redeploying the previous version with the old connection string.
1. Create a new, empty Turso database.
2. `TURSO_DATABASE_URL=<new url> TURSO_AUTH_TOKEN=<new token> npm run db:migrate`
3. Rehearse against a copy of production:
   `FROM_AUTH_TOKEN=<old token> TO_AUTH_TOKEN=<new token> node tools/import-legacy.mjs --from <old url> --to <new url>`
   Check the per-table counts and warnings it prints. Re-run with `--reset` to wipe the target and import again.
4. Pause writes to the old app (anything written after the import is not carried over), then run the import for real.
5. Set `TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN` to the new database and deploy. Ids are preserved, so existing logins, share links and saved answers keep working.

---

## 🧪 Running Automated Tests

Run the built-in validation suite:

```bash
# 1. Architectural audit (checks zero duplicate routes, zero foreign key locks, clean functions)
node tests/audit/verify_audit_final.mjs

# 2. Proctoring, photo-capture grace period & fullscreen recovery simulations
node tests/frontend/test_photo_proctoring.mjs
node tests/frontend/test_fullscreen_recovery.mjs
node tests/frontend/test_mobile_fullscreen_fallback.mjs

# 3. Dedicated option image upload integration test
node tests/integration/test_option_images.mjs

# 4. Multi-tenant isolation and legacy import (each uses its own throwaway database)
node tests/integration/test_org_isolation.mjs
node tests/integration/test_import_legacy.mjs
```

---

## 🔐 Security & Access Control

* **Role Hierarchy**:
  * `root`: Superuser access with global permissions.
  * `admin`: Manage teachers, review submissions, and adjust platform settings.
  * `teacher`: Create tests, review student submissions, and manage assigned cohorts.
* **Strict Per-Teacher Scoping**: Exam tests, draft canvases, and attempt submissions are scoped to individual teachers to prevent unauthorized access or modification.
* **Student Anti-Cheat**: Secure public endpoints strip answer keys and evaluation criteria from student test payloads, ensuring academic integrity.

---

## 📄 License

Proprietary & Confidential. All rights reserved.
